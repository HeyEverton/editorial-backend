import { Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { prisma } from '../lib/prisma.js';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { generateUlid } from '../lib/ulid.js';
import { cleanPlainText } from '../lib/validators.js';
import { getEffectivePlanLimits } from '../lib/planLimits.js';
import { getCandidateModels } from './ai.controller.js';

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
    whatsapp: cleanPlainText(body.whatsapp || '').slice(0, 40) || null,
    brandVoiceSamples: String(body.brandVoiceSamples || '').trim().slice(0, 20000) || null,
    brandVoiceForbidden: String(body.brandVoiceForbidden || '').trim().slice(0, 2000) || null,
    brandVoiceDna: String(body.brandVoiceDna || '').trim().slice(0, 4000) || null,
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

function withTimeout<T>(promise: Promise<T>, ms: number, modelName: string): Promise<T> {
  let timeoutId: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(`Timeout após ${ms / 1000}s no modelo ${modelName}`));
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

/**
 * POST /api/clients/:id/extract-voice
 * Analisa amostras reais de comunicação da marca e extrai o DNA de Voz estruturado via Gemini.
 */
export async function extractBrandVoiceDna(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    const id = String(req.params.id || '');
    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const existing = await prisma.clientBrandKit.findFirst({ where: { id, userId } });
    if (!existing) {
      res.status(404).json({ error: 'Cliente não encontrado no Cofre.' });
      return;
    }

    const samples =
      typeof req.body?.brandVoiceSamples === 'string' && req.body.brandVoiceSamples.trim()
        ? req.body.brandVoiceSamples.trim().slice(0, 20000)
        : (existing.brandVoiceSamples || '').trim();

    const forbidden =
      typeof req.body?.brandVoiceForbidden === 'string'
        ? req.body.brandVoiceForbidden.trim().slice(0, 2000)
        : (existing.brandVoiceForbidden || '').trim();

    const toneOfVoice =
      typeof req.body?.toneOfVoice === 'string' && req.body.toneOfVoice.trim()
        ? cleanPlainText(req.body.toneOfVoice).slice(0, 180)
        : existing.toneOfVoice;

    if (!samples || samples.length < 20) {
      res.status(400).json({
        error: 'Amostras insuficientes',
        message: 'Cole ao menos 2 ou 3 textos/legendas reais da marca (mínimo 20 caracteres) antes de extrair o DNA de Voz.',
      });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(500).json({ error: 'Chave API GEMINI_API_KEY não configurada no servidor.' });
      return;
    }

    const ai = new GoogleGenAI({ apiKey });
    const prompt = `Analise as amostras reais de texto abaixo e extraia um guia objetivo de "DNA de Voz da Marca" em português do Brasil para orientar redatores e IA a escreverem exatamente como esta marca, sem "cheiro de IA".

MARCA: ${existing.name}
NICHO: ${existing.niche || 'Não informado'}
TOM DECLARADO: ${toneOfVoice || 'Não informado'}
${forbidden ? `TERMOS PROIBIDOS INFORMADOS: ${forbidden}\n` : ''}
AMOSTRAS REAIS DE TEXTOS DA MARCA:
${samples.slice(0, 12000)}

ENTREGUE O DNA EM TEXTO LIMPO E ESTRUTURADO COM ESTES 5 BLOCOS (SEM EMOJIS E SEM MARKDOWN EXCESSIVO):
1. CADÊNCIA E ESTRUTURA: tamanho de frases, ritmo, uso de perguntas ou afirmações diretas.
2. VOCABULÁRIO E EXPRESSÕES CARACTERÍSTICAS: palavras-chave, jargões naturais e construções típicas do autor.
3. POSTURA E NÍVEL DE FORMALIDADE: como se dirige ao leitor (tu/você, próximo/executivo, provocativo/acolhedor).
4. PILARES DE AUTORIDADE E ARGUMENTAÇÃO: como sustenta provas, dados, bastidores ou opiniões.
5. REGRAS DE BLOQUEIO (ZERO CHEIRO DE IA): clichês e desvios de tom proibidos para esta marca.`;

    let extractedDna = '';
    let successfulModel = '';
    let lastError: any = null;

    for (const modelName of getCandidateModels()) {
      try {
        const response = await withTimeout(
          ai.models.generateContent({
            model: modelName,
            contents: prompt,
            config: {
              systemInstruction:
                'Você é um Linguista e Diretor Editorial Sênior especializado em engenharia de voz de marca. Escreva em português do Brasil claro, preciso, acionável e SEM EMOJIS.',
              temperature: 0.4,
            },
          }),
          35_000,
          modelName
        );

        if (response.text && response.text.trim()) {
          extractedDna = response.text.trim().slice(0, 4000);
          successfulModel = modelName;
          break;
        }
      } catch (err: any) {
        lastError = err;
        console.warn(`[ClientController] Falha ao extrair DNA de Voz com ${modelName}:`, err?.message || err);
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }

    if (!extractedDna) {
      res.status(500).json({
        error: 'Falha ao extrair DNA de Voz',
        message: lastError?.message || 'Não foi possível extrair o DNA de Voz agora. Tente novamente.',
      });
      return;
    }

    const updatedClient = await prisma.clientBrandKit.update({
      where: { id: existing.id },
      data: {
        brandVoiceSamples: samples,
        brandVoiceForbidden: forbidden || null,
        brandVoiceDna: extractedDna,
      },
      include: {
        _count: { select: { projects: true } },
      },
    });

    res.json({
      message: 'DNA de Voz da Marca extraído e salvo com sucesso.',
      brandVoiceDna: extractedDna,
      client: updatedClient,
      _meta: { modelUsed: successfulModel },
    });
  } catch (error) {
    console.error('[ClientController] Erro ao extrair DNA de Voz:', error);
    res.status(500).json({ error: 'Erro interno ao extrair DNA de Voz da Marca' });
  }
}

/**
 * GET /api/clients/:id/previous-themes
 * Retorna temas dos projetos recentes do cliente para evitar repetições no "Mês 2 Inteligente".
 */
export async function getClientPreviousThemes(req: AuthRequest, res: Response): Promise<void> {
  try {
    const userId = req.user?.id;
    const id = String(req.params.id || '');
    if (!userId) {
      res.status(401).json({ error: 'Usuário não autenticado' });
      return;
    }

    const client = await prisma.clientBrandKit.findFirst({
      where: { id, userId },
      select: { id: true, name: true },
    });

    if (!client) {
      res.status(404).json({ error: 'Cliente não encontrado no Cofre.' });
      return;
    }

    const recentProjects = await prisma.project.findMany({
      where: { userId, clientId: client.id },
      orderBy: { updatedAt: 'desc' },
      take: 6,
      select: {
        id: true,
        name: true,
        updatedAt: true,
        content: true,
      },
    });

    const uniqueThemes = new Set<string>();
    const projectSummaries = recentProjects.map((project) => {
      const content = (project.content || {}) as any;
      const sessions = Array.isArray(content.doc?.sessions)
        ? content.doc.sessions
        : Array.isArray(content.sessions)
        ? content.sessions
        : [];

      const themes: string[] = [];
      for (const s of sessions) {
        const theme = typeof s?.theme === 'string' ? s.theme.trim() : '';
        if (theme) {
          themes.push(theme);
          uniqueThemes.add(theme);
        }
      }

      return {
        id: project.id,
        name: project.name,
        updatedAt: project.updatedAt,
        themes,
      };
    });

    res.json({
      clientId: client.id,
      clientName: client.name,
      themes: Array.from(uniqueThemes).slice(0, 40),
      projects: projectSummaries,
    });
  } catch (error) {
    console.error('[ClientController] Erro ao buscar temas anteriores do cliente:', error);
    res.status(500).json({ error: 'Erro interno ao buscar histórico de temas do cliente' });
  }
}
