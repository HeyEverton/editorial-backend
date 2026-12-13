import {
  getCircuitOpenUntil,
  isCircuitOpen,
  isRateLimitError,
  recordFailure,
  recordSuccess,
} from './circuitBreaker.js';
import { recordAiCall } from '../telescope.service.js';
import { GeminiProvider } from './gemini.provider.js';
import {
  AIGenerateRequest,
  AIGenerateResult,
  AIProviderAdapter,
  AITaskProfile,
  AIThinkingEffort,
  AIUsageMetrics,
} from './types.js';

// Lista oficial de modelos Gemini (exportada também via ai.controller.ts para compatibilidade)
export const CANDIDATE_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
] as const;

export const FAST_CANDIDATE_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-2.5-flash',
  'gemini-3.8-flash',
] as const;

export const BALANCED_CANDIDATE_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-2.5-flash',
  'gemini-3.6-flash',
] as const;

export const STRATEGIC_CANDIDATE_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-3.6-flash',
] as const;

const DEFAULT_PROFILE_CONFIG: Record<
  AITaskProfile,
  { timeoutMs: number; thinkingEffort: AIThinkingEffort }
> = {
  fast: { timeoutMs: 15_000, thinkingEffort: 'minimal' },
  balanced: { timeoutMs: 40_000, thinkingEffort: 'low' },
  strategic: { timeoutMs: 45_000, thinkingEffort: 'low' },
};

const providers = new Map<string, AIProviderAdapter>();
const defaultGemini = new GeminiProvider();
providers.set(defaultGemini.name, defaultGemini);

/**
 * Permite registrar provedores adicionais no futuro (ex: OpenAI, Groq, Anthropic)
 * sem alterar os controllers.
 */
export function registerAIProvider(adapter: AIProviderAdapter): void {
  providers.set(adapter.name, adapter);
}

export function getRegisteredProviders(): string[] {
  return Array.from(providers.keys());
}

export function getCandidateModelsForProfile(
  profile: AITaskProfile,
  modelOverride?: string
): string[] {
  const envProfileModel =
    profile === 'fast'
      ? process.env.AI_FAST_MODEL?.trim()
      : profile === 'balanced'
      ? process.env.AI_BALANCED_MODEL?.trim()
      : process.env.AI_STRATEGIC_MODEL?.trim();

  const globalEnvModel = process.env.GEMINI_MODEL?.trim();

  const baseList: readonly string[] =
    profile === 'fast'
      ? FAST_CANDIDATE_MODELS
      : profile === 'balanced'
      ? BALANCED_CANDIDATE_MODELS
      : STRATEGIC_CANDIDATE_MODELS;

  const prioritized = [
    modelOverride?.trim(),
    envProfileModel,
    // Só aplica GEMINI_MODEL global no topo para balanced/strategic, preservando velocidade do fast
    profile !== 'fast' ? globalEnvModel : undefined,
    ...baseList,
  ].filter((m): m is string => Boolean(m));

  return Array.from(new Set(prioritized));
}

function resolveThinkingEffort(req: AIGenerateRequest): AIThinkingEffort {
  if (req.thinkingEffort) return req.thinkingEffort;

  const envEffort = process.env.AI_THINKING_LEVEL?.trim().toLowerCase();
  if (
    req.profile !== 'fast' &&
    (envEffort === 'minimal' || envEffort === 'low' || envEffort === 'medium' || envEffort === 'high')
  ) {
    return envEffort;
  }

  return DEFAULT_PROFILE_CONFIG[req.profile].thinkingEffort;
}

function orderCandidatesByCircuitHealth(providerName: string, models: string[]): string[] {
  const now = Date.now();
  const healthy: string[] = [];
  const coolingDown: string[] = [];

  for (const model of models) {
    const key = `${providerName}:${model}`;
    if (isCircuitOpen(key, now)) {
      coolingDown.push(model);
    } else {
      healthy.push(model);
    }
  }

  // Se todos estiverem em cooldown, tenta na ordem do cooldown mais antigo primeiro
  coolingDown.sort(
    (a, b) =>
      getCircuitOpenUntil(`${providerName}:${a}`) - getCircuitOpenUntil(`${providerName}:${b}`)
  );

  return [...healthy, ...coolingDown];
}

function resolveProvider(providerOverride?: string): AIProviderAdapter {
  const preferred = providerOverride || process.env.AI_DEFAULT_PROVIDER?.trim() || 'gemini';
  const adapter = providers.get(preferred);
  if (!adapter) {
    throw new Error(`Provedor de IA "${preferred}" não está registrado.`);
  }
  if (!adapter.isAvailable()) {
    throw new Error(`Provedor de IA "${preferred}" não possui credenciais configuradas.`);
  }
  return adapter;
}

function logTelemetry(params: {
  operation: string;
  profile: AITaskProfile;
  provider: string;
  model: string;
  thinkingEffort: AIThinkingEffort;
  durationMs: number;
  attempts: number;
  streamed: boolean;
  usage?: AIUsageMetrics;
}) {
  const usageStr = params.usage
    ? ` | tokens(in=${params.usage.promptTokens ?? '?'}, out=${params.usage.outputTokens ?? '?'}, think=${params.usage.thoughtTokens ?? 0})`
    : '';
  console.log(
    `[AI Router] ${params.operation} | profile=${params.profile} | ${params.provider}:${params.model} | think=${params.thinkingEffort} | ${params.durationMs}ms | attempts=${params.attempts}${params.streamed ? ' | stream' : ''}${usageStr}`
  );
}

export async function generateWithAI(req: AIGenerateRequest): Promise<AIGenerateResult> {
  const provider = resolveProvider(req.providerOverride);
  const thinkingEffort = resolveThinkingEffort(req);
  const timeoutMs = req.timeoutMs ?? DEFAULT_PROFILE_CONFIG[req.profile].timeoutMs;
  const rawCandidates = getCandidateModelsForProfile(req.profile, req.modelOverride);
  const orderedModels = req.modelOverride
    ? rawCandidates
    : orderCandidatesByCircuitHealth(provider.name, rawCandidates);

  const startedAt = Date.now();
  let lastError: any = null;
  let attempts = 0;

  for (const model of orderedModels) {
    attempts += 1;
    const circuitKey = `${provider.name}:${model}`;
    try {
      const result = await provider.generate(
        model,
        { ...req, thinkingEffort },
        timeoutMs
      );
      recordSuccess(circuitKey);
      const durationMs = Date.now() - startedAt;

      logTelemetry({
        operation: req.operationLabel || 'generate',
        profile: req.profile,
        provider: provider.name,
        model,
        thinkingEffort,
        durationMs,
        attempts,
        streamed: false,
        usage: result.usage,
      });

      recordAiCall({
        operation: req.operationLabel || 'generate',
        profile: req.profile,
        provider: provider.name,
        model,
        thinkingEffort,
        durationMs,
        attempts,
        streamed: false,
        status: 'ok',
        promptTokens: result.usage?.promptTokens,
        outputTokens: result.usage?.outputTokens,
        thoughtTokens: result.usage?.thoughtTokens,
      });

      return {
        text: result.text,
        modelUsed: model,
        providerUsed: provider.name,
        durationMs,
        attempts,
        usage: result.usage,
      };
    } catch (err: any) {
      lastError = err;
      recordFailure(circuitKey, err);
      recordAiCall({
        operation: req.operationLabel || 'generate',
        profile: req.profile,
        provider: provider.name,
        model,
        thinkingEffort,
        durationMs: Date.now() - startedAt,
        attempts,
        streamed: false,
        status: 'error',
        error: err?.message || String(err),
      });
      console.warn(
        `[AI Router] Falha em ${circuitKey} (${req.operationLabel || req.profile}):`,
        err?.message || err
      );
      // Pequeno intervalo apenas em caso de rate limit antes de tentar próximo candidato
      if (isRateLimitError(err)) {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
  }

  throw lastError || new Error('Todos os modelos de IA falharam ao processar a requisição.');
}

export async function streamWithAI(
  req: AIGenerateRequest,
  onDelta: (delta: string, accumulated: string) => void
): Promise<AIGenerateResult> {
  const provider = resolveProvider(req.providerOverride);
  const thinkingEffort = resolveThinkingEffort(req);
  const timeoutMs = req.timeoutMs ?? DEFAULT_PROFILE_CONFIG[req.profile].timeoutMs;
  const rawCandidates = getCandidateModelsForProfile(req.profile, req.modelOverride);
  const orderedModels = req.modelOverride
    ? rawCandidates
    : orderCandidatesByCircuitHealth(provider.name, rawCandidates);

  const startedAt = Date.now();
  let lastError: any = null;
  let attempts = 0;

  for (const model of orderedModels) {
    attempts += 1;
    const circuitKey = `${provider.name}:${model}`;
    let accumulated = '';
    let finalUsage: AIUsageMetrics | undefined;

    try {
      for await (const chunk of provider.generateStream(
        model,
        { ...req, thinkingEffort },
        timeoutMs
      )) {
        if (chunk.usage) {
          finalUsage = chunk.usage;
        }
        if (chunk.delta) {
          accumulated += chunk.delta;
          onDelta(chunk.delta, accumulated);
        }
      }

      if (!accumulated.trim()) {
        throw new Error(`Stream vazio retornado pelo modelo ${model}`);
      }

      recordSuccess(circuitKey);
      const durationMs = Date.now() - startedAt;

      logTelemetry({
        operation: req.operationLabel || 'stream',
        profile: req.profile,
        provider: provider.name,
        model,
        thinkingEffort,
        durationMs,
        attempts,
        streamed: true,
        usage: finalUsage,
      });

      recordAiCall({
        operation: req.operationLabel || 'stream',
        profile: req.profile,
        provider: provider.name,
        model,
        thinkingEffort,
        durationMs,
        attempts,
        streamed: true,
        status: 'ok',
        promptTokens: finalUsage?.promptTokens,
        outputTokens: finalUsage?.outputTokens,
        thoughtTokens: finalUsage?.thoughtTokens,
      });

      return {
        text: accumulated.trim(),
        modelUsed: model,
        providerUsed: provider.name,
        durationMs,
        attempts,
        usage: finalUsage,
      };
    } catch (err: any) {
      lastError = err;
      recordFailure(circuitKey, err);
      recordAiCall({
        operation: req.operationLabel || 'stream',
        profile: req.profile,
        provider: provider.name,
        model,
        thinkingEffort,
        durationMs: Date.now() - startedAt,
        attempts,
        streamed: true,
        status: 'error',
        error: err?.message || String(err),
      });
      console.warn(
        `[AI Router] Falha no stream ${circuitKey} (${req.operationLabel || req.profile}):`,
        err?.message || err
      );

      // Se já enviou conteúdo parcial ao cliente, não recomeçar stream do zero para evitar texto duplicado
      if (accumulated.length > 0) {
        throw err;
      }
    }
  }

  throw lastError || new Error('Todos os modelos de IA falharam durante o streaming.');
}

export { isRateLimitError };
