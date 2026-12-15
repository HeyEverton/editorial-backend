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
  requests: 500,
  ai: 150,
  http: 150,
  queries: 200,
  exceptions: 100,
};

const RETENTION_DAYS = 7;
const FLUSH_INTERVAL_MS = 1500;
const FLUSH_BATCH_SIZE = 25;
const MAX_PENDING_WRITES = 500;

interface TelescopeDbAdapter {
  telescopeEntry: {
    createMany: (args: any) => Promise<any>;
    findMany: (args: any) => Promise<Array<{ id: string; type: string; payload: any; createdAt: Date }>>;
    deleteMany: (args: any) => Promise<any>;
  };
}

let dbAdapter: TelescopeDbAdapter | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let pruneTimer: ReturnType<typeof setInterval> | null = null;
let isFlushing = false;

const pendingWrites: Array<{
  id: string;
  type: TelescopeEntryType;
  payload: Record<string, unknown>;
  createdAt: Date;
}> = [];

function enqueuePersist(type: TelescopeEntryType, entry: { id: string; timestamp: string }): void {
  if (!dbAdapter) return;
  if (pendingWrites.length >= MAX_PENDING_WRITES) {
    pendingWrites.shift();
  }
  pendingWrites.push({
    id: entry.id,
    type,
    payload: entry as unknown as Record<string, unknown>,
    createdAt: new Date(entry.timestamp),
  });

  if (pendingWrites.length >= FLUSH_BATCH_SIZE) {
    void flushPendingWrites();
    return;
  }

  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flushPendingWrites();
    }, FLUSH_INTERVAL_MS);
    flushTimer.unref?.();
  }
}

async function flushPendingWrites(): Promise<void> {
  if (!dbAdapter || isFlushing || pendingWrites.length === 0) return;
  isFlushing = true;
  const batch = pendingWrites.splice(0, 100);
  try {
    await dbAdapter.telescopeEntry.createMany({
      data: batch,
      skipDuplicates: true,
    });
  } catch (err: any) {
    console.warn('[Telescope] Falha ao persistir lote no MySQL:', err?.message || err);
  } finally {
    isFlushing = false;
    if (pendingWrites.length > 0 && !flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        void flushPendingWrites();
      }, FLUSH_INTERVAL_MS);
      flushTimer.unref?.();
    }
  }
}

async function pruneOldEntries(): Promise<void> {
  if (!dbAdapter) return;
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
  try {
    await dbAdapter.telescopeEntry.deleteMany({
      where: { createdAt: { lt: cutoff } },
    });
  } catch (err: any) {
    console.warn('[Telescope] Falha na limpeza de retenção no MySQL:', err?.message || err);
  }
}

/**
 * Ativa persistência em MySQL para o Runa Telescope, hidrata o ring-buffer
 * com os registros recentes salvos antes do último deploy e agenda limpeza de 7 dias.
 */
export async function initTelescopePersistence(db: TelescopeDbAdapter): Promise<void> {
  dbAdapter = db;

  const types: TelescopeEntryType[] = ['requests', 'ai', 'http', 'queries', 'exceptions'];
  try {
    await Promise.all(
      types.map(async (type) => {
        const rows = await db.telescopeEntry.findMany({
          where: { type },
          orderBy: { createdAt: 'desc' },
          take: LIMITS[type],
        });

        const existingIds = new Set(store[type].map((item: any) => item.id));
        const hydrated = rows
          .map((row) => row.payload)
          .filter((item: any) => item && typeof item === 'object' && !existingIds.has(item.id));

        if (hydrated.length > 0) {
          (store[type] as any[]).push(...hydrated);
          if (store[type].length > LIMITS[type]) {
            store[type].length = LIMITS[type];
          }
        }
      })
    );

    await pruneOldEntries();

    if (!pruneTimer) {
      pruneTimer = setInterval(() => {
        void pruneOldEntries();
      }, 6 * 60 * 60 * 1000);
      pruneTimer.unref?.();
    }

    console.log(
      `[TELESCOPE] Persistência MySQL ativa (hidratados: ${store.requests.length} requests, ${store.exceptions.length} exceptions, ${store.ai.length} ai).`
    );
  } catch (err: any) {
    console.warn('[TELESCOPE] Aviso ao hidratar histórico do MySQL:', err?.message || err);
  }
}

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
  const fullEntry: TelescopeRequestEntry = {
    id: makeId(),
    timestamp: new Date().toISOString(),
    ...entry,
    query: entry.query ? (sanitizePayload(entry.query) as Record<string, unknown>) : undefined,
    body: entry.body !== undefined ? sanitizePayload(entry.body) : undefined,
  };
  pushBounded(store.requests, fullEntry, LIMITS.requests);
  enqueuePersist('requests', fullEntry);
}

export function recordAiCall(entry: Omit<TelescopeAiEntry, 'id' | 'timestamp'>): void {
  if (!recordingEnabled) return;
  const fullEntry: TelescopeAiEntry = {
    id: makeId(),
    timestamp: new Date().toISOString(),
    ...entry,
    error: entry.error ? String(entry.error).slice(0, 400) : undefined,
  };
  pushBounded(store.ai, fullEntry, LIMITS.ai);
  enqueuePersist('ai', fullEntry);
}

export function recordHttpCall(entry: Omit<TelescopeHttpEntry, 'id' | 'timestamp'>): void {
  if (!recordingEnabled) return;
  const fullEntry: TelescopeHttpEntry = {
    id: makeId(),
    timestamp: new Date().toISOString(),
    ...entry,
    url: sanitizeUrl(entry.url),
    error: entry.error ? String(entry.error).slice(0, 400) : undefined,
  };
  pushBounded(store.http, fullEntry, LIMITS.http);
  enqueuePersist('http', fullEntry);
}

export function recordQuery(entry: Omit<TelescopeQueryEntry, 'id' | 'timestamp' | 'slow'>): void {
  if (!recordingEnabled) return;
  const fullEntry: TelescopeQueryEntry = {
    id: makeId(),
    timestamp: new Date().toISOString(),
    ...entry,
    slow: entry.durationMs >= SLOW_QUERY_THRESHOLD_MS,
    error: entry.error ? String(entry.error).slice(0, 400) : undefined,
  };
  pushBounded(store.queries, fullEntry, LIMITS.queries);
  enqueuePersist('queries', fullEntry);
}

export function recordException(
  err: unknown,
  context?: { method?: string; path?: string; userId?: string }
): void {
  if (!recordingEnabled) return;
  const errorObj = err instanceof Error ? err : new Error(String(err));
  const fullEntry: TelescopeExceptionEntry = {
    id: makeId(),
    timestamp: new Date().toISOString(),
    name: errorObj.name || 'Error',
    message: (errorObj.message || 'Erro desconhecido').slice(0, 500),
    stack: errorObj.stack ? errorObj.stack.slice(0, 2200) : undefined,
    method: context?.method,
    path: context?.path,
    userId: context?.userId,
  };
  pushBounded(store.exceptions, fullEntry, LIMITS.exceptions);
  enqueuePersist('exceptions', fullEntry);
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
    for (let i = pendingWrites.length - 1; i >= 0; i--) {
      if (pendingWrites[i].type === type) pendingWrites.splice(i, 1);
    }
    if (dbAdapter) {
      void dbAdapter.telescopeEntry
        .deleteMany({ where: { type } })
        .catch((err: any) => console.warn('[Telescope] Erro ao limpar tabela:', err?.message || err));
    }
    return;
  }
  store.requests.length = 0;
  store.ai.length = 0;
  store.http.length = 0;
  store.queries.length = 0;
  store.exceptions.length = 0;
  pendingWrites.length = 0;
  if (dbAdapter) {
    void dbAdapter.telescopeEntry
      .deleteMany({})
      .catch((err: any) => console.warn('[Telescope] Erro ao limpar tabela:', err?.message || err));
  }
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
