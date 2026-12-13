export type AITaskProfile = 'fast' | 'balanced' | 'strategic';

export type AIThinkingEffort = 'minimal' | 'low' | 'medium' | 'high';

export interface AIInlineDataPart {
  inlineData: {
    mimeType: string;
    data: string;
  };
}

export interface AITextPart {
  text: string;
}

export type AIContentPart = AITextPart | AIInlineDataPart;

export interface AIUsageMetrics {
  promptTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number;
  totalTokens?: number;
}

export interface AIGenerateRequest {
  profile: AITaskProfile;
  /** Prompt em texto simples (ou use `parts` para conteúdo multimodal como áudio) */
  prompt?: string;
  parts?: AIContentPart[];
  systemInstruction?: string;
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: string;
  responseSchema?: unknown;
  thinkingEffort?: AIThinkingEffort;
  timeoutMs?: number;
  /** Override opcional para testes/benchmark de um modelo específico */
  modelOverride?: string;
  /** Override opcional de provedor (ex: 'gemini', 'openai', 'groq') */
  providerOverride?: string;
  /** Rótulo para logs de telemetria (ex: 'generate:generative', 'refine:caption') */
  operationLabel?: string;
}

export interface AIGenerateResult {
  text: string;
  modelUsed: string;
  providerUsed: string;
  durationMs: number;
  attempts: number;
  usage?: AIUsageMetrics;
}

export interface AIProviderCallResult {
  text: string;
  usage?: AIUsageMetrics;
}

export interface AIStreamChunk {
  delta: string;
  usage?: AIUsageMetrics;
}

export interface AIProviderAdapter {
  readonly name: string;
  isAvailable(): boolean;
  generate(
    model: string,
    req: AIGenerateRequest,
    timeoutMs: number
  ): Promise<AIProviderCallResult>;
  generateStream(
    model: string,
    req: AIGenerateRequest,
    timeoutMs: number
  ): AsyncGenerator<AIStreamChunk, void, unknown>;
}
