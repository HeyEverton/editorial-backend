import { Request, Response, NextFunction } from 'express';
import axios from 'axios';
import { recordHttpCall, recordRequest } from './telescope.service.js';

const IGNORED_PATH_PREFIXES = ['/api/admin/telescope', '/health'];

const PUBLIC_TOKEN_PATH_REGEX = /^(\/api\/public\/(?:review|briefing|proposal|production)\/)([^/?#]+)/i;

function redactPublicPathToken(rawPath: string): string {
  return rawPath.replace(PUBLIC_TOKEN_PATH_REGEX, '$1[REDACTED]');
}

/**
 * Middleware Express leve que captura método, rota, status, latência e usuário
 * para o painel Runa Telescope (ignorando rotas do próprio Telescope e /health).
 */
export function telescopeRequestMiddleware(req: Request, res: Response, next: NextFunction): void {
  const path = req.originalUrl || req.url || '';
  if (IGNORED_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    next();
    return;
  }

  const startedAt = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Math.round(Number(process.hrtime.bigint() - startedAt) / 1_000_000);
    const user = (req as any).user;
    const hasQuery = req.query && Object.keys(req.query).length > 0;
    const hasBody =
      req.body &&
      typeof req.body === 'object' &&
      Object.keys(req.body).length > 0 &&
      req.method !== 'GET';

    recordRequest({
      method: req.method,
      path: redactPublicPathToken(path.split('?')[0]),
      statusCode: res.statusCode,
      durationMs,
      userId: user?.id ? String(user.id) : undefined,
      userEmail: user?.email ? String(user.email) : undefined,
      ip: req.ip,
      query: hasQuery ? (req.query as Record<string, unknown>) : undefined,
      body: hasBody ? req.body : undefined,
    });
  });

  next();
}

let axiosInstrumented = false;

/**
 * Instrumenta chamadas externas feitas com a instância global do axios
 * (Asaas, WhatsApp, Meta CAPI, etc.).
 */
export function installAxiosTelescope(): void {
  if (axiosInstrumented) return;
  axiosInstrumented = true;

  axios.interceptors.request.use((config) => {
    (config as any).__telescopeStart = process.hrtime.bigint();
    return config;
  });

  axios.interceptors.response.use(
    (response) => {
      const start = (response.config as any)?.__telescopeStart as bigint | undefined;
      const durationMs = start
        ? Math.round(Number(process.hrtime.bigint() - start) / 1_000_000)
        : 0;
      const fullUrl = response.config.baseURL
        ? `${response.config.baseURL.replace(/\/+$/, '')}/${String(response.config.url || '').replace(/^\/+/, '')}`
        : String(response.config.url || '');

      recordHttpCall({
        method: String(response.config.method || 'GET').toUpperCase(),
        url: fullUrl,
        statusCode: response.status,
        durationMs,
        status: 'ok',
      });
      return response;
    },
    (error) => {
      const config = error?.config || {};
      const start = (config as any)?.__telescopeStart as bigint | undefined;
      const durationMs = start
        ? Math.round(Number(process.hrtime.bigint() - start) / 1_000_000)
        : 0;
      const fullUrl = config.baseURL
        ? `${String(config.baseURL).replace(/\/+$/, '')}/${String(config.url || '').replace(/^\/+/, '')}`
        : String(config.url || 'unknown');

      recordHttpCall({
        method: String(config.method || 'GET').toUpperCase(),
        url: fullUrl,
        statusCode: error?.response?.status,
        durationMs,
        status: 'error',
        error: error?.message || 'HTTP request failed',
      });
      return Promise.reject(error);
    }
  );
}
