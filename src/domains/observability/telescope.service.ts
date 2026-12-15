import crypto from 'node:crypto';
import { getCircuitSnapshot } from '../ai/circuitBreaker.js';

export type TelescopeEntryType = 'requests' | 'ai' | 'http' | 'queries' | 'exceptions';

export interface TelescopeRequestEntry {
  id: string;
  timestamp: string;
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
  userId?: string;
  userEmail?: string;
  ip?: string;
  query?: Record<string, unknown>;
  body?: unknown;
}

export interface TelescopeAiEntry {
  id: string;
  timestamp: string;
  operation: string;
  profile: string;
  provider: string;
  model: string;
  thinkingEffort: string;
  durationMs: number;
  attempts: number;
  streamed: boolean;
  status: 'ok' | 'error';
  promptTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number;
  error?: string;
}

export interface TelescopeHttpEntry {
  id: string;
  timestamp: string;
  method: string;
  url: string;
  statusCode?: number;
  durationMs: number;
  status: 'ok' | 'error';
  error?: string;
}

export interface TelescopeQueryEntry {
  id: string;
  timestamp: string;
  model: string;
  action: string;
  durationMs: number;
  slow: boolean;
  status: 'ok' | 'error';
  error?: string;
}

export interface TelescopeExceptionEntry {
  id: string;
  timestamp: string;
  name: string;
  message: string;
  stack?: string;
  method?: string;
  path?: string;
  userId?: string;
}

const LIMITS: Record<TelescopeEntryType, number> = {
  requests: 250,
  ai: 150,
  http: 150,
  queries: 200,
  exceptions: 100,
};

const SLOW_QUERY_THRESHOLD_MS = 100;

const SENSITIVE_KEY_PATTERN =
  /(password|senha|token|secret|authorization|apikey|api_key|cpf|creditcard|cvv|ccv|cardnumber|cookie)/i;

let recordingEnabled = true;

const store: {
  requests: TelescopeRequestEntry[];
  ai: TelescopeAiEntry[];
  http: TelescopeHttpEntry[];
  queries: TelescopeQueryEntry[];
  exceptions: TelescopeExceptionEntry[];
} = {
  requests: [],
  ai: [],
  http: [],
  queries: [],
  exceptions: [],
};

function makeId(): string {
  return crypto.randomBytes(6).toString('hex');
}

function pushBounded<T>(arr: T[], item: T, max: number): void {
  arr.unshift(item);
  if (arr.length > max) {
    arr.length = max;
  }
}

/**
 * Sanitiza payloads antes de guardar em memória: mascara campos sensíveis
 * e trunca strings muito longas (ex: base64 de áudio/imagens) para manter RAM baixa.
 */
export function sanitizePayload(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.length > 280) {
      return `${value.slice(0, 280)}… [${value.length} chars]`;
    }
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= 3) return '[truncated]';

  if (Array.isArray(value)) {
    const sliced = value.slice(0, 12).map((item) => sanitizePayload(item, depth + 1));
    if (value.length > 12) sliced.push(`… +${value.length - 12} items`);
    return sliced;
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>).slice(0, 25);
    for (const [k, v] of entries) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else if (k.toLowerCase().includes('base64') && typeof v === 'string') {
        out[k] = `[BASE64 ${v.length} chars]`;
      } else {
        out[k] = sanitizePayload(v, depth + 1);
      }
    }
    return out;
  }

  return String(value);
}

export function sanitizeUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_KEY_PATTERN.test(key) || key.toLowerCase() === 'key') {
        parsed.searchParams.set(key, 'REDACTED');
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl.slice(0, 260);
  }
}

export function isTelescopeRecording(): boolean {
  return recordingEnabled;
}

export function setTelescopeRecording(enabled: boolean): boolean {
  recordingEnabled = Boolean(enabled);
  return recordingEnabled;
}

export function recordRequest(entry: Omit<TelescopeRequestEntry, 'id' | 'timestamp'>): void {
  if (!recordingEnabled) return;
  pushBounded(
    store.requests,
    {
      id: makeId(),
      timestamp: new Date().toISOString(),
      ...entry,
      query: entry.query ? (sanitizePayload(entry.query) as Record<string, unknown>) : undefined,
      body: entry.body !== undefined ? sanitizePayload(entry.body) : undefined,
    },
    LIMITS.requests
  );
}

export function recordAiCall(entry: Omit<TelescopeAiEntry, 'id' | 'timestamp'>): void {
  if (!recordingEnabled) return;
  pushBounded(
    store.ai,
    {
      id: makeId(),
      timestamp: new Date().toISOString(),
      ...entry,
      error: entry.error ? String(entry.error).slice(0, 400) : undefined,
    },
    LIMITS.ai
  );
}

export function recordHttpCall(entry: Omit<TelescopeHttpEntry, 'id' | 'timestamp'>): void {
  if (!recordingEnabled) return;
  pushBounded(
    store.http,
    {
      id: makeId(),
      timestamp: new Date().toISOString(),
      ...entry,
      url: sanitizeUrl(entry.url),
      error: entry.error ? String(entry.error).slice(0, 400) : undefined,
    },
    LIMITS.http
  );
}

export function recordQuery(entry: Omit<TelescopeQueryEntry, 'id' | 'timestamp' | 'slow'>): void {
  if (!recordingEnabled) return;
  pushBounded(
    store.queries,
    {
      id: makeId(),
      timestamp: new Date().toISOString(),
      ...entry,
      slow: entry.durationMs >= SLOW_QUERY_THRESHOLD_MS,
      error: entry.error ? String(entry.error).slice(0, 400) : undefined,
    },
    LIMITS.queries
  );
}

export function recordException(
  err: unknown,
  context?: { method?: string; path?: string; userId?: string }
): void {
  if (!recordingEnabled) return;
  const errorObj = err instanceof Error ? err : new Error(String(err));
  pushBounded(
    store.exceptions,
    {
      id: makeId(),
      timestamp: new Date().toISOString(),
      name: errorObj.name || 'Error',
      message: (errorObj.message || 'Erro desconhecido').slice(0, 500),
      stack: errorObj.stack ? errorObj.stack.slice(0, 2200) : undefined,
      method: context?.method,
      path: context?.path,
      userId: context?.userId,
    },
    LIMITS.exceptions
  );
}

export function getTelescopeEntries(
  type: TelescopeEntryType,
  options?: { search?: string; limit?: number; onlySlow?: boolean; onlyErrors?: boolean }
): unknown[] {
  const limit = Math.min(Math.max(Number(options?.limit) || 100, 1), 250);
  const search = (options?.search || '').trim().toLowerCase();

  let list: any[] = store[type] || [];

  if (options?.onlySlow && type === 'queries') {
    list = list.filter((item: TelescopeQueryEntry) => item.slow);
  }
  if (options?.onlyErrors) {
    if (type === 'requests') {
      list = list.filter((item: TelescopeRequestEntry) => item.statusCode >= 400);
    } else if (type === 'ai' || type === 'http' || type === 'queries') {
      list = list.filter((item) => item.status === 'error');
    }
  }

  if (search) {
    list = list.filter((item) => JSON.stringify(item).toLowerCase().includes(search));
  }

  return list.slice(0, limit);
}

export function clearTelescope(type?: TelescopeEntryType): void {
  if (type && store[type]) {
    store[type].length = 0;
    return;
  }
  store.requests.length = 0;
  store.ai.length = 0;
  store.http.length = 0;
  store.queries.length = 0;
  store.exceptions.length = 0;
}

export function getTelescopeOverview() {
  const mem = process.memoryUsage();
  const toMb = (bytes: number) => Math.round((bytes / 1024 / 1024) * 10) / 10;

  const avgRequestMs =
    store.requests.length > 0
      ? Math.round(
          store.requests.reduce((acc, r) => acc + r.durationMs, 0) / store.requests.length
        )
      : 0;

  const errorRequestsCount = store.requests.filter((r) => r.statusCode >= 500).length;
  const errorRatePercent =
    store.requests.length > 0
      ? Math.round((errorRequestsCount / store.requests.length) * 1000) / 10
      : 0;

  const avgAiMs =
    store.ai.length > 0
      ? Math.round(store.ai.reduce((acc, a) => acc + a.durationMs, 0) / store.ai.length)
      : 0;

  const slowQueriesCount = store.queries.filter((q) => q.slow).length;

  return {
    recording: recordingEnabled,
    uptimeSeconds: Math.round(process.uptime()),
    nodeVersion: process.version,
    env: process.env.NODE_ENV || 'development',
    memoryMb: {
      rss: toMb(mem.rss),
      heapUsed: toMb(mem.heapUsed),
      heapTotal: toMb(mem.heapTotal),
    },
    counts: {
      requests: store.requests.length,
      ai: store.ai.length,
      http: store.http.length,
      queries: store.queries.length,
      exceptions: store.exceptions.length,
    },
    metrics: {
      avgRequestMs,
      avgAiMs,
      errorRatePercent,
      slowQueriesCount,
      slowQueryThresholdMs: SLOW_QUERY_THRESHOLD_MS,
    },
    aiCircuitBreaker: getCircuitSnapshot(),
  };
}
