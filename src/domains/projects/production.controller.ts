import crypto from 'node:crypto';
import { Request, Response } from 'express';
import { prisma } from '../../shared/prisma.js';
import { AuthRequest } from '../auth/auth.middleware.js';
import { generateUlid } from '../../shared/ulid.js';
import { getEffectivePlanLimits } from '../payments/planLimits.js';

const ALLOWED_PRODUCTION_STATUSES = new Set(['TODO', 'IN_PROGRESS', 'READY']);

function generateProductionToken(): string {
  return crypto.randomBytes(18).toString('base64url');
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * POST /api/projects/:id/production
 * Ativa, desativa ou regenera o link dedicado "Modo Produção" para Designer / Editor de Vídeo.
 */
export async function configureProjectProduction(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    const projectId = String(req.params.id || '');
    const { enabled, regenerate } = req.body || {};

    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const project = await prisma.project.findFirst({
      where: { id: projectId, userId },
    });

    if (!project) {
      res.status(404).json({ error: 'Projeto não encontrado' });
      return;
    }

    const nextEnabled = typeof enabled === 'boolean' ? enabled : true;
    const nextToken =
      regenerate || !project.productionToken ? generateProductionToken() : project.productionToken;

    const updated = await prisma.project.update({
      where: { id: project.id },
      data: {
        productionToken: nextToken,
        productionEnabled: nextEnabled,
      },
      select: {
        id: true,
        productionToken: true,
        productionEnabled: true,
      },
    });

    res.json({
      message: nextEnabled
        ? 'Link do Modo Produção ativado com sucesso.'
        : 'Link do Modo Produção desativado.',
      productionToken: updated.productionToken,
      productionEnabled: updated.productionEnabled,
    });
  } catch (error) {
    console.error('[ProductionController] Erro ao configurar link de produção:', error);
    res.status(500).json({ error: 'Erro interno ao configurar link de produção' });
  }
}

/**
 * GET /api/public/production/:token
 * Endpoint público (sem login) exclusivo para Designer e Editor de Vídeo.
 * Omite informações financeiras/comerciais e entrega apenas paleta, pautas técnicas e checklist de produção.
 */
export async function getPublicProduction(req: Request, res: Response): Promise<void> {
  try {
    const token = String(req.params.token || '').trim();
    if (!token || token.length < 10) {
      res.status(404).json({ error: 'Link de produção inválido ou expirado.' });
      return;
    }

    const project = await prisma.project.findUnique({
      where: { productionToken: token },
      include: {
        user: {
          include: { plan: true, role: true },
        },
        client: {
          select: {
            name: true,
            niche: true,
            colorBackground: true,
            colorTitle: true,
            colorText: true,
            colorCard: true,
            colorCardText: true,
            colorCardAccent: true,
            fontTitle: true,
            fontBody: true,
          },
        },
        sessionFeedbacks: {
          orderBy: { sessionIndex: 'asc' },
        },
      },
    });

    if (!project || !project.productionEnabled) {
      res.status(404).json({
        error: 'Link indisponível',
        message: 'Este link de produção foi desativado ou não existe.',
      });
      return;
    }

    const ownerLimits = getEffectivePlanLimits(project.user);
    const content = (project.content || {}) as any;
    const settings = content.settings || {};
    const rawSessions = Array.isArray(content.doc?.sessions) ? content.doc.sessions : [];

    const palette = {
      colorBackground: settings.colorBackground || project.client?.colorBackground || '#fffaf0',
      colorTitle: settings.colorTitle || project.client?.colorTitle || '#8a6d3b',
      colorText: settings.colorText || project.client?.colorText || '#1a1a1a',
      colorCard: settings.colorCard || project.client?.colorCard || '#ffffff',
      colorCardText: settings.colorCardText || project.client?.colorCardText || '#1a1a1a',
      colorCardAccent: settings.colorCardAccent || project.client?.colorCardAccent || '#8a6d3b',
      fontTitle: settings.fontTitle || project.client?.fontTitle || 'playfair',
      fontBody: settings.fontBody || project.client?.fontBody || 'inter',
    };

    const sessions = rawSessions.map((s: any, index: number) => ({
      index,
      session: s?.session || `SESSÃO ${String(index + 1).padStart(2, '0')}`,
      format: s?.format || 'POST',
      theme: s?.theme || '',
      creativeDirection: s?.creativeDirection || '',
      carouselSlides: Array.isArray(s?.carouselSlides) ? s.carouselSlides : [],
      reelsScript: s?.reelsScript || null,
      staticPostInfo: s?.staticPostInfo || null,
      visualElements: s?.visualElements || null,
      caption: s?.caption || '',
      storySuggestions: Array.isArray(s?.storySuggestions) ? s.storySuggestions : [],
      executionNotes: s?.executionNotes || '',
    }));

    res.json({
      production: {
        name: project.name,
        clientName: project.client?.name || null,
        clientNiche: project.client?.niche || null,
        palette,
        sessions,
        sessionFeedbacks: project.sessionFeedbacks.map((f) => ({
          sessionIndex: f.sessionIndex,
          status: f.status,
          comment: f.comment,
          productionStatus: f.productionStatus,
          rawAssetUrl: f.rawAssetUrl,
          updatedAt: f.updatedAt,
        })),
        isWhiteLabel: ownerLimits.hasWhiteLabel,
        updatedAt: project.updatedAt,
      },
    });
  } catch (error) {
    console.error('[ProductionController] Erro ao carregar visão de produção:', error);
    res.status(500).json({ error: 'Erro interno ao carregar visão de produção' });
  }
}

/**
 * POST /api/public/production/:token/session-status
 * Atualiza o status de produção (TODO | IN_PROGRESS | READY) e link opcional de pasta/brutos da sessão.
 */
export async function updatePublicProductionStatus(req: Request, res: Response): Promise<void> {
  try {
    const token = String(req.params.token || '').trim();
    const { sessionIndex, productionStatus, rawAssetUrl } = req.body || {};

    if (!token || token.length < 10) {
      res.status(404).json({ error: 'Link de produção inválido.' });
      return;
    }

    const idx = Number(sessionIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx > 50) {
      res.status(400).json({ error: 'Índice de sessão inválido.' });
      return;
    }

    const normalizedStatus = String(productionStatus || '').toUpperCase();
    if (!ALLOWED_PRODUCTION_STATUSES.has(normalizedStatus)) {
      res.status(400).json({ error: 'Status de produção inválido. Use TODO, IN_PROGRESS ou READY.' });
      return;
    }

    let validatedRawAssetUrl: string | null | undefined = undefined;
    if (rawAssetUrl !== undefined) {
      if (rawAssetUrl === null || String(rawAssetUrl).trim() === '') {
        validatedRawAssetUrl = null;
      } else {
        const trimmed = String(rawAssetUrl).trim().slice(0, 2000);
        if (!isValidHttpUrl(trimmed)) {
          res.status(400).json({
            error: 'URL de ativo inválida',
            message: 'O link da pasta ou arquivo bruto deve iniciar com http:// ou https://.',
          });
          return;
        }
        validatedRawAssetUrl = trimmed;
      }
    }

    const project = await prisma.project.findUnique({
      where: { productionToken: token },
      select: {
        id: true,
        productionEnabled: true,
        content: true,
      },
    });

    if (!project || !project.productionEnabled) {
      res.status(404).json({ error: 'Link de produção indisponível ou desativado.' });
      return;
    }

    const sessions = Array.isArray((project.content as any)?.doc?.sessions)
      ? (project.content as any).doc.sessions
      : [];

    if (sessions.length > 0 && idx >= sessions.length) {
      res.status(400).json({ error: 'Sessão não encontrada neste planejamento.' });
      return;
    }

    const feedback = await prisma.projectSessionFeedback.upsert({
      where: {
        projectId_sessionIndex: {
          projectId: project.id,
          sessionIndex: idx,
        },
      },
      create: {
        id: generateUlid(),
        projectId: project.id,
        sessionIndex: idx,
        productionStatus: normalizedStatus,
        rawAssetUrl: validatedRawAssetUrl ?? null,
      },
      update: {
        productionStatus: normalizedStatus,
        ...(validatedRawAssetUrl !== undefined ? { rawAssetUrl: validatedRawAssetUrl } : {}),
      },
    });

    const allFeedbacks = await prisma.projectSessionFeedback.findMany({
      where: { projectId: project.id },
      orderBy: { sessionIndex: 'asc' },
    });

    res.json({
      message: 'Status de produção atualizado com sucesso.',
      feedback: {
        sessionIndex: feedback.sessionIndex,
        status: feedback.status,
        productionStatus: feedback.productionStatus,
        rawAssetUrl: feedback.rawAssetUrl,
        updatedAt: feedback.updatedAt,
      },
      sessionFeedbacks: allFeedbacks.map((f) => ({
        sessionIndex: f.sessionIndex,
        status: f.status,
        comment: f.comment,
        productionStatus: f.productionStatus,
        rawAssetUrl: f.rawAssetUrl,
        updatedAt: f.updatedAt,
      })),
    });
  } catch (error) {
    console.error('[ProductionController] Erro ao atualizar status de produção:', error);
    res.status(500).json({ error: 'Erro interno ao atualizar status de produção' });
  }
}
