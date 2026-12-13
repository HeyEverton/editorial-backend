import { Request, Response } from 'express';
import { Type } from '@google/genai';
import { prisma } from '../lib/prisma.js';
import { getEffectivePlanLimits } from '../lib/planLimits.js';
import {
    CANDIDATE_MODELS,
    generateWithAI,
    isRateLimitError,
    streamWithAI,
} from '../services/ai/ai.service.js';
import { AITaskProfile } from '../services/ai/types.js';

export { CANDIDATE_MODELS };

const SYSTEM_INSTRUCTION_GENERATIVE = `Você é o Diretor Criativo de uma Agência de Social Media de Elite.
Sua missão é transformar um briefing básico em um Planejamento Editorial Irrefutável e Estratégico.
Crie ganchos magnéticos, legendas que vendem e direções de arte que elevam o posicionamento do cliente.
Use português do Brasil, tom sofisticado, direto e extremamente claro.
Para Reels: Foque em vídeos dinâmicos com transições e sugestões de áudio que prendam a atenção nos primeiros 3 segundos.`;

const SYSTEM_INSTRUCTION_STRUCTURAL = `Você é um Arquiteto Editorial focado em Organização e Clareza.
Sua missão é pegar o texto bruto do usuário e organizar nas seções do layout profissional, sem alterar o sentido, apenas melhorando a fluidez e a hierarquia visual.
NÃO invente novos temas. Seja fiel ao conteúdo fornecido, mas organize-o com perfeição.`;

const SYSTEM_INSTRUCTION_DIAGNOSTIC = `Você é um Estrategista Sênior de Posicionamento Digital preparando um Mini-Dossiê de Diagnóstico Pré-Venda para uma reunião comercial de alto ticket (R$ 2.500 a R$ 5.000/mês).
Sua missão é impressionar o cliente potencial na apresentação, provando visão estratégica imediata:
- No campo 'title', crie um título executivo de Diagnóstico Editorial para o prospecto.
- No campo 'subtitle', sintetize a oportunidade central de reposicionamento em 1 frase forte.
- No campo 'positionPhrase', entregue a Tese Central de Posicionamento recomendada.
- Em 'architecture':
  - 'feeling': Diagnóstico da percepção atual vs. percepção desejada.
  - 'pain': Os 3 principais gargalos invisíveis que fazem o perfil perder autoridade e vendas hoje.
  - 'authority': O plano de diferenciação de 90 dias para dominar o nicho.
- Em 'sessions': gere EXATAMENTE 3 pautas demonstrativas de altíssimo impacto (1 REELS de autoridade/quebra de padrão, 1 CARROSSEL de profundidade estratégica e 1 POST de conversão/prova de valor), mostrando exatamente como a marca vai soar e parecer após contratar a agência.
- Em 'observation': escreva um Veredito Comercial direto e seguro, ideal para fechar a apresentação na reunião.
Use português do Brasil, tom executivo, claro, sem clichês de marketing barato e SEM EMOJIS.`;

const COMMON_RULES = `
REGRAS DE OURO:
1. CRONOGRAMA: Gere conteúdo para o número de sessões solicitado ou sugerido (mínimo 1, padrão 7 se não especificado).
2. LINGUAGEM: Use termos como "Gancho de Atenção", "Legenda Persuasiva" e "Direção de Arte".
3. FORMATOS: Use EXCLUSIVAMENTE estes formatos: 'REELS', 'CARROSSEL', 'POST', 'FOTO', 'MEME'.
4. ESTRUTURA: Siga o esquema JSON rigorosamente. Use 'sessions'.
5. NOMENCLATURA: Identifique cada sessão como "SESSÃO 01", "SESSÃO 02", etc., no campo 'session'.
6. STORIES: Toda sessão deve ter um plano de 3 a 5 sequências de stories focadas em engajamento ou venda.
7. REELS: Inclua sempre o campo 'transition' (ex: corte seco, zoom lento) e 'audioSuggestion' (ex: áudio em alta, trilha elegante).
8. SEM EMOJIS E ORTOGRAFIA IMPECÁVEL: Não inclua emojis nem ícones pictóricos em nenhum título, texto, gancho, legenda ou instrução. Use acentuação e ortografia perfeitas do português do Brasil.
9. EFICIÊNCIA POR FORMATO: Preencha APENAS o bloco correspondente ao formato da sessão (use 'reelsScript' só em REELS, 'carouselSlides' só em CARROSSEL, 'staticPostInfo' só em POST/FOTO/MEME) e omita os outros blocos opcionais. Seja denso em valor e objetivo, sem prolixidade.`;

export function getCandidateModels(): string[] {
    const envModel = process.env.GEMINI_MODEL?.trim();
    if (envModel) {
        return Array.from(new Set([envModel, ...CANDIDATE_MODELS]));
    }
    return [...CANDIDATE_MODELS];
}

export const MAX_RAW_TEXT_LENGTH = 15000;

interface CachedClientVoice {
    expiresAt: number;
    data: {
        name: string;
        toneOfVoice: string | null;
        brandVoiceDna: string | null;
        brandVoiceForbidden: string | null;
        brandVoiceSamples: string | null;
    } | null;
}

const CLIENT_VOICE_CACHE_TTL_MS = 120_000;
const clientVoiceCache = new Map<string, CachedClientVoice>();

async function getCachedClientVoice(userId: string, clientId: string) {
    const cacheKey = `${userId}:${clientId}`;
    const now = Date.now();
    const cached = clientVoiceCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
        return cached.data;
    }

    const client = await prisma.clientBrandKit.findFirst({
        where: { id: clientId, userId },
        select: {
            name: true,
            toneOfVoice: true,
            brandVoiceDna: true,
            brandVoiceForbidden: true,
            brandVoiceSamples: true,
        },
    });

    if (clientVoiceCache.size > 150) {
        clientVoiceCache.clear();
    }
    clientVoiceCache.set(cacheKey, {
        expiresAt: now + CLIENT_VOICE_CACHE_TTL_MS,
        data: client,
    });

    return client;
}

export function invalidateClientVoiceCache(userId?: string, clientId?: string): void {
    if (userId && clientId) {
        clientVoiceCache.delete(`${userId}:${clientId}`);
        return;
    }
    clientVoiceCache.clear();
}

async function buildStrategicPromptAddons(params: {
    userId?: string;
    clientId?: unknown;
    avoidThemes?: unknown;
    seasonalDates?: unknown;
    compact?: boolean;
}): Promise<string> {
    const sections: string[] = [];
    const compact = Boolean(params.compact);

    if (params.userId && typeof params.clientId === 'string' && params.clientId.trim()) {
        const client = await getCachedClientVoice(params.userId, params.clientId.trim());

        if (client) {
            const voiceParts: string[] = [];
            if (client.brandVoiceDna && client.brandVoiceDna.trim()) {
                voiceParts.push(client.brandVoiceDna.trim().slice(0, compact ? 900 : 2800));
            } else if (client.toneOfVoice && client.toneOfVoice.trim()) {
                voiceParts.push(`Tom de voz da marca: ${client.toneOfVoice.trim().slice(0, 180)}`);
            }

            if (!compact && client.brandVoiceSamples && client.brandVoiceSamples.trim()) {
                voiceParts.push(
                    `Amostras reais de escrita da marca (emule o ritmo e vocabulário natural sem copiar literalmente):\n${client.brandVoiceSamples.trim().slice(0, 1600)}`
                );
            }

            if (voiceParts.length > 0) {
                sections.push(
                    `DNA DE VOZ REAL DA MARCA (${client.name}):\n${voiceParts.join('\n\n')}`
                );
            }

            if (client.brandVoiceForbidden && client.brandVoiceForbidden.trim()) {
                sections.push(
                    `TERMOS PROIBIDOS (NUNCA USE ESTAS PALAVRAS OU EXPRESSÕES):\n${client.brandVoiceForbidden.trim().slice(0, compact ? 500 : 1200)}`
                );
            }
        }
    }

    if (!compact && Array.isArray(params.avoidThemes)) {
        const cleanAvoid = params.avoidThemes
            .map((item) => (typeof item === 'string' ? item.trim().slice(0, 160) : ''))
            .filter(Boolean)
            .slice(0, 30);

        if (cleanAvoid.length > 0) {
            sections.push(
                `TEMAS JÁ PUBLICADOS NO MÊS ANTERIOR (NÃO REPETIR):\n- ${cleanAvoid.join('\n- ')}`
            );
        }
    }

    if (!compact && Array.isArray(params.seasonalDates)) {
        const cleanSeasonal = params.seasonalDates
            .map((item) => (typeof item === 'string' ? item.trim().slice(0, 260) : ''))
            .filter(Boolean)
            .slice(0, 10);

        if (cleanSeasonal.length > 0) {
            sections.push(
                `OPORTUNIDADES SAZONAIS BRASILEIRAS SELECIONADAS (INTEGRE COM ÂNGULO SOFISTICADO, SEM CLICHÊS):\n- ${cleanSeasonal.join('\n- ')}`
            );
        }
    }

    return sections.length > 0 ? `\n\n${sections.join('\n\n')}` : '';
}

const EDITORIAL_DOCUMENT_SCHEMA = {
    type: Type.OBJECT,
    properties: {
        title: { type: Type.STRING },
        subtitle: { type: Type.STRING },
        positionPhrase: { type: Type.STRING },
        architecture: {
            type: Type.OBJECT,
            properties: {
                feeling: { type: Type.STRING, description: 'A sensação que o perfil deve passar.' },
                pain: { type: Type.STRING, description: 'O problema que estamos resolvendo.' },
                authority: { type: Type.STRING, description: 'Por que o cliente é o melhor nisso.' }
            },
            required: ['feeling', 'pain', 'authority']
        },
        sessions: {
            type: Type.ARRAY,
            items: {
                type: Type.OBJECT,
                properties: {
                    session: { type: Type.STRING },
                    format: { type: Type.STRING, description: 'Obrigatório um destes: REELS, CARROSSEL, POST, FOTO, MEME' },
                    theme: { type: Type.STRING },
                    strategicIntent: { type: Type.STRING },
                    creativeDirection: { type: Type.STRING },
                    carouselSlides: {
                        type: Type.ARRAY,
                        items: {
                            type: Type.OBJECT,
                            properties: {
                                slideNumber: { type: Type.INTEGER },
                                visualDescription: { type: Type.STRING },
                                imageSuggestion: { type: Type.STRING },
                                textOnCard: { type: Type.STRING }
                            },
                            required: ['slideNumber', 'visualDescription', 'imageSuggestion', 'textOnCard']
                        }
                    },
                    reelsScript: {
                        type: Type.OBJECT,
                        properties: {
                            hook: { type: Type.STRING },
                            scenes: {
                                type: Type.ARRAY,
                                items: {
                                    type: Type.OBJECT,
                                    properties: {
                                        sceneNumber: { type: Type.INTEGER },
                                        visualAction: { type: Type.STRING },
                                        audioSpeech: { type: Type.STRING },
                                        transition: { type: Type.STRING },
                                        audioSuggestion: { type: Type.STRING }
                                    },
                                    required: ['sceneNumber', 'visualAction', 'audioSpeech', 'transition', 'audioSuggestion']
                                }
                            },
                            cta: { type: Type.STRING }
                        }
                    },
                    staticPostInfo: {
                        type: Type.OBJECT,
                        properties: {
                            visualComposition: { type: Type.STRING },
                            imageSuggestion: { type: Type.STRING },
                            headlineOnCard: { type: Type.STRING }
                        }
                    },
                    visualElements: {
                        type: Type.OBJECT,
                        properties: {
                            cards: { type: Type.STRING },
                            reels: { type: Type.STRING },
                            stories: { type: Type.STRING }
                        }
                    },
                    caption: { type: Type.STRING },
                    viewerPsychology: { type: Type.STRING },
                    approachStrategy: { type: Type.STRING },
                    storySuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
                    executionNotes: { type: Type.STRING }
                },
                required: ['session', 'format', 'theme', 'strategicIntent', 'creativeDirection', 'caption', 'viewerPsychology', 'approachStrategy', 'storySuggestions']
            }
        },
        observation: { type: Type.STRING, description: 'Um "Veredito do Diretor Criativo" curto e impactante sobre a estratégia global.' }
    },
    required: ['title', 'subtitle', 'positionPhrase', 'architecture', 'sessions', 'observation']
};

function resolveWorkflowProfile(workflow: string): AITaskProfile {
    if (workflow === 'structural') return 'fast';
    if (workflow === 'diagnostic') return 'strategic';
    return 'balanced';
}

async function prepareGenerationContext(req: Request, res: Response): Promise<{
    rawText: string;
    workflow: string;
    finalInstruction: string;
    profile: AITaskProfile;
} | null> {
    const {
        rawText,
        referenceContext,
        workflow = 'generative',
        clientId,
        avoidThemes,
        seasonalDates,
    } = req.body || {};

    if (!rawText || typeof rawText !== 'string' || !rawText.trim()) {
        res.status(400).json({ error: 'O campo rawText é obrigatório.' });
        return null;
    }

    if (rawText.length > MAX_RAW_TEXT_LENGTH) {
        res.status(400).json({
            error: 'Texto muito longo',
            message: `O texto enviado excede o limite máximo de ${MAX_RAW_TEXT_LENGTH} caracteres.`
        });
        return null;
    }

    if (workflow === 'diagnostic' && (req as any).user?.id) {
        const user = (req as any).userFull || await prisma.user.findUnique({
            where: { id: (req as any).user.id },
            include: { plan: true, role: true },
        });
        const limits = getEffectivePlanLimits(user);
        if (!limits.canUseProFeatures) {
            res.status(403).json({
                error: 'Recurso exclusivo Pro',
                message: 'O Modo Diagnóstico Pré-Venda está disponível nos planos Estrategista e Boutique.',
            });
            return null;
        }
    }

    const baseInstruction =
        workflow === 'diagnostic'
            ? SYSTEM_INSTRUCTION_DIAGNOSTIC
            : workflow === 'structural'
            ? SYSTEM_INSTRUCTION_STRUCTURAL
            : SYSTEM_INSTRUCTION_GENERATIVE;

    let finalInstruction = `${baseInstruction}\n${COMMON_RULES}`;

    if (referenceContext && typeof referenceContext === 'string' && referenceContext.trim()) {
        finalInstruction += `\n\nREFERÊNCIA DE ESTILO:\n${referenceContext.trim().slice(0, 3000)}`;
    }

    const strategicAddons = await buildStrategicPromptAddons({
        userId: (req as any).user?.id,
        clientId,
        avoidThemes,
        seasonalDates,
        compact: false,
    });
    if (strategicAddons) {
        finalInstruction += strategicAddons;
    }

    return {
        rawText,
        workflow,
        finalInstruction,
        profile: resolveWorkflowProfile(workflow),
    };
}

function incrementUserGenerations(userId?: string): void {
    if (!userId) return;
    void prisma.user.update({
        where: { id: userId },
        data: { generationsThisMonth: { increment: 1 } }
    }).catch(err => console.error('[AI Increment Error]', err));
}

function initSseResponse(res: Response): void {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as any).flushHeaders === 'function') {
        (res as any).flushHeaders();
    }
}

function writeSseEvent(res: Response, event: string, payload: unknown): void {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function parseJsonSafely(text: string): any {
    const cleaned = text
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
    return JSON.parse(cleaned);
}

export async function generateEditorialDocument(req: Request, res: Response): Promise<void> {
    try {
        const prepared = await prepareGenerationContext(req, res);
        if (!prepared) return;

        const result = await generateWithAI({
            profile: prepared.profile,
            prompt: prepared.rawText,
            systemInstruction: prepared.finalInstruction,
            responseMimeType: 'application/json',
            responseSchema: EDITORIAL_DOCUMENT_SCHEMA,
            temperature: prepared.workflow === 'structural' ? 0.35 : 0.7,
            operationLabel: `generate:${prepared.workflow}`,
        });

        const jsonResult = parseJsonSafely(result.text);

        // Incrementar contagem em paralelo sem bloquear a entrega da resposta
        incrementUserGenerations((req as any).user?.id);

        res.json({
            ...jsonResult,
            _meta: {
                modelUsed: result.modelUsed,
                providerUsed: result.providerUsed,
                durationMs: result.durationMs,
                attempts: result.attempts,
            }
        });
    } catch (error: any) {
        const rateLimited = isRateLimitError(error);
        console.error('[AI Generate Error]', error);
        res.status(rateLimited ? 429 : 500).json({
            error: rateLimited ? 'Alta demanda nos servidores de IA' : 'Erro no processamento da IA',
            message: rateLimited
                ? 'Os servidores da IA estão com alta demanda temporária. Por favor, aguarde 20 segundos e tente novamente.'
                : `Falha na API de IA: ${error?.message || 'Erro desconhecido'}`
        });
    }
}

/**
 * POST /api/ai/generate/stream
 * Streaming SSE com progresso real das seções geradas antes de entregar o documento final.
 */
export async function generateEditorialDocumentStream(req: Request, res: Response): Promise<void> {
    try {
        const prepared = await prepareGenerationContext(req, res);
        if (!prepared) return;

        initSseResponse(res);
        writeSseEvent(res, 'progress', {
            stage: 'starting',
            message: 'CONECTANDO AO ATELIÊ DE IA...',
            percent: 8,
        });

        let lastStage = 'starting';
        let lastSessionCount = 0;
        let lastCaptionCount = 0;
        let lastStoryCount = 0;

        const result = await streamWithAI(
            {
                profile: prepared.profile,
                prompt: prepared.rawText,
                systemInstruction: prepared.finalInstruction,
                responseMimeType: 'application/json',
                responseSchema: EDITORIAL_DOCUMENT_SCHEMA,
                temperature: prepared.workflow === 'structural' ? 0.35 : 0.7,
                operationLabel: `generate-stream:${prepared.workflow}`,
            },
            (_delta, accumulated) => {
                if (lastStage === 'starting' && accumulated.includes('"title"')) {
                    lastStage = 'title';
                    writeSseEvent(res, 'progress', {
                        stage: 'title',
                        message: 'DEFININDO TÍTULO E TESE DE POSICIONAMENTO...',
                        percent: 16,
                    });
                }

                if (
                    (lastStage === 'starting' || lastStage === 'title') &&
                    accumulated.includes('"architecture"')
                ) {
                    lastStage = 'architecture';
                    writeSseEvent(res, 'progress', {
                        stage: 'architecture',
                        message: 'ARQUITETANDO PILARES DE AUTORIDADE...',
                        percent: 26,
                    });
                }

                const sessionMatches = accumulated.match(/"session"\s*:/g);
                const sessionCount = sessionMatches ? sessionMatches.length : 0;
                if (sessionCount > lastSessionCount) {
                    lastSessionCount = sessionCount;
                    lastStage = 'sessions';
                    const percent = Math.min(84, 28 + sessionCount * 8);
                    const sessionLabel = String(sessionCount).padStart(2, '0');
                    const sessionPhrases = [
                        `CRIANDO SESSÃO ${sessionLabel} · GANCHO E DIREÇÃO...`,
                        `DESENVOLVENDO SESSÃO ${sessionLabel} · ESTRATÉGIA EDITORIAL...`,
                        `LAPIDANDO SESSÃO ${sessionLabel} · ROTEIRO E COPY...`,
                    ];
                    writeSseEvent(res, 'progress', {
                        stage: 'sessions',
                        sessionCount,
                        message: sessionPhrases[(sessionCount - 1) % sessionPhrases.length],
                        percent,
                    });
                }

                const captionMatches = accumulated.match(/"caption"\s*:/g);
                const captionCount = captionMatches ? captionMatches.length : 0;
                if (captionCount > lastCaptionCount && sessionCount > 0) {
                    lastCaptionCount = captionCount;
                    const percent = Math.min(87, 31 + captionCount * 8);
                    writeSseEvent(res, 'progress', {
                        stage: 'captions',
                        sessionCount,
                        message: `ESCREVENDO LEGENDA PERSUASIVA · SESSÃO ${String(captionCount).padStart(2, '0')}...`,
                        percent,
                    });
                }

                const storyMatches = accumulated.match(/"storySuggestions"\s*:/g);
                const storyCount = storyMatches ? storyMatches.length : 0;
                if (storyCount > lastStoryCount && sessionCount > 0) {
                    lastStoryCount = storyCount;
                    const percent = Math.min(90, 33 + storyCount * 8);
                    writeSseEvent(res, 'progress', {
                        stage: 'stories',
                        sessionCount,
                        message: `PLANEJANDO SEQUÊNCIA DE STORIES · SESSÃO ${String(storyCount).padStart(2, '0')}...`,
                        percent,
                    });
                }

                if (lastStage !== 'finalizing' && accumulated.includes('"observation"')) {
                    lastStage = 'finalizing';
                    writeSseEvent(res, 'progress', {
                        stage: 'finalizing',
                        message: 'FINALIZANDO VEREDITO DO DIRETOR CRIATIVO...',
                        percent: 95,
                    });
                }
            }
        );

        const jsonResult = parseJsonSafely(result.text);
        incrementUserGenerations((req as any).user?.id);

        writeSseEvent(res, 'done', {
            document: {
                ...jsonResult,
                _meta: {
                    modelUsed: result.modelUsed,
                    providerUsed: result.providerUsed,
                    durationMs: result.durationMs,
                    attempts: result.attempts,
                },
            },
        });
        res.end();
    } catch (error: any) {
        const rateLimited = isRateLimitError(error);
        console.error('[AI Generate Stream Error]', error);
        const message = rateLimited
            ? 'Os servidores da IA estão com alta demanda temporária. Por favor, aguarde 20 segundos e tente novamente.'
            : `Falha na API de IA: ${error?.message || 'Erro desconhecido'}`;

        if (!res.headersSent) {
            res.status(rateLimited ? 429 : 500).json({
                error: rateLimited ? 'Alta demanda nos servidores de IA' : 'Erro no processamento da IA',
                message,
            });
            return;
        }

        writeSseEvent(res, 'error', { message });
        res.end();
    }
}

const ALLOWED_REFINE_FIELDS = new Set([
    'hook',
    'caption',
    'theme',
    'creativeDirection',
    'strategicIntent',
    'sceneSpeech',
    'headline',
    'observation',
    'story',
]);

const REFINE_MAX_TOKENS_BY_FIELD: Record<string, number> = {
    hook: 220,
    headline: 220,
    theme: 220,
    strategicIntent: 380,
    observation: 420,
    creativeDirection: 650,
    sceneSpeech: 650,
    story: 750,
    caption: 950,
};

const REFINE_FIELD_LABELS: Record<string, string> = {
    hook: 'Gancho de Atenção (0-3s de Reels)',
    caption: 'Legenda Persuasiva de Post',
    theme: 'Tema Central da Sessão',
    creativeDirection: 'Direção de Arte / Briefing Criativo',
    strategicIntent: 'Intenção Estratégica',
    sceneSpeech: 'Locução / Fala de Cena de Reels',
    headline: 'Headline de Capa / Card',
    observation: 'Veredito do Diretor Criativo',
    story: 'Sequência de Story',
};

function sanitizeRefinedText(raw: string): string {
    let text = raw.trim();
    // Remove eventuais blocos markdown ou aspas externas se o modelo envolver o texto
    text = text.replace(/^```(?:text|markdown|json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    if (
        (text.startsWith('"') && text.endsWith('"')) ||
        (text.startsWith('“') && text.endsWith('”'))
    ) {
        text = text.slice(1, -1).trim();
    }
    return text;
}

async function prepareRefineContext(req: Request, res: Response): Promise<{
    fieldType: string;
    systemInstruction: string;
    prompt: string;
    maxOutputTokens: number;
} | null> {
    const userId = (req as any).user?.id;
    const {
        fieldType,
        currentText,
        instruction,
        context,
        clientId,
    } = req.body || {};

    if (!fieldType || !ALLOWED_REFINE_FIELDS.has(String(fieldType))) {
        res.status(400).json({ error: 'Tipo de bloco inválido para refinamento.' });
        return null;
    }

    if (!currentText || typeof currentText !== 'string' || !currentText.trim()) {
        res.status(400).json({ error: 'Informe o texto atual do bloco para refinar.' });
        return null;
    }

    if (!instruction || typeof instruction !== 'string' || !instruction.trim()) {
        res.status(400).json({ error: 'Informe a instrução de refinamento desejada.' });
        return null;
    }

    if (currentText.length > 6000 || instruction.length > 800) {
        res.status(400).json({ error: 'Texto ou instrução excede o tamanho permitido.' });
        return null;
    }

    if (userId) {
        const user = (req as any).userFull || await prisma.user.findUnique({
            where: { id: userId },
            include: { plan: true, role: true },
        });
        const limits = getEffectivePlanLimits(user);
        if (!limits.canUseProFeatures) {
            res.status(403).json({
                error: 'Recurso exclusivo Pro',
                message: 'A Edição Cirúrgica com IA por bloco está disponível nos planos Estrategista e Boutique.',
            });
            return null;
        }
    }

    const contextLines = [
        context?.projectTitle ? `Projeto: ${String(context.projectTitle).slice(0, 160)}` : '',
        context?.format ? `Formato: ${String(context.format).slice(0, 40)}` : '',
        context?.theme ? `Tema: ${String(context.theme).slice(0, 180)}` : '',
        context?.toneOfVoice ? `Tom: ${String(context.toneOfVoice).slice(0, 140)}` : '',
    ].filter(Boolean).join('\n');

    const strategicAddons = await buildStrategicPromptAddons({
        userId,
        clientId: clientId || context?.clientId,
        compact: true,
    });

    const systemInstruction = `Você é um Diretor Criativo Sênior realizando edição cirúrgica em um único bloco editorial.
REGRAS ESTRITAS:
1. Retorne APENAS o texto final reescrito em texto puro, sem explicações, sem introduções, sem aspas extras ao redor e SEM EMOJIS.
2. Aplique com precisão a instrução do usuário mantendo ortografia, acentuação perfeita e português do Brasil natural, elegante e pronto para publicação.${strategicAddons}`;

    const prompt = `CAMPO: ${REFINE_FIELD_LABELS[String(fieldType)] || fieldType}
${contextLines ? `CONTEXTO:\n${contextLines}\n` : ''}
TEXTO ATUAL:
${currentText.trim()}

AJUSTE SOLICITADO:
${instruction.trim()}`;

    return {
        fieldType: String(fieldType),
        systemInstruction,
        prompt,
        maxOutputTokens: REFINE_MAX_TOKENS_BY_FIELD[String(fieldType)] || 700,
    };
}

/**
 * POST /api/ai/refine-block
 * Edição Cirúrgica com IA (modo rápido: Flash-Lite + thinking minimal + texto puro).
 */
export async function refineEditorialBlock(req: Request, res: Response): Promise<void> {
    try {
        const prepared = await prepareRefineContext(req, res);
        if (!prepared) return;

        const result = await generateWithAI({
            profile: 'fast',
            prompt: prepared.prompt,
            systemInstruction: prepared.systemInstruction,
            temperature: 0.72,
            maxOutputTokens: prepared.maxOutputTokens,
            operationLabel: `refine:${prepared.fieldType}`,
        });

        res.json({
            refinedText: sanitizeRefinedText(result.text),
            _meta: {
                modelUsed: result.modelUsed,
                providerUsed: result.providerUsed,
                durationMs: result.durationMs,
                attempts: result.attempts,
            },
        });
    } catch (error: any) {
        const rateLimited = isRateLimitError(error);
        console.error('[AI Refine Error]', error);
        res.status(rateLimited ? 429 : 500).json({
            error: rateLimited ? 'Alta demanda nos servidores de IA' : 'Erro ao refinar bloco com IA',
            message: rateLimited
                ? 'Os servidores da IA estão com alta demanda temporária. Tente novamente em alguns segundos.'
                : (error?.message || 'Não foi possível refinar este bloco agora. Tente novamente.'),
        });
    }
}

/**
 * POST /api/ai/refine-block/stream
 * Edição Cirúrgica com IA em streaming SSE para resposta quase instantânea na UI.
 */
export async function refineEditorialBlockStream(req: Request, res: Response): Promise<void> {
    try {
        const prepared = await prepareRefineContext(req, res);
        if (!prepared) return;

        initSseResponse(res);

        const result = await streamWithAI(
            {
                profile: 'fast',
                prompt: prepared.prompt,
                systemInstruction: prepared.systemInstruction,
                temperature: 0.72,
                maxOutputTokens: prepared.maxOutputTokens,
                operationLabel: `refine-stream:${prepared.fieldType}`,
            },
            (delta) => {
                writeSseEvent(res, 'delta', { delta });
            }
        );

        writeSseEvent(res, 'done', {
            refinedText: sanitizeRefinedText(result.text),
            _meta: {
                modelUsed: result.modelUsed,
                providerUsed: result.providerUsed,
                durationMs: result.durationMs,
                attempts: result.attempts,
            },
        });
        res.end();
    } catch (error: any) {
        const rateLimited = isRateLimitError(error);
        console.error('[AI Refine Stream Error]', error);
        const message = rateLimited
            ? 'Os servidores da IA estão com alta demanda temporária. Tente novamente em alguns segundos.'
            : (error?.message || 'Não foi possível refinar este bloco agora. Tente novamente.');

        if (!res.headersSent) {
            res.status(rateLimited ? 429 : 500).json({
                error: 'Erro ao refinar bloco com IA',
                message,
            });
            return;
        }

        writeSseEvent(res, 'error', { message });
        res.end();
    }
}
