import { Request, Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { prisma } from '../lib/prisma.js';
import { getEffectivePlanLimits } from '../lib/planLimits.js';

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
8. SEM EMOJIS: Não inclua emojis nem ícones pictóricos em nenhum título, texto, gancho, legenda ou instrução.`;

// Lista de modelos oficiais suportados na API Gemini (com override opcional via env GEMINI_MODEL)
export const CANDIDATE_MODELS = [
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash'
] as const;

export function getCandidateModels(): string[] {
    const envModel = process.env.GEMINI_MODEL?.trim();
    if (envModel) {
        return Array.from(new Set([envModel, ...CANDIDATE_MODELS]));
    }
    return [...CANDIDATE_MODELS];
}

export const MAX_RAW_TEXT_LENGTH = 15000;
const MODEL_TIMEOUT_MS = 60_000;

function withTimeout<T>(promise: Promise<T>, ms: number, modelName: string): Promise<T> {
    let timeoutId: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
            reject(new Error(`Timeout após ${ms / 1000}s ao chamar o modelo ${modelName}`));
        }, ms);
    });

    return Promise.race([promise, timeoutPromise]).finally(() => {
        if (timeoutId) clearTimeout(timeoutId);
    });
}

async function buildStrategicPromptAddons(params: {
    userId?: string;
    clientId?: unknown;
    avoidThemes?: unknown;
    seasonalDates?: unknown;
}): Promise<string> {
    const sections: string[] = [];

    if (params.userId && typeof params.clientId === 'string' && params.clientId.trim()) {
        const client = await prisma.clientBrandKit.findFirst({
            where: { id: params.clientId.trim(), userId: params.userId },
            select: {
                name: true,
                toneOfVoice: true,
                brandVoiceDna: true,
                brandVoiceForbidden: true,
                brandVoiceSamples: true,
            },
        });

        if (client) {
            const voiceParts: string[] = [];
            if (client.brandVoiceDna && client.brandVoiceDna.trim()) {
                voiceParts.push(client.brandVoiceDna.trim().slice(0, 3000));
            } else if (client.toneOfVoice && client.toneOfVoice.trim()) {
                voiceParts.push(`Tom de voz da marca: ${client.toneOfVoice.trim().slice(0, 180)}`);
            }

            if (client.brandVoiceSamples && client.brandVoiceSamples.trim()) {
                voiceParts.push(
                    `Amostras reais de escrita da marca (emule o ritmo e vocabulário natural sem copiar literalmente):\n${client.brandVoiceSamples.trim().slice(0, 1800)}`
                );
            }

            if (voiceParts.length > 0) {
                sections.push(
                    `DNA DE VOZ REAL DA MARCA (${client.name}):\n${voiceParts.join('\n\n')}`
                );
            }

            if (client.brandVoiceForbidden && client.brandVoiceForbidden.trim()) {
                sections.push(
                    `TERMOS PROIBIDOS (NUNCA USE ESTAS PALAVRAS OU EXPRESSÕES):\n${client.brandVoiceForbidden.trim().slice(0, 1200)}`
                );
            }
        }
    }

    if (Array.isArray(params.avoidThemes)) {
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

    if (Array.isArray(params.seasonalDates)) {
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

export async function generateEditorialDocument(req: Request, res: Response): Promise<void> {
    try {
        const {
            rawText,
            referenceContext,
            workflow = 'generative',
            clientId,
            avoidThemes,
            seasonalDates,
        } = req.body;

        if (!rawText || typeof rawText !== 'string' || !rawText.trim()) {
            res.status(400).json({ error: 'O campo rawText é obrigatório.' });
            return;
        }

        if (rawText.length > MAX_RAW_TEXT_LENGTH) {
            res.status(400).json({
                error: 'Texto muito longo',
                message: `O texto enviado excede o limite máximo de ${MAX_RAW_TEXT_LENGTH} caracteres.`
            });
            return;
        }

        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
            res.status(500).json({ error: 'Chave API GEMINI_API_KEY não configurada no servidor.' });
            return;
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
                return;
            }
        }

        const ai = new GoogleGenAI({ apiKey });

        const baseInstruction =
            workflow === 'diagnostic'
                ? SYSTEM_INSTRUCTION_DIAGNOSTIC
                : workflow === 'structural'
                ? SYSTEM_INSTRUCTION_STRUCTURAL
                : SYSTEM_INSTRUCTION_GENERATIVE;

        let finalInstruction = `${baseInstruction}\n${COMMON_RULES}`;

        if (referenceContext && typeof referenceContext === 'string' && referenceContext.trim()) {
            finalInstruction += `\n\nREFERÊNCIA DE ESTILO:\n${referenceContext}`;
        }

        const strategicAddons = await buildStrategicPromptAddons({
            userId: (req as any).user?.id,
            clientId,
            avoidThemes,
            seasonalDates,
        });
        if (strategicAddons) {
            finalInstruction += strategicAddons;
        }

        const schemaConfig = {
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

        let responseText: string | null = null;
        let lastError: any = null;
        let successfulModel = '';

        // Tentar sequencialmente os modelos com fallback automático contra rate limits / erros
        for (const modelName of getCandidateModels()) {
            try {
                console.log(`[AI Controller] Iniciando geração com modelo: ${modelName}`);
                const response = await withTimeout(
                    ai.models.generateContent({
                        model: modelName,
                        contents: rawText,
                        config: {
                            systemInstruction: finalInstruction,
                            responseMimeType: 'application/json',
                            responseSchema: schemaConfig,
                            temperature: 0.7,
                        }
                    }),
                    MODEL_TIMEOUT_MS,
                    modelName
                );

                if (response.text && response.text.trim()) {
                    responseText = response.text;
                    successfulModel = modelName;
                    console.log(`[AI] Geração concluída com SUCESSO utilizando modelo: ${modelName}`);
                    break;
                }
            } catch (err: any) {
                console.warn(`[AI] Falha/Rate Limit com modelo ${modelName}:`, err?.message || err);
                lastError = err;
                // Aguarda 400ms antes de acionar o próximo modelo da lista
                await new Promise(resolve => setTimeout(resolve, 400));
            }
        }

        if (!responseText) {
            const isRateLimit = lastError?.status === 429 || lastError?.message?.includes('429') || lastError?.message?.includes('quota') || lastError?.message?.includes('EXHAUSTED');
            const errorDetail = lastError?.message || (typeof lastError === 'object' ? JSON.stringify(lastError) : String(lastError));

            console.error('[AI Final Error]', lastError);

            res.status(isRateLimit ? 429 : 500).json({
                error: isRateLimit ? 'Alta demanda nos servidores de IA' : 'Erro no processamento da IA',
                message: isRateLimit
                    ? 'Os servidores da IA estão com alta demanda temporária. Por favor, aguarde 20 segundos e tente novamente.'
                    : `Falha na API de IA: ${errorDetail}`
            });
            return;
        }

        const jsonResult = JSON.parse(responseText);

        // Incrementar contagem de gerações do usuário autenticado no banco de dados
        if ((req as any).user?.id) {
            await prisma.user.update({
                where: { id: (req as any).user.id },
                data: {
                    generationsThisMonth: { increment: 1 }
                }
            }).catch(err => console.error('[AI Increment Error]', err));
        }

        res.json({
            ...jsonResult,
            _meta: {
                modelUsed: successfulModel
            }
        });
    } catch (error: any) {
        console.error('Erro geral na geração no Backend:', error);
        res.status(500).json({
            error: 'Erro no processamento da IA.',
            message: error.message
        });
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

/**
 * POST /api/ai/refine-block
 * Edição Cirúrgica com IA: reescreve apenas um bloco/campo específico sem regenerar o documento inteiro.
 */
export async function refineEditorialBlock(req: Request, res: Response): Promise<void> {
    try {
        const userId = (req as any).user?.id;
        const {
            fieldType,
            currentText,
            instruction,
            context,
            clientId,
            avoidThemes,
            seasonalDates,
        } = req.body || {};

        if (!fieldType || !ALLOWED_REFINE_FIELDS.has(String(fieldType))) {
            res.status(400).json({ error: 'Tipo de bloco inválido para refinamento.' });
            return;
        }

        if (!currentText || typeof currentText !== 'string' || !currentText.trim()) {
            res.status(400).json({ error: 'Informe o texto atual do bloco para refinar.' });
            return;
        }

        if (!instruction || typeof instruction !== 'string' || !instruction.trim()) {
            res.status(400).json({ error: 'Informe a instrução de refinamento desejada.' });
            return;
        }

        if (currentText.length > 6000 || instruction.length > 800) {
            res.status(400).json({ error: 'Texto ou instrução excede o tamanho permitido.' });
            return;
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
                return;
            }
        }

        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
            res.status(500).json({ error: 'Chave API GEMINI_API_KEY não configurada no servidor.' });
            return;
        }

        const ai = new GoogleGenAI({ apiKey });

        const fieldLabels: Record<string, string> = {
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

        const contextLines = [
            context?.projectTitle ? `Projeto: ${String(context.projectTitle).slice(0, 200)}` : '',
            context?.format ? `Formato: ${String(context.format).slice(0, 40)}` : '',
            context?.theme ? `Tema da sessão: ${String(context.theme).slice(0, 240)}` : '',
            context?.toneOfVoice ? `Tom de voz: ${String(context.toneOfVoice).slice(0, 160)}` : '',
        ].filter(Boolean).join('\n');

        const strategicAddons = await buildStrategicPromptAddons({
            userId,
            clientId: clientId || context?.clientId,
            avoidThemes,
            seasonalDates,
        });

        const systemInstruction = `Você é um Diretor Criativo Sênior realizando uma edição cirúrgica em um único bloco de um planejamento editorial.
REGRAS ESTRITAS:
1. Retorne APENAS o texto final reescrito em JSON no campo "refinedText", sem explicações, sem aspas extras ao redor e SEM EMOJIS.
2. Mantenha fidelidade ao contexto estratégico da marca, aplicando com precisão a instrução do usuário.
3. Escreva em português do Brasil natural, elegante e pronto para publicação.${strategicAddons}`;

        const prompt = `CAMPO EDITADO: ${fieldLabels[String(fieldType)] || fieldType}
${contextLines ? `CONTEXTO:\n${contextLines}\n` : ''}
TEXTO ATUAL:
${currentText.trim()}

INSTRUÇÃO DE AJUSTE:
${instruction.trim()}`;

        let responseText: string | null = null;
        let successfulModel = '';
        let lastError: any = null;

        for (const modelName of getCandidateModels()) {
            try {
                const response = await withTimeout(
                    ai.models.generateContent({
                        model: modelName,
                        contents: prompt,
                        config: {
                            systemInstruction,
                            responseMimeType: 'application/json',
                            responseSchema: {
                                type: Type.OBJECT,
                                properties: {
                                    refinedText: { type: Type.STRING },
                                },
                                required: ['refinedText'],
                            },
                            temperature: 0.75,
                        },
                    }),
                    30_000,
                    modelName
                );

                if (response.text && response.text.trim()) {
                    responseText = response.text;
                    successfulModel = modelName;
                    break;
                }
            } catch (err: any) {
                lastError = err;
                await new Promise((resolve) => setTimeout(resolve, 300));
            }
        }

        if (!responseText) {
            res.status(500).json({
                error: 'Falha ao refinar bloco',
                message: lastError?.message || 'Não foi possível refinar este bloco agora. Tente novamente.',
            });
            return;
        }

        const parsed = JSON.parse(responseText);
        res.json({
            refinedText: String(parsed.refinedText || '').trim(),
            _meta: { modelUsed: successfulModel },
        });
    } catch (error: any) {
        console.error('[AI Refine Error]', error);
        res.status(500).json({
            error: 'Erro ao refinar bloco com IA',
            message: error.message,
        });
    }
}
