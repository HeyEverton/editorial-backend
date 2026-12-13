import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  AIGenerateRequest,
  AIProviderAdapter,
  AIProviderCallResult,
  AIStreamChunk,
  AIThinkingEffort,
  AIUsageMetrics,
} from './ai.types.js';

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timeoutId: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(`Timeout após ${Math.round(ms / 1000)}s em ${label}`));
    }, ms);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

function parseGeminiApiKeys(): string[] {
  const multi = (process.env.GEMINI_API_KEYS || '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  const single = process.env.GEMINI_API_KEY?.trim();
  const keys = multi.length > 0 ? multi : single ? [single] : [];
  return Array.from(new Set(keys));
}

function buildThinkingConfig(
  model: string,
  effort: AIThinkingEffort | undefined
): Record<string, unknown> | undefined {
  if (!effort) return undefined;

  const lower = model.toLowerCase();

  // Família Gemini 2.5 usa thinkingBudget numérico (0 desativa o pensamento)
  if (lower.startsWith('gemini-2.5')) {
    const budgetMap: Record<AIThinkingEffort, number> = {
      minimal: 0,
      low: 512,
      medium: 2048,
      high: 4096,
    };
    return { thinkingBudget: budgetMap[effort] };
  }

  // Família Gemini 3.x usa thinkingLevel enum
  if (lower.startsWith('gemini-3')) {
    const levelMap: Record<AIThinkingEffort, ThinkingLevel> = {
      minimal: ThinkingLevel.MINIMAL,
      low: ThinkingLevel.LOW,
      medium: ThinkingLevel.MEDIUM,
      high: ThinkingLevel.HIGH,
    };
    return { thinkingLevel: levelMap[effort] };
  }

  return undefined;
}

function extractUsage(usageMetadata: any): AIUsageMetrics | undefined {
  if (!usageMetadata || typeof usageMetadata !== 'object') return undefined;
  return {
    promptTokens: usageMetadata.promptTokenCount,
    outputTokens: usageMetadata.candidatesTokenCount,
    thoughtTokens: usageMetadata.thoughtsTokenCount,
    totalTokens: usageMetadata.totalTokenCount,
  };
}

function buildContents(req: AIGenerateRequest): any {
  if (req.parts && req.parts.length > 0) {
    return [{ role: 'user', parts: req.parts }];
  }
  return req.prompt || '';
}

function buildConfig(model: string, req: AIGenerateRequest): Record<string, any> {
  const config: Record<string, any> = {};

  if (req.systemInstruction) {
    config.systemInstruction = req.systemInstruction;
  }
  if (typeof req.temperature === 'number') {
    config.temperature = req.temperature;
  }
  if (typeof req.maxOutputTokens === 'number' && req.maxOutputTokens > 0) {
    config.maxOutputTokens = req.maxOutputTokens;
  }
  if (req.responseMimeType) {
    config.responseMimeType = req.responseMimeType;
  }
  if (req.responseSchema) {
    config.responseSchema = req.responseSchema;
  }

  const thinkingConfig = buildThinkingConfig(model, req.thinkingEffort);
  if (thinkingConfig) {
    config.thinkingConfig = thinkingConfig;
  }

  return config;
}

/**
 * Adapter Gemini com suporte a pool de múltiplas chaves (round-robin via GEMINI_API_KEYS)
 * e singleton de clientes para reuso de conexões HTTP keep-alive.
 */
export class GeminiProvider implements AIProviderAdapter {
  readonly name = 'gemini';
  private clients = new Map<string, GoogleGenAI>();
  private keyCursor = 0;

  isAvailable(): boolean {
    return parseGeminiApiKeys().length > 0;
  }

  private getClient(): GoogleGenAI {
    const keys = parseGeminiApiKeys();
    if (keys.length === 0) {
      throw new Error('Chave API GEMINI_API_KEY não configurada no servidor.');
    }

    const key = keys[this.keyCursor % keys.length];
    this.keyCursor = (this.keyCursor + 1) % keys.length;

    let client = this.clients.get(key);
    if (!client) {
      client = new GoogleGenAI({ apiKey: key });
      this.clients.set(key, client);
    }
    return client;
  }

  async generate(
    model: string,
    req: AIGenerateRequest,
    timeoutMs: number
  ): Promise<AIProviderCallResult> {
    const ai = this.getClient();
    const response = await withTimeout(
      ai.models.generateContent({
        model,
        contents: buildContents(req),
        config: buildConfig(model, req),
      }),
      timeoutMs,
      `gemini:${model}`
    );

    const text = response.text?.trim() || '';
    if (!text) {
      throw new Error(`Resposta vazia retornada pelo modelo ${model}`);
    }

    return {
      text,
      usage: extractUsage((response as any).usageMetadata),
    };
  }

  async *generateStream(
    model: string,
    req: AIGenerateRequest,
    timeoutMs: number
  ): AsyncGenerator<AIStreamChunk, void, unknown> {
    const ai = this.getClient();
    const deadline = Date.now() + timeoutMs;

    const stream = await withTimeout(
      ai.models.generateContentStream({
        model,
        contents: buildContents(req),
        config: buildConfig(model, req),
      }),
      Math.min(timeoutMs, 25_000),
      `gemini-stream:${model}`
    );

    for await (const chunk of stream) {
      if (Date.now() > deadline) {
        throw new Error(`Timeout durante streaming após ${Math.round(timeoutMs / 1000)}s em gemini:${model}`);
      }
      const delta = chunk.text || '';
      const usage = extractUsage((chunk as any).usageMetadata);
      if (delta || usage) {
        yield { delta, usage };
      }
    }
  }
}
