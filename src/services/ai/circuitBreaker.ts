interface CircuitState {
  consecutiveFailures: number;
  openUntil: number;
  lastError?: string;
}

const RATE_LIMIT_COOLDOWN_MS = 60_000;
const ERROR_COOLDOWN_MS = 45_000;
const FAILURE_THRESHOLD = 2;

const circuits = new Map<string, CircuitState>();

export function isRateLimitError(err: any): boolean {
  const status = err?.status ?? err?.statusCode;
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 429 ||
    msg.includes('429') ||
    msg.includes('quota') ||
    msg.includes('exhausted') ||
    msg.includes('rate limit')
  );
}

export function isOverloadedError(err: any): boolean {
  const status = err?.status ?? err?.statusCode ?? err?.error?.code;
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 503 ||
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded')
  );
}

export function isTimeoutError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('timeout');
}

export function isCircuitOpen(key: string, now: number = Date.now()): boolean {
  const state = circuits.get(key);
  if (!state) return false;
  return state.openUntil > now;
}

export function recordSuccess(key: string): void {
  circuits.delete(key);
}

export function recordFailure(key: string, err: any, now: number = Date.now()): void {
  const prev = circuits.get(key) || { consecutiveFailures: 0, openUntil: 0 };
  const consecutiveFailures = prev.consecutiveFailures + 1;
  const rateLimited = isRateLimitError(err);
  const overloaded = isOverloadedError(err);
  const timedOut = isTimeoutError(err);

  let openUntil = prev.openUntil;
  if (rateLimited || overloaded) {
    openUntil = now + RATE_LIMIT_COOLDOWN_MS;
  } else if (timedOut || consecutiveFailures >= FAILURE_THRESHOLD) {
    openUntil = now + ERROR_COOLDOWN_MS;
  }

  circuits.set(key, {
    consecutiveFailures,
    openUntil,
    lastError: String(err?.message || err).slice(0, 240),
  });
}

export function getCircuitOpenUntil(key: string): number {
  return circuits.get(key)?.openUntil || 0;
}

export function resetCircuitBreaker(): void {
  circuits.clear();
}

export function getCircuitSnapshot(now: number = Date.now()): Record<
  string,
  { open: boolean; remainingMs: number; consecutiveFailures: number; lastError?: string }
> {
  const out: Record<
    string,
    { open: boolean; remainingMs: number; consecutiveFailures: number; lastError?: string }
  > = {};
  for (const [key, state] of circuits.entries()) {
    const remainingMs = Math.max(0, state.openUntil - now);
    out[key] = {
      open: remainingMs > 0,
      remainingMs,
      consecutiveFailures: state.consecutiveFailures,
      lastError: state.lastError,
    };
  }
  return out;
}
