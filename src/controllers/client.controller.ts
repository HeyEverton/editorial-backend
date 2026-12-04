import { Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { generateUlid } from '../lib/ulid.js';
import { cleanPlainText } from '../lib/validators.js';
import { getEffectivePlanLimits } from '../lib/planLimits.js';

function sanitizeImageUrl(url?: unknown): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (
    /^https?:\/\//i.test(trimmed) ||
    /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/i.test(trimmed)
  ) {
    return trimmed;
  }
  return null;
}

function normalizeClientPayload(body: any) {
  const opacityNum = Number(body.watermarkOpacity);
  const watermarkOpacity = Number.isFinite(opacityNum)
    ? Math.min(0.5, Math.max(0.04, opacityNum))
    : 0.12;

  return {
    name: cleanPlainText(body.name).slice(0, 120),
    niche: cleanPlainText(body.niche || '').slice(0, 180),
    targetAudience: String(body.targetAudience || '').trim().slice(0, 2000),
    pains: String(body.pains || '').trim().slice(0, 2000),
    desires: String(body.desires || '').trim().slice(0, 2000),
    toneOfVoice: cleanPlainText(body.toneOfVoice || '').slice(0, 180),
    differential: String(body.differential || '').trim().slice(0, 2000),
    preset: cleanPlainText(body.preset || 'classic_gold').slice(0, 50) || 'classic_gold',
    colorBackground: cleanPlainText(body.colorBackground || '#fffaf0').slice(0, 40) || '#fffaf0',
    colorTitle: cleanPlainText(body.colorTitle || '#8a6d3b').slice(0, 40) || '#8a6d3b',
    colorText: cleanPlainText(body.colorText || '#1a1a1a').slice(0, 40) || '#1a1a1a',
    colorCard: cleanPlainText(body.colorCard || '#ffffff').slice(0, 40) || '#ffffff',
    colorCardText: cleanPlainText(body.colorCardText || '#1a1a1a').slice(0, 40) || '#1a1a1a',
    colorCardAccent: cleanPlainText(body.colorCardAccent || '#8a6d3b').slice(0, 40) || '#8a6d3b',
    fontStyle: ['classic', 'modern', 'minimal'].includes(body.fontStyle) ? body.fontStyle : 'classic',
    fontTitle: cleanPlainText(body.fontTitle || 'playfair').slice(0, 40) || 'playfair',
    fontBody: cleanPlainText(body.fontBody || 'inter').slice(0, 40) || 'inter',
    backgroundPattern: cleanPlainText(body.backgroundPattern || 'pontinhos').slice(0, 40) || 'pontinhos',
    watermarkImage: sanitizeImageUrl(body.watermarkImage),
    watermarkOpacity,
    watermarkGrayscale: body.watermarkGrayscale !== false,
    socialMediaSignature: cleanPlainText(body.socialMediaSignature || '').slice(0, 120) || null,
    designerSignature: cleanPlainText(body.designerSignature || '').slice(0, 120) || null,
    agencySignature: cleanPlainText(body.agencySignature || '').slice(0, 120) || null,
    companyName: cleanPlainText(body.companyName || '').slice(0, 120) || null,
    notes: String(body.notes || '').trim().slice(0, 2000) || null,
  };
}

export async function getClients(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const [clients, user] = await Promise.all([
      prisma.clientBrandKit.findMany({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
        include: {
          _count: {
            select: { projects: true },
          },
        },
      }),
      prisma.user.findUnique({
        where: { id: userId },
        include: { plan: true, role: true },
      }),
    ]);

    const limits = getEffectivePlanLimits(user);

    res.json({
      clients,
      limits: {
        maxClients: limits.maxClients,
        currentCount: clients.length,
        planName: limits.planName,
      },
    });
  } catch (error) {
    console.error('[ClientController] Erro ao listar clientes:', error);
    res.status(500).json({ error: 'Erro interno ao listar clientes do Cofre' });
  }
}

export async function getClientById(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    const id = String(req.params.id || '');
    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const client = await prisma.clientBrandKit.findFirst({
      where: { id, userId },
      include: {
        _count: { select: { projects: true } },
      },
    });

    if (!client) {
      res.status(404).json({ error: 'Cliente não encontrado no Cofre' });
      return;
    }

    res.json({ client });
  } catch (error) {
    console.error('[ClientController] Erro ao buscar cliente:', error);
    res.status(500).json({ error: 'Erro interno ao buscar cliente' });
  }
}

export async function createClient(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const payload = normalizeClientPayload(req.body || {});
    if (!payload.name) {
      res.status(400).json({ error: 'O nome do cliente é obrigatório.' });
      return;
    }

    const [user, existingCount] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        include: { plan: true, role: true },
      }),
      prisma.clientBrandKit.count({ where: { userId } }),
    ]);

    const limits = getEffectivePlanLimits(user);
    if (limits.maxClients !== -1 && existingCount >= limits.maxClients) {
      res.status(403).json({
        error: 'Limite de clientes atingido',
        message: `Seu plano ${limits.planName} permite até ${limits.maxClients} cliente(s) salvo(s) no Cofre. Exclua um cliente ou faça upgrade para ampliar sua capacidade.`,
      });
      return;
    }

    const client = await prisma.clientBrandKit.create({
      data: {
        id: generateUlid(),
        userId,
        ...payload,
      },
      include: {
        _count: { select: { projects: true } },
      },
    });

    res.status(201).json({ message: 'Cliente salvo no Cofre com sucesso', client });
  } catch (error) {
    console.error('[ClientController] Erro ao criar cliente:', error);
    res.status(500).json({ error: 'Erro interno ao salvar cliente no Cofre' });
  }
}

export async function updateClient(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    const id = String(req.params.id || '');
    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const existing = await prisma.clientBrandKit.findFirst({ where: { id, userId } });
    if (!existing) {
      res.status(404).json({ error: 'Cliente não encontrado no Cofre' });
      return;
    }

    const payload = normalizeClientPayload({ ...existing, ...(req.body || {}) });
    if (!payload.name) {
      res.status(400).json({ error: 'O nome do cliente é obrigatório.' });
      return;
    }

    const client = await prisma.clientBrandKit.update({
      where: { id },
      data: payload,
      include: {
        _count: { select: { projects: true } },
      },
    });

    res.json({ message: 'Cliente atualizado com sucesso', client });
  } catch (error) {
    console.error('[ClientController] Erro ao atualizar cliente:', error);
    res.status(500).json({ error: 'Erro interno ao atualizar cliente' });
  }
}

export async function deleteClient(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    const id = String(req.params.id || '');
    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const existing = await prisma.clientBrandKit.findFirst({ where: { id, userId } });
    if (!existing) {
      res.status(404).json({ error: 'Cliente não encontrado no Cofre' });
      return;
    }

    await prisma.clientBrandKit.delete({ where: { id } });
    res.json({ message: 'Cliente removido do Cofre com sucesso' });
  } catch (error) {
    console.error('[ClientController] Erro ao excluir cliente:', error);
    res.status(500).json({ error: 'Erro interno ao excluir cliente' });
  }
}
