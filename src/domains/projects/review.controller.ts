import crypto from 'node:crypto';
import { Request, Response } from 'express';
import { prisma } from '../../shared/prisma.js';
import { AuthRequest } from '../auth/auth.middleware.js';
import { generateUlid } from '../../shared/ulid.js';
import { cleanPlainText } from '../../shared/validators.js';
import { getEffectivePlanLimits } from '../payments/planLimits.js';
import { notifyAgencyViaWhatsApp } from '../integrations/whatsapp.service.js';

function generateShareToken(): string {
  return crypto.randomBytes(18).toString('base64url');
}

export function computeOverallApprovalStatus(
  totalSessions: number,
  feedbacks: Array<{ sessionIndex: number; status: string }>
): 'PENDING_REVIEW' | 'APPROVED' | 'CHANGES_REQUESTED' {
  if (feedbacks.some((f) => f.status === 'REVISION')) {
    return 'CHANGES_REQUESTED';
  }
  if (totalSessions > 0) {
    const approvedSet = new Set(
      feedbacks
        .filter((f) => f.status === 'APPROVED' && f.sessionIndex >= 0 && f.sessionIndex < totalSessions)
        .map((f) => f.sessionIndex)
    );
    if (approvedSet.size >= totalSessions) {
      return 'APPROVED';
    }
  }
  return 'PENDING_REVIEW';
}

/**
 * POST /api/projects/:id/share
 * Ativa, desativa ou regenera o link interativo de aprovação de pauta.
 */
export async function toggleProjectShare(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    const projectId = String(req.params.id || '');
    const { enabled, regenerate } = req.body || {};

    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const [project, user] = await Promise.all([
      prisma.project.findFirst({
        where: { id: projectId, userId },
        include: { sessionFeedbacks: true },
      }),
      prisma.user.findUnique({
        where: { id: userId },
        include: { plan: true, role: true },
      }),
    ]);

    if (!project) {
      res.status(404).json({ error: 'Projeto não encontrado' });
      return;
    }

    const limits = getEffectivePlanLimits(user);
    if (!limits.canUseProFeatures) {
      res.status(403).json({
        error: 'Recurso exclusivo Pro',
        message: 'O Link Interativo de Aprovação de Pauta está disponível nos planos Estrategista e Boutique.',
      });
      return;
    }

    const nextEnabled = typeof enabled === 'boolean' ? enabled : true;
    const nextToken =
      regenerate || !project.shareToken ? generateShareToken() : project.shareToken;

    let nextApprovalStatus = project.approvalStatus;
    if (nextEnabled && nextApprovalStatus === 'DRAFT') {
      nextApprovalStatus = 'PENDING_REVIEW';
    }

    const updated = await prisma.project.update({
      where: { id: project.id },
      data: {
        shareToken: nextToken,
        shareEnabled: nextEnabled,
        approvalStatus: nextApprovalStatus,
      },
      include: {
        sessionFeedbacks: {
          orderBy: { sessionIndex: 'asc' },
        },
      },
    });

    res.json({
      message: nextEnabled
        ? 'Link de aprovação ativado com sucesso'
        : 'Link de aprovação desativado',
      shareToken: updated.shareToken,
      shareEnabled: updated.shareEnabled,
      approvalStatus: updated.approvalStatus,
      sessionFeedbacks: updated.sessionFeedbacks,
    });
  } catch (error) {
    console.error('[ReviewController] Erro ao configurar compartilhamento:', error);
    res.status(500).json({ error: 'Erro interno ao configurar link de aprovação' });
  }
}

/**
 * GET /api/projects/:id/approvals
 * Retorna status de aprovação e comentários do cliente para o dono do projeto.
 */
export async function getProjectApprovals(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    const projectId = String(req.params.id || '');

    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const project = await prisma.project.findFirst({
      where: { id: projectId, userId },
      select: {
        id: true,
        shareToken: true,
        shareEnabled: true,
        approvalStatus: true,
        approvalUpdatedAt: true,
        sessionFeedbacks: {
          orderBy: { sessionIndex: 'asc' },
        },
      },
    });

    if (!project) {
      res.status(404).json({ error: 'Projeto não encontrado' });
      return;
    }

    res.json(project);
  } catch (error) {
    console.error('[ReviewController] Erro ao buscar aprovações:', error);
    res.status(500).json({ error: 'Erro interno ao buscar status de aprovação' });
  }
}

/**
 * GET /api/public/review/:shareToken
 * Endpoint público (sem login) para o cliente final visualizar e aprovar a pauta.
 */
export async function getPublicReview(req: Request, res: Response): Promise<void> {
  try {
    const shareToken = String(req.params.shareToken || '').trim();
    if (!shareToken || shareToken.length < 10) {
      res.status(404).json({ error: 'Link de aprovação inválido ou expirado.' });
      return;
    }

    const project = await prisma.project.findUnique({
      where: { shareToken },
      include: {
        user: {
          include: { plan: true, role: true },
        },
        client: {
          select: { name: true, niche: true },
        },
        sessionFeedbacks: {
          orderBy: { sessionIndex: 'asc' },
        },
      },
    });

    if (!project || !project.shareEnabled) {
      res.status(404).json({
        error: 'Link indisponível',
        message: 'Este link de aprovação foi desativado ou não existe.',
      });
      return;
    }

    const ownerLimits = getEffectivePlanLimits(project.user);
    const content = (project.content || {}) as any;

    res.json({
      project: {
        name: project.name,
        shortDescription: project.shortDescription,
        clientName: project.client?.name || null,
        approvalStatus: project.approvalStatus,
        approvalUpdatedAt: project.approvalUpdatedAt,
        updatedAt: project.updatedAt,
        isWhiteLabel: ownerLimits.hasWhiteLabel,
        doc: content.doc || null,
        settings: content.settings || {},
        sessionFeedbacks: project.sessionFeedbacks.map((f) => ({
          sessionIndex: f.sessionIndex,
          status: f.status,
          comment: f.comment,
          reviewerName: f.reviewerName,
          updatedAt: f.updatedAt,
        })),
      },
    });
  } catch (error) {
    console.error('[ReviewController] Erro ao carregar revisão pública:', error);
    res.status(500).json({ error: 'Erro interno ao carregar documento de aprovação' });
  }
}

/**
 * POST /api/public/review/:shareToken/feedback
 * Endpoint público (com rate-limit) para o cliente aprovar ou solicitar ajuste em uma sessão.
 */
export async function submitPublicSessionFeedback(req: Request, res: Response): Promise<void> {
  try {
    const shareToken = String(req.params.shareToken || '').trim();
    const { sessionIndex, status, comment, reviewerName } = req.body || {};

    if (!shareToken || shareToken.length < 10) {
      res.status(404).json({ error: 'Link de aprovação inválido.' });
      return;
    }

    const idx = Number(sessionIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx > 50) {
      res.status(400).json({ error: 'Índice de sessão inválido.' });
      return;
    }

    const allowedStatuses = ['PENDING', 'APPROVED', 'REVISION'];
    if (!allowedStatuses.includes(status)) {
      res.status(400).json({ error: 'Status inválido. Use APPROVED, REVISION ou PENDING.' });
      return;
    }

    const project = await prisma.project.findUnique({
      where: { shareToken },
      include: {
        sessionFeedbacks: true,
        client: { select: { name: true } },
      },
    });

    if (!project || !project.shareEnabled) {
      res.status(404).json({ error: 'Link de aprovação indisponível ou desativado.' });
      return;
    }

    const sessions = Array.isArray((project.content as any)?.doc?.sessions)
      ? (project.content as any).doc.sessions
      : [];

    if (sessions.length > 0 && idx >= sessions.length) {
      res.status(400).json({ error: 'Sessão não encontrada neste planejamento.' });
      return;
    }

    const cleanComment = typeof comment === 'string' ? comment.trim().slice(0, 1500) : null;
    const cleanReviewer = cleanPlainText(reviewerName || '').slice(0, 100) || null;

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
        status,
        comment: cleanComment,
        reviewerName: cleanReviewer,
      },
      update: {
        status,
        comment: cleanComment,
        reviewerName: cleanReviewer,
      },
    });

    const allFeedbacks = await prisma.projectSessionFeedback.findMany({
      where: { projectId: project.id },
      orderBy: { sessionIndex: 'asc' },
    });

    const nextOverallStatus = computeOverallApprovalStatus(sessions.length, allFeedbacks);

    await prisma.project.update({
      where: { id: project.id },
      data: {
        approvalStatus: nextOverallStatus,
        approvalUpdatedAt: new Date(),
      },
    });

    const clientLabel = project.client?.name ? ` (${project.client.name})` : '';
    const reviewerLabel = cleanReviewer || 'Cliente';
    if (nextOverallStatus === 'APPROVED') {
      void notifyAgencyViaWhatsApp(
        project.userId,
        `RUNA: Pauta "${project.name}"${clientLabel} foi 100% APROVADA por ${reviewerLabel}. Todas as sessões estão liberadas para produção.`
      );
    } else if (status === 'REVISION') {
      const commentSnippet = cleanComment ? ` Comentário: "${cleanComment.slice(0, 240)}"` : '';
      void notifyAgencyViaWhatsApp(
        project.userId,
        `RUNA: Ajuste solicitado na Sessão ${String(idx + 1).padStart(2, '0')} do projeto "${project.name}"${clientLabel} por ${reviewerLabel}.${commentSnippet}`
      );
    }

    res.json({
      message:
        status === 'APPROVED'
          ? 'Pauta aprovada com sucesso.'
          : status === 'REVISION'
          ? 'Solicitação de ajuste registrada.'
          : 'Status atualizado.',
      feedback,
      approvalStatus: nextOverallStatus,
      sessionFeedbacks: allFeedbacks.map((f) => ({
        sessionIndex: f.sessionIndex,
        status: f.status,
        comment: f.comment,
        reviewerName: f.reviewerName,
        updatedAt: f.updatedAt,
      })),
    });
  } catch (error) {
    console.error('[ReviewController] Erro ao salvar feedback público:', error);
    res.status(500).json({ error: 'Erro interno ao registrar sua avaliação.' });
  }
}
