import { Response } from 'express';
import { RbacRequest } from '../middleware/rbac.middleware.js';
import { isAdminUser } from '../lib/planLimits.js';
import {
  clearTelescope,
  getTelescopeEntries,
  getTelescopeOverview,
  setTelescopeRecording,
  TelescopeEntryType,
} from '../services/telescope.service.js';

const VALID_TYPES = new Set<TelescopeEntryType>([
  'requests',
  'ai',
  'http',
  'queries',
  'exceptions',
]);

function ensureSystemAdmin(req: RbacRequest, res: Response): boolean {
  if (!isAdminUser(req.userFull)) {
    res.status(403).json({
      error: 'Acesso restrito',
      message: 'O Runa Telescope está disponível apenas para administradores do sistema.',
    });
    return false;
  }
  return true;
}

export function getTelescopeOverviewHandler(req: RbacRequest, res: Response): void {
  if (!ensureSystemAdmin(req, res)) return;
  res.json(getTelescopeOverview());
}

export function getTelescopeEntriesHandler(req: RbacRequest, res: Response): void {
  if (!ensureSystemAdmin(req, res)) return;
  const rawType = String(req.query.type || 'requests') as TelescopeEntryType;
  const type: TelescopeEntryType = VALID_TYPES.has(rawType) ? rawType : 'requests';
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const limit = req.query.limit ? Number(req.query.limit) : 100;
  const onlySlow = req.query.onlySlow === 'true';
  const onlyErrors = req.query.onlyErrors === 'true';

  const entries = getTelescopeEntries(type, { search, limit, onlySlow, onlyErrors });
  res.json({ type, entries });
}

export function clearTelescopeHandler(req: RbacRequest, res: Response): void {
  if (!ensureSystemAdmin(req, res)) return;
  const rawType = req.body?.type ? (String(req.body.type) as TelescopeEntryType) : undefined;
  const type = rawType && VALID_TYPES.has(rawType) ? rawType : undefined;
  clearTelescope(type);
  res.json({ message: 'Registros do Telescope limpos com sucesso.', cleared: type || 'all' });
}

export function toggleTelescopeHandler(req: RbacRequest, res: Response): void {
  if (!ensureSystemAdmin(req, res)) return;
  const enabled = Boolean(req.body?.enabled);
  const recording = setTelescopeRecording(enabled);
  res.json({ recording });
}
