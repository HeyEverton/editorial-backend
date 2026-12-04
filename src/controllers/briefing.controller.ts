import crypto from 'node:crypto';
import { Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { prisma } from '../lib/prisma.js';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { generateUlid } from '../lib/ulid.js';
import { cleanPlainText } from '../lib/validators.js';
import { getEffectivePlanLimits } from '../lib/planLimits.js';
import { getCandidateModels } from './ai.controller.js';
import { notifyAgencyViaWhatsApp } from '../services/whatsapp.service.js';

const ALLOWED_BRIEFING_TYPES = new Set(['ONBOARDING', 'MONTHLY_CHECKIN']);
const MAX_AUDIO_BASE64_LENGTH = 4 * 1024 * 1024; // 4MB base64
const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/flac',
  'video/webm',
]);

function generateBriefingToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timeoutId: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(`Timeout após ${ms / 1000}s em ${label}`));
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

/**
 * GET /api/briefings
 * Lista os links de briefing (Onboarding e Check-in Mensal) do usuário autenticado.
 */
export async function listBriefings(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const clientIdQuery = typeof req.query.clientId === 'string' ? req.query.clientId.trim() : '';

    const briefings = await prisma.clientBriefing.findMany({
      where: {
        userId,
        ...(clientIdQuery ? { clientId: clientIdQuery } : {}),
      },
      orderBy: { createdAt: 'desc' },
      include: {
        client: {
          select: {
            id: true,
            name: true,
            niche: true,
            whatsapp: true,
          },
        },
      },
    });

    res.json({ briefings });
  } catch (error) {
    console.error('[BriefingController] Erro ao listar briefings:', error);
    res.status(500).json({ error: 'Erro interno ao listar briefings' });
  }
}

/**
 * POST /api/briefings
 * Cria um novo link público de Briefing de Onboarding ou Check-in Mensal.
 */
export async function createBriefingLink(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const { clientId, type = 'ONBOARDING', title } = req.body || {};
    const normalizedType = ALLOWED_BRIEFING_TYPES.has(String(type))
      ? String(type)
      : 'ONBOARDING';

    let validatedClient: { id: string; name: string } | null = null;
    if (clientId && typeof clientId === 'string' && clientId.trim()) {
      const found = await prisma.clientBrandKit.findFirst({
        where: { id: clientId.trim(), userId },
        select: { id: true, name: true },
      });
      if (!found) {
        res.status(404).json({ error: 'Cliente informado não encontrado no Cofre.' });
        return;
      }
      validatedClient = found;
    }

    const defaultTitle =
      normalizedType === 'MONTHLY_CHECKIN'
        ? validatedClient
          ? `Check-in Mensal — ${validatedClient.name}`
          : 'Check-in Mensal de Pauta'
        : validatedClient
        ? `Briefing de Onboarding — ${validatedClient.name}`
        : 'Briefing Estratégico de Onboarding';

    const cleanTitle = cleanPlainText(title || '').slice(0, 160) || defaultTitle;

    const briefing = await prisma.clientBriefing.create({
      data: {
        id: generateUlid(),
        userId,
        clientId: validatedClient?.id || null,
        token: generateBriefingToken(),
        type: normalizedType,
        status: 'PENDING',
        title: cleanTitle,
      },
      include: {
        client: {
          select: {
            id: true,
            name: true,
            niche: true,
            whatsapp: true,
          },
        },
      },
    });

    res.status(201).json({
      message: 'Link de briefing criado com sucesso.',
      briefing,
    });
  } catch (error) {
    console.error('[BriefingController] Erro ao criar link de briefing:', error);
    res.status(500).json({ error: 'Erro interno ao criar link de briefing' });
  }
}

/**
 * POST /api/briefings/:id/convert
 * Marca o briefing como CONVERTED e opcionalmente sincroniza respostas de onboarding no ClientBrandKit vinculado.
 */
export async function markBriefingConverted(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    const id = String(req.params.id || '');
    const syncClient = req.body?.syncClient !== false;

    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const existing = await prisma.clientBriefing.findFirst({
      where: { id, userId },
      include: { client: true },
    });

    if (!existing) {
      res.status(404).json({ error: 'Briefing não encontrado.' });
      return;
    }

    let syncedClient: any = null;
    if (syncClient && existing.clientId && existing.responses && typeof existing.responses === 'object') {
      const r = existing.responses as Record<string, unknown>;
      const updateData: Record<string, any> = {};

      const pickText = (keys: string[], maxLen: number): string | null => {
        for (const key of keys) {
          const val = r[key];
          if (typeof val === 'string' && val.trim()) {
            return val.trim().slice(0, maxLen);
          }
        }
        return null;
      };

      const niche = pickText(['niche', 'nicho'], 180);
      const targetAudience = pickText(['targetAudience', 'publicoAlvo', 'audience'], 2000);
      const pains = pickText(['pains', 'dores', 'objections', 'objecoes'], 2000);
      const desires = pickText(['desires', 'desejos', 'goals', 'objetivos'], 2000);
      const toneOfVoice = pickText(['toneOfVoice', 'tomDeVoz', 'tone'], 180);
      const differential = pickText(['differential', 'diferencial'], 2000);
      const whatsapp = pickText(['whatsapp', 'phone', 'telefone'], 40);
      const forbidden = pickText(['brandVoiceForbidden', 'palavrasProibidas', 'forbidden'], 2000);
      const voiceSamples = pickText(['brandVoiceSamples', 'amostrasVoz', 'samples'], 20000);

      if (niche) updateData.niche = niche;
      if (targetAudience) updateData.targetAudience = targetAudience;
      if (pains) updateData.pains = pains;
      if (desires) updateData.desires = desires;
      if (toneOfVoice) updateData.toneOfVoice = toneOfVoice;
      if (differential) updateData.differential = differential;
      if (whatsapp) updateData.whatsapp = whatsapp;
      if (forbidden) updateData.brandVoiceForbidden = forbidden;
      if (voiceSamples) updateData.brandVoiceSamples = voiceSamples;

      if (Object.keys(updateData).length > 0) {
        syncedClient = await prisma.clientBrandKit.update({
          where: { id: existing.clientId },
          data: updateData,
        });
      }
    }

    const briefing = await prisma.clientBriefing.update({
      where: { id: existing.id },
      data: { status: 'CONVERTED' },
      include: {
        client: {
          select: {
            id: true,
            name: true,
            niche: true,
            whatsapp: true,
          },
        },
      },
    });

    res.json({
      message: 'Briefing convertido com sucesso.',
      briefing,
      syncedClient,
    });
  } catch (error) {
    console.error('[BriefingController] Erro ao converter briefing:', error);
    res.status(500).json({ error: 'Erro interno ao converter briefing' });
  }
}

/**
 * DELETE /api/briefings/:id
 * Remove um briefing do usuário autenticado.
 */
export async function deleteBriefing(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    const id = String(req.params.id || '');
    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const existing = await prisma.clientBriefing.findFirst({ where: { id, userId } });
    if (!existing) {
      res.status(404).json({ error: 'Briefing não encontrado.' });
      return;
    }

    await prisma.clientBriefing.delete({ where: { id: existing.id } });
    res.json({ message: 'Briefing excluído com sucesso.' });
  } catch (error) {
    console.error('[BriefingController] Erro ao excluir briefing:', error);
    res.status(500).json({ error: 'Erro interno ao excluir briefing' });
  }
}

/**
 * GET /api/public/briefing/:token
 * Endpoint público (sem login) para o cliente preencher o briefing de onboarding ou check-in mensal.
 */
export async function getPublicBriefing(req: Request, res: Response): Promise<void> {
  try {
    const token = String(req.params.token || '').trim();
    if (!token || token.length < 10) {
      res.status(404).json({ error: 'Link de briefing inválido ou expirado.' });
      return;
    }

    const briefing = await prisma.clientBriefing.findUnique({
      where: { token },
      include: {
        user: {
          include: { plan: true, role: true },
        },
        client: {
          select: {
            name: true,
            niche: true,
            companyName: true,
            agencySignature: true,
            colorBackground: true,
            colorTitle: true,
            colorText: true,
            colorCard: true,
            colorCardAccent: true,
          },
        },
      },
    });

    if (!briefing) {
      res.status(404).json({ error: 'Link de briefing não encontrado.' });
      return;
    }

    const ownerLimits = getEffectivePlanLimits(briefing.user);
    const isWhiteLabel = ownerLimits.hasWhiteLabel;
    const agencyBrandLabel = isWhiteLabel
      ? (briefing.client?.agencySignature || briefing.client?.companyName || briefing.user.name || 'RUNA')
      : 'RUNA';

    res.json({
      briefing: {
        id: briefing.id,
        token: briefing.token,
        type: briefing.type,
        status: briefing.status,
        title: briefing.title,
        responses: briefing.responses || null,
        audioTranscript: briefing.audioTranscript || null,
        submittedByName: briefing.submittedByName || null,
        submittedAt: briefing.submittedAt,
        createdAt: briefing.createdAt,
        clientName: briefing.client?.name || null,
        clientNiche: briefing.client?.niche || null,
        agencyBrandLabel,
        isWhiteLabel,
        palette: briefing.client
          ? {
              background: briefing.client.colorBackground,
              title: briefing.client.colorTitle,
              text: briefing.client.colorText,
              card: briefing.client.colorCard,
              cardAccent: briefing.client.colorCardAccent,
            }
          : null,
      },
    });
  } catch (error) {
    console.error('[BriefingController] Erro ao carregar briefing público:', error);
    res.status(500).json({ error: 'Erro interno ao carregar portal de briefing' });
  }
}

/**
 * POST /api/public/briefing/:token/transcribe
 * Endpoint público para transcrever áudio gravado pelo cliente usando Gemini multimodal.
 */
export async function transcribePublicBriefingAudio(req: Request, res: Response): Promise<void> {
  try {
    const token = String(req.params.token || '').trim();
    const { audioBase64, mimeType } = req.body || {};

    if (!token || token.length < 10) {
      res.status(404).json({ error: 'Link de briefing inválido.' });
      return;
    }

    const briefing = await prisma.clientBriefing.findUnique({
      where: { token },
      select: { id: true },
    });

    if (!briefing) {
      res.status(404).json({ error: 'Briefing não encontrado.' });
      return;
    }

    if (!audioBase64 || typeof audioBase64 !== 'string' || !audioBase64.trim()) {
      res.status(400).json({ error: 'O campo audioBase64 é obrigatório.' });
      return;
    }

    let rawBase64 = audioBase64.trim();
    let detectedMime = typeof mimeType === 'string' ? mimeType.trim() : '';

    const dataUriMatch = rawBase64.match(/^data:([^;]+);base64,(.+)$/i);
    if (dataUriMatch) {
      if (!detectedMime) detectedMime = dataUriMatch[1];
      rawBase64 = dataUriMatch[2];
    }

    if (rawBase64.length > MAX_AUDIO_BASE64_LENGTH) {
      res.status(400).json({
        error: 'Áudio muito grande',
        message: 'O áudio enviado excede o limite de 4MB em base64. Grave um áudio mais curto.',
      });
      return;
    }

    const baseMime = (detectedMime || 'audio/webm').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_AUDIO_MIME_TYPES.has(baseMime)) {
      res.status(400).json({
        error: 'Formato de áudio não suportado',
        message: `Formato "${baseMime}" não permitido. Use webm, mp4, mpeg, ogg, wav ou m4a.`,
      });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(500).json({ error: 'Serviço de transcrição indisponível no momento.' });
      return;
    }

    const ai = new GoogleGenAI({ apiKey });
    let transcript = '';
    let successfulModel = '';
    let lastError: any = null;

    for (const modelName of getCandidateModels()) {
      try {
        const response = await withTimeout(
          ai.models.generateContent({
            model: modelName,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    inlineData: {
                      mimeType: baseMime === 'video/webm' ? 'audio/webm' : baseMime,
                      data: rawBase64,
                    },
                  },
                  {
                    text: 'Transcreva este áudio em português do Brasil com fidelidade, clareza e pontuação natural. Remova apenas hesitações excessivas de fala, preservando todas as ideias, ofertas, nomes, números e objeções mencionadas pelo cliente. Retorne apenas a transcrição limpa, sem comentários adicionais e sem emojis.',
                  },
                ],
              },
            ],
            config: {
              temperature: 0.2,
            },
          }),
          45_000,
          `transcrição (${modelName})`
        );

        if (response.text && response.text.trim()) {
          transcript = response.text.trim();
          successfulModel = modelName;
          break;
        }
      } catch (err: any) {
        lastError = err;
        console.warn(`[BriefingController] Falha na transcrição com ${modelName}:`, err?.message || err);
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }

    if (!transcript) {
      res.status(500).json({
        error: 'Falha na transcrição',
        message: lastError?.message || 'Não foi possível transcrever o áudio agora. Tente novamente.',
      });
      return;
    }

    res.json({
      transcript,
      _meta: { modelUsed: successfulModel },
    });
  } catch (error: any) {
    console.error('[BriefingController] Erro ao transcrever áudio:', error);
    res.status(500).json({ error: 'Erro interno ao transcrever áudio' });
  }
}

/**
 * POST /api/public/briefing/:token/submit
 * Endpoint público para o cliente enviar as respostas e/ou transcrição do briefing.
 */
export async function submitPublicBriefing(req: Request, res: Response): Promise<void> {
  try {
    const token = String(req.params.token || '').trim();
    const { responses, audioTranscript, submittedByName } = req.body || {};

    if (!token || token.length < 10) {
      res.status(404).json({ error: 'Link de briefing inválido.' });
      return;
    }

    const existing = await prisma.clientBriefing.findUnique({
      where: { token },
      include: {
        client: { select: { name: true } },
      },
    });

    if (!existing) {
      res.status(404).json({ error: 'Briefing não encontrado.' });
      return;
    }

    const hasResponses = responses && typeof responses === 'object' && !Array.isArray(responses);
    const cleanTranscript =
      typeof audioTranscript === 'string' && audioTranscript.trim()
        ? audioTranscript.trim().slice(0, 30000)
        : null;

    if (!hasResponses && !cleanTranscript) {
      res.status(400).json({ error: 'Envie as respostas do formulário ou uma transcrição de áudio.' });
      return;
    }

    let safeResponses: Record<string, any> | null = null;
    if (hasResponses) {
      const serialized = JSON.stringify(responses);
      if (serialized.length > 50_000) {
        res.status(400).json({ error: 'Conteúdo das respostas excede o limite permitido.' });
        return;
      }
      safeResponses = responses;
    }

    const cleanName = cleanPlainText(submittedByName || '').slice(0, 120) || null;

    const updated = await prisma.clientBriefing.update({
      where: { id: existing.id },
      data: {
        ...(safeResponses !== null ? { responses: safeResponses } : {}),
        ...(cleanTranscript !== null ? { audioTranscript: cleanTranscript } : {}),
        submittedByName: cleanName,
        status: 'SUBMITTED',
        submittedAt: new Date(),
      },
    });

    const senderLabel = cleanName || existing.client?.name || 'Cliente';
    const typeLabel = existing.type === 'MONTHLY_CHECKIN' ? 'Check-in Mensal' : 'Briefing de Onboarding';
    void notifyAgencyViaWhatsApp(
      existing.userId,
      `RUNA: ${typeLabel} "${existing.title}" foi respondido por ${senderLabel}. Acesse o painel para transformar o briefing em planejamento editorial.`
    );

    res.json({
      message: 'Briefing enviado com sucesso.',
      briefing: {
        id: updated.id,
        status: updated.status,
        submittedByName: updated.submittedByName,
        submittedAt: updated.submittedAt,
      },
    });
  } catch (error) {
    console.error('[BriefingController] Erro ao enviar briefing público:', error);
    res.status(500).json({ error: 'Erro interno ao registrar briefing.' });
  }
}
