import crypto from 'node:crypto';
import { Request, Response } from 'express';
import { prisma } from '../../shared/prisma.js';
import { AuthRequest } from '../auth/auth.middleware.js';
import { generateUlid } from '../../shared/ulid.js';
import { cleanPlainText } from '../../shared/validators.js';
import { getEffectivePlanLimits } from '../payments/planLimits.js';
import { notifyAgencyViaWhatsApp } from '../integrations/whatsapp.service.js';

export interface ProposalPackageInput {
  name: string;
  price: string;
  period: string;
  description: string;
  features: string[];
  recommended?: boolean;
}

function generateProposalToken(): string {
  return crypto.randomBytes(18).toString('base64url');
}

function sanitizeImageUrl(url?: unknown): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (
    /^https?:\/\//i.test(trimmed) ||
    /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(trimmed)
  ) {
    return trimmed;
  }
  return null;
}

function normalizePackages(raw: unknown): ProposalPackageInput[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 6)
    .map((pkg: any) => {
      const name = cleanPlainText(pkg?.name || '').slice(0, 100);
      const price = cleanPlainText(String(pkg?.price ?? '')).slice(0, 40);
      const period = cleanPlainText(pkg?.period || 'mês').slice(0, 40) || 'mês';
      const description = String(pkg?.description || '').trim().slice(0, 400);
      const features = Array.isArray(pkg?.features)
        ? pkg.features
            .map((f: any) => cleanPlainText(String(f || '')).slice(0, 160))
            .filter(Boolean)
            .slice(0, 15)
        : [];
      return {
        name,
        price,
        period,
        description,
        features,
        recommended: Boolean(pkg?.recommended),
      };
    })
    .filter((pkg) => Boolean(pkg.name));
}

/**
 * POST /api/projects/:id/proposal
 * Configura, ativa/desativa e define pacotes da Proposta Comercial Interativa.
 */
export async function configureProjectProposal(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    const projectId = String(req.params.id || '');
    const { enabled, packages, regenerate } = req.body || {};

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
      regenerate || !project.proposalToken ? generateProposalToken() : project.proposalToken;

    let nextPackages: any = project.proposalPackages;
    if (packages !== undefined) {
      nextPackages = normalizePackages(packages);
    }

    let nextStatus = project.proposalStatus || 'DRAFT';
    if (nextEnabled && (nextStatus === 'DRAFT' || regenerate)) {
      nextStatus = 'SENT';
    }

    const updated = await prisma.project.update({
      where: { id: project.id },
      data: {
        proposalToken: nextToken,
        proposalEnabled: nextEnabled,
        proposalStatus: nextStatus,
        ...(packages !== undefined ? { proposalPackages: nextPackages } : {}),
        ...(regenerate
          ? {
              proposalAcceptedPackage: null,
              proposalAcceptedBy: null,
              proposalAcceptedAt: null,
            }
          : {}),
      },
      select: {
        id: true,
        proposalToken: true,
        proposalEnabled: true,
        proposalStatus: true,
        proposalPackages: true,
        proposalAcceptedPackage: true,
        proposalAcceptedBy: true,
        proposalAcceptedAt: true,
        proposalViewsCount: true,
        proposalTotalSeconds: true,
        proposalLastViewedAt: true,
      },
    });

    res.json({
      message: nextEnabled
        ? 'Proposta interativa configurada e ativada com sucesso.'
        : 'Link da proposta comercial desativado.',
      ...updated,
    });
  } catch (error) {
    console.error('[ProposalController] Erro ao configurar proposta:', error);
    res.status(500).json({ error: 'Erro interno ao configurar proposta comercial' });
  }
}

/**
 * POST /api/projects/:id/proposal/convert-client
 * Converte um projeto/proposta em um ClientBrandKit no Cofre de Clientes e vincula project.clientId,
 * respeitando os limites de clientes do plano do usuário.
 */
export async function convertProposalToClient(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    const projectId = String(req.params.id || '');

    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const [project, user, existingCount] = await Promise.all([
      prisma.project.findFirst({
        where: { id: projectId, userId },
        include: { client: true },
      }),
      prisma.user.findUnique({
        where: { id: userId },
        include: { plan: true, role: true },
      }),
      prisma.clientBrandKit.count({ where: { userId } }),
    ]);

    if (!project) {
      res.status(404).json({ error: 'Projeto não encontrado.' });
      return;
    }

    if (project.clientId && project.client) {
      res.json({
        message: 'Este projeto já está vinculado a um cliente no Cofre.',
        alreadyLinked: true,
        client: project.client,
        projectId: project.id,
      });
      return;
    }

    const limits = getEffectivePlanLimits(user);
    if (limits.maxClients !== -1 && existingCount >= limits.maxClients) {
      res.status(403).json({
        error: 'Limite de clientes atingido',
        message: `Seu plano ${limits.planName} permite até ${limits.maxClients} cliente(s) salvo(s) no Cofre. Exclua um cliente ou faça upgrade para converter esta proposta.`,
      });
      return;
    }

    const content = (project.content || {}) as any;
    const doc = content.doc || {};
    const settings = content.settings || {};

    const clientName = cleanPlainText(
      req.body?.name || project.proposalAcceptedBy || doc.title || project.name
    ).slice(0, 120) || 'Novo Cliente';

    const niche = cleanPlainText(req.body?.niche || doc.subtitle || '').slice(0, 180);
    const whatsapp = cleanPlainText(req.body?.whatsapp || '').slice(0, 40) || null;
    const opacityNum = Number(settings.watermarkOpacity);
    const watermarkOpacity = Number.isFinite(opacityNum)
      ? Math.min(0.5, Math.max(0.04, opacityNum))
      : 0.12;

    const notesParts = [
      project.proposalAcceptedPackage ? `Pacote aceito: ${project.proposalAcceptedPackage}` : '',
      project.proposalAcceptedBy ? `Aprovado por: ${project.proposalAcceptedBy}` : '',
      doc.observation ? `Diagnóstico inicial: ${String(doc.observation).slice(0, 800)}` : '',
    ].filter(Boolean);

    const createdClient = await prisma.clientBrandKit.create({
      data: {
        id: generateUlid(),
        userId,
        name: clientName,
        niche,
        targetAudience: String(doc.architecture?.feeling || '').trim().slice(0, 2000),
        pains: String(doc.architecture?.pain || '').trim().slice(0, 2000),
        desires: String(doc.positionPhrase || '').trim().slice(0, 2000),
        toneOfVoice: '',
        differential: String(doc.architecture?.authority || '').trim().slice(0, 2000),
        preset: cleanPlainText(settings.preset || 'classic_gold').slice(0, 50) || 'classic_gold',
        colorBackground: cleanPlainText(settings.colorBackground || '#fffaf0').slice(0, 40) || '#fffaf0',
        colorTitle: cleanPlainText(settings.colorTitle || '#8a6d3b').slice(0, 40) || '#8a6d3b',
        colorText: cleanPlainText(settings.colorText || '#1a1a1a').slice(0, 40) || '#1a1a1a',
        colorCard: cleanPlainText(settings.colorCard || '#ffffff').slice(0, 40) || '#ffffff',
        colorCardText: cleanPlainText(settings.colorCardText || '#1a1a1a').slice(0, 40) || '#1a1a1a',
        colorCardAccent: cleanPlainText(settings.colorCardAccent || '#8a6d3b').slice(0, 40) || '#8a6d3b',
        fontStyle: ['classic', 'modern', 'minimal'].includes(settings.fontStyle) ? settings.fontStyle : 'classic',
        fontTitle: cleanPlainText(settings.fontTitle || 'playfair').slice(0, 40) || 'playfair',
        fontBody: cleanPlainText(settings.fontBody || 'inter').slice(0, 40) || 'inter',
        backgroundPattern: cleanPlainText(settings.backgroundPattern || 'pontinhos').slice(0, 40) || 'pontinhos',
        watermarkImage: sanitizeImageUrl(settings.watermarkImage),
        watermarkOpacity,
        watermarkGrayscale: settings.watermarkGrayscale !== false,
        socialMediaSignature: cleanPlainText(settings.socialMediaSignature || '').slice(0, 120) || null,
        designerSignature: cleanPlainText(settings.designerSignature || '').slice(0, 120) || null,
        agencySignature: cleanPlainText(settings.agencySignature || '').slice(0, 120) || null,
        companyName: cleanPlainText(settings.companyName || '').slice(0, 120) || null,
        whatsapp,
        notes: notesParts.join('\n').slice(0, 2000) || null,
      },
      include: {
        _count: { select: { projects: true } },
      },
    });

    await prisma.project.update({
      where: { id: project.id },
      data: { clientId: createdClient.id },
    });

    res.status(201).json({
      message: 'Prospecto convertido em cliente no Cofre com sucesso.',
      alreadyLinked: false,
      client: createdClient,
      projectId: project.id,
    });
  } catch (error) {
    console.error('[ProposalController] Erro ao converter proposta em cliente:', error);
    res.status(500).json({ error: 'Erro interno ao converter proposta em cliente' });
  }
}

/**
 * GET /api/public/proposal/:token
 * Endpoint público (sem login) da Proposta Comercial Interativa. Registra Read Receipt.
 */
export async function getPublicProposal(req: Request, res: Response): Promise<void> {
  try {
    const token = String(req.params.token || '').trim();
    if (!token || token.length < 10) {
      res.status(404).json({ error: 'Link de proposta inválido ou expirado.' });
      return;
    }

    const project = await prisma.project.findUnique({
      where: { proposalToken: token },
      include: {
        user: {
          include: { plan: true, role: true },
        },
        client: {
          select: { name: true, niche: true },
        },
      },
    });

    if (!project || !project.proposalEnabled) {
      res.status(404).json({
        error: 'Proposta indisponível',
        message: 'Este link de proposta foi desativado ou não existe.',
      });
      return;
    }

    const now = new Date();
    const updatedMetrics = await prisma.project.update({
      where: { id: project.id },
      data: {
        proposalViewsCount: { increment: 1 },
        proposalLastViewedAt: now,
      },
      select: {
        proposalViewsCount: true,
        proposalTotalSeconds: true,
        proposalLastViewedAt: true,
      },
    });

    const ownerLimits = getEffectivePlanLimits(project.user);
    const content = (project.content || {}) as any;

    res.json({
      proposal: {
        name: project.name,
        shortDescription: project.shortDescription,
        clientName: project.client?.name || null,
        doc: content.doc || null,
        settings: content.settings || {},
        packages: Array.isArray(project.proposalPackages) ? project.proposalPackages : [],
        proposalStatus: project.proposalStatus,
        acceptedPackage: project.proposalAcceptedPackage,
        proposalAcceptedPackage: project.proposalAcceptedPackage,
        proposalAcceptedBy: project.proposalAcceptedBy,
        proposalAcceptedAt: project.proposalAcceptedAt,
        proposalViewsCount: updatedMetrics.proposalViewsCount,
        proposalTotalSeconds: updatedMetrics.proposalTotalSeconds,
        proposalLastViewedAt: updatedMetrics.proposalLastViewedAt,
        isWhiteLabel: ownerLimits.hasWhiteLabel,
        updatedAt: project.updatedAt,
      },
    });
  } catch (error) {
    console.error('[ProposalController] Erro ao carregar proposta pública:', error);
    res.status(500).json({ error: 'Erro interno ao carregar proposta comercial' });
  }
}

/**
 * POST /api/public/proposal/:token/ping
 * Atualiza o tempo acumulado de leitura da proposta (Read Receipt).
 */
export async function pingPublicProposalView(req: Request, res: Response): Promise<void> {
  try {
    const token = String(req.params.token || '').trim();
    if (!token || token.length < 10) {
      res.status(404).json({ error: 'Link de proposta inválido.' });
      return;
    }

    const rawSeconds = Number(req.body?.seconds);
    if (!Number.isFinite(rawSeconds) || rawSeconds <= 0) {
      res.status(400).json({ error: 'Informe um valor positivo de segundos.' });
      return;
    }
    const clampedSeconds = Math.min(120, Math.max(1, Math.round(rawSeconds)));

    const project = await prisma.project.findUnique({
      where: { proposalToken: token },
      select: { id: true, proposalEnabled: true },
    });

    if (!project || !project.proposalEnabled) {
      res.status(404).json({ error: 'Proposta indisponível.' });
      return;
    }

    const updated = await prisma.project.update({
      where: { id: project.id },
      data: {
        proposalTotalSeconds: { increment: clampedSeconds },
        proposalLastViewedAt: new Date(),
      },
      select: {
        proposalTotalSeconds: true,
        proposalLastViewedAt: true,
      },
    });

    res.json({
      ok: true,
      proposalTotalSeconds: updated.proposalTotalSeconds,
      proposalLastViewedAt: updated.proposalLastViewedAt,
    });
  } catch (error) {
    console.error('[ProposalController] Erro no ping de visualização:', error);
    res.status(500).json({ error: 'Erro interno ao registrar tempo de leitura' });
  }
}

/**
 * POST /api/public/proposal/:token/accept
 * Registra aceite da proposta comercial em 1 clique e notifica a agência via WhatsApp.
 */
export async function acceptPublicProposal(req: Request, res: Response): Promise<void> {
  try {
    const token = String(req.params.token || '').trim();
    const { packageName, clientName, clientWhatsapp } = req.body || {};

    if (!token || token.length < 10) {
      res.status(404).json({ error: 'Link de proposta inválido.' });
      return;
    }

    const cleanPackage = cleanPlainText(packageName || '').slice(0, 120);
    const cleanClientName = cleanPlainText(clientName || '').slice(0, 120);
    const cleanWhatsapp = cleanPlainText(clientWhatsapp || '').slice(0, 40);

    if (!cleanPackage) {
      res.status(400).json({ error: 'Selecione um pacote para aceitar a proposta.' });
      return;
    }

    if (!cleanClientName) {
      res.status(400).json({ error: 'Informe seu nome completo para confirmar o aceite.' });
      return;
    }

    const project = await prisma.project.findUnique({
      where: { proposalToken: token },
      select: {
        id: true,
        userId: true,
        name: true,
        proposalEnabled: true,
        proposalStatus: true,
        proposalPackages: true,
      },
    });

    if (!project || !project.proposalEnabled) {
      res.status(404).json({ error: 'Proposta indisponível ou desativada.' });
      return;
    }

    if (project.proposalStatus === 'ACCEPTED') {
      res.status(409).json({ error: 'Esta proposta já foi aceita anteriormente.' });
      return;
    }

    const configuredPackages = Array.isArray(project.proposalPackages)
      ? (project.proposalPackages as Array<{ name?: string }>)
          .map((p) => String(p?.name || '').trim())
          .filter(Boolean)
      : [];
    if (configuredPackages.length > 0 && !configuredPackages.includes(cleanPackage)) {
      res.status(400).json({ error: 'Pacote selecionado não corresponde aos pacotes disponíveis nesta proposta.' });
      return;
    }

    const acceptedAt = new Date();
    await prisma.project.update({
      where: { id: project.id },
      data: {
        proposalStatus: 'ACCEPTED',
        proposalAcceptedPackage: cleanPackage,
        proposalAcceptedBy: cleanClientName,
        proposalAcceptedAt: acceptedAt,
      },
    });

    const whatsappDetail = cleanWhatsapp ? ` WhatsApp informado: ${cleanWhatsapp}.` : '';
    void notifyAgencyViaWhatsApp(
      project.userId,
      `RUNA: Proposta "${project.name}" ACEITA por ${cleanClientName} no pacote "${cleanPackage}".${whatsappDetail} Acesse o RUNA para converter em cliente no Cofre em 1 clique.`
    );

    res.json({
      message: 'Proposta aceita com sucesso.',
      proposalStatus: 'ACCEPTED',
      proposalAcceptedPackage: cleanPackage,
      proposalAcceptedBy: cleanClientName,
      proposalAcceptedAt: acceptedAt,
    });
  } catch (error) {
    console.error('[ProposalController] Erro ao aceitar proposta:', error);
    res.status(500).json({ error: 'Erro interno ao registrar aceite da proposta' });
  }
}
