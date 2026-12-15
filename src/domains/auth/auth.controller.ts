import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { prisma } from '../../shared/prisma.js';
import { generateUlid } from '../../shared/ulid.js';
import { cleanPlainText } from '../../shared/validators.js';
import { ensureMonthlyGenerationReset, getEffectivePlanLimits } from '../payments/planLimits.js';
import { emailService } from './email.service.js';
import { sendWhatsAppMessage } from '../integrations/whatsapp.service.js';
import { assertSafeExternalUrl } from '../../shared/ssrfGuard.js';
import dotenv from 'dotenv';
import { Request, Response } from 'express';
import { AuthRequest, JWT_SECRET } from './auth.middleware.js';

dotenv.config();

const SALT_ROUNDS = 10;

function maskSecret(secret?: string | null): string {
    if (!secret) return '';
    if (secret.length <= 6) return '****';
    return `${secret.slice(0, 2)}****${secret.slice(-4)}`;
}

async function getUserPayload(userId: string) {
    const [user, totalProjects] = await Promise.all([
        prisma.user.findUnique({
            where: { id: userId },
            include: {
                role: {
                    include: {
                        rolePermissions: {
                            include: {
                                permission: true
                            }
                        }
                    }
                },
                plan: true
            }
        }),
        prisma.project.count({
            where: { userId }
        })
    ]);

    if (!user) return null;

    await ensureMonthlyGenerationReset(user);

    const permissions = user.role?.rolePermissions.map(rp => ({
        subject: rp.permission.subject,
        actions: rp.actions
    })) || [];

    const subscriptionStatus = user.subscriptionStatus || 'INACTIVE';
    const isActive =
        subscriptionStatus === 'ACTIVE' ||
        user.role?.name === 'Admin System' ||
        user.role?.name === 'Administrator';

    return {
        id: user.id,
        email: user.email,
        nome: user.name,
        phone: user.phone || '',
        cpf: user.cpf || '',
        tokens: user.tokens,
        role: user.role ? user.role.name : 'User',
        roleId: user.roleId,
        isSystemAdmin: user.role?.name === 'Admin System',
        isActive,
        subscriptionStatus,
        subscriptionDueDate: user.subscriptionDueDate,
        asaasSubscriptionId: user.asaasSubscriptionId,
        permissions,
        plan: user.plan ? {
            id: user.plan.id,
            name: user.plan.name,
            slug: user.plan.slug,
            maxGenerationsPerMonth: user.plan.maxGenerationsPerMonth,
            maxProjects: user.plan.maxProjects,
            hasA3Export: user.plan.hasA3Export,
            hasWhiteLabel: user.plan.hasWhiteLabel
        } : null,
        billingCycle: user.billingCycle,
        generationsThisMonth: user.generationsThisMonth,
        totalProjects,
        whatsappApiUrl: user.whatsappApiUrl || '',
        whatsappApiKey: maskSecret(user.whatsappApiKey),
        hasWhatsappApiKey: Boolean(user.whatsappApiKey),
        whatsappInstance: user.whatsappInstance || '',
        whatsappNotifyPhone: user.whatsappNotifyPhone || '',
        whatsappConfigured: Boolean(user.whatsappApiUrl && user.whatsappApiKey && user.whatsappInstance)
    };
}

export async function register(req: Request, res: Response) {
    try {
        const { email, senha, nome } = req.body;

        if (!email || !senha) {
            return res.status(400).json({
                error: 'Dados inválidos',
                message: 'Email e senha são obrigatórios.'
            });
        }

        const normalizedEmail = String(email).trim().toLowerCase();
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(normalizedEmail)) {
            return res.status(400).json({
                error: 'Email inválido',
                message: 'Por favor, forneça um email válido.'
            });
        }

        if (typeof senha !== 'string' || senha.length < 6) {
            return res.status(400).json({
                error: 'Senha muito curta',
                message: 'A senha deve ter pelo menos 6 caracteres.'
            });
        }

        const existingUser = await prisma.user.findUnique({
            where: { email: normalizedEmail }
        });
        if (existingUser) {
            return res.status(409).json({
                error: 'Usuário já existe',
                message: 'Este email já está cadastrado.'
            });
        }

        // Buscar cargo padrão "User" — plano pago só é atribuído após confirmação de pagamento
        const defaultRole = await prisma.role.findUnique({ where: { name: 'User' } });

        const senhaHash = await bcrypt.hash(senha, SALT_ROUNDS);
        const newUserId = generateUlid();
        const cleanedName = cleanPlainText(nome) || normalizedEmail.split('@')[0];

        const user = await prisma.user.create({
            data: {
                id: newUserId,
                email: normalizedEmail,
                passwordHash: senhaHash,
                name: cleanedName,
                roleId: defaultRole?.id,
                planId: null,
                subscriptionStatus: 'INACTIVE',
                billingCycle: 'mensal'
            }
        });

        const token = jwt.sign(
            { id: user.id, email: user.email },
            JWT_SECRET,
            { expiresIn: '7d' }
        );

        const userPayload = await getUserPayload(user.id);

        // Envio não-bloqueante de boas-vindas (quando RESEND_API_KEY estiver configurada)
        emailService.sendWelcomeEmail(user.email, user.name).catch(() => {});

        res.status(201).json({
            message: 'Usuário criado com sucesso',
            token,
            user: userPayload
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            error: 'Erro interno',
            message: 'Erro ao criar usuário. Tente novamente.'
        });
    }
}

export async function login(req: Request, res: Response) {
    try {
        const { email, senha } = req.body;

        if (!email || !senha) {
            return res.status(400).json({
                error: 'Dados inválidos',
                message: 'Email e senha são obrigatórios.'
            });
        }

        const normalizedEmail = String(email).trim().toLowerCase();

        const user = await prisma.user.findUnique({
            where: { email: normalizedEmail }
        });
        if (!user) {
            return res.status(401).json({
                error: 'Credenciais inválidas',
                message: 'Email ou senha incorretos.'
            });
        }

        const senhaValida = await bcrypt.compare(senha, user.passwordHash);
        if (!senhaValida) {
            return res.status(401).json({
                error: 'Credenciais inválidas',
                message: 'Email ou senha incorretos.'
            });
        }

        const token = jwt.sign(
            { id: user.id, email: user.email },
            JWT_SECRET,
            { expiresIn: '7d' }
        );

        const userPayload = await getUserPayload(user.id);

        res.json({
            message: 'Login realizado com sucesso',
            token,
            user: userPayload
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            error: 'Erro interno',
            message: 'Erro ao processar login. Tente novamente.'
        });
    }
}

export async function verifyToken(req: AuthRequest, res: Response) {
    try {
        const userPayload = await getUserPayload(req.user.id);

        if (!userPayload) {
            return res.status(404).json({
                error: 'Usuário não encontrado',
                message: 'Usuário não existe mais no sistema.'
            });
        }

        res.json({
            user: userPayload
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            error: 'Erro interno',
            message: 'Erro ao verificar autenticação.'
        });
    }
}

export async function updateProfile(req: AuthRequest, res: Response) {
    try {
        const userId = req.user.id;
        const {
            nome,
            email,
            phone,
            cpf,
            senha,
            whatsappApiUrl,
            whatsappApiKey,
            whatsappInstance,
            whatsappNotifyPhone
        } = req.body;

        const updateData: any = {};

        if (nome !== undefined) updateData.name = cleanPlainText(nome);
        if (phone !== undefined) updateData.phone = phone;
        if (cpf !== undefined) updateData.cpf = cpf;

        if (whatsappApiUrl !== undefined) {
            const cleanUrl = String(whatsappApiUrl || '').trim().slice(0, 191);
            if (cleanUrl) {
                try {
                    await assertSafeExternalUrl(cleanUrl);
                } catch (ssrfErr: any) {
                    return res.status(400).json({
                        error: 'URL da Evolution API inválida',
                        message: ssrfErr?.message || 'A URL da Evolution API não é permitida.'
                    });
                }
            }
            updateData.whatsappApiUrl = cleanUrl || null;
        }

        if (whatsappApiKey !== undefined) {
            const rawKey = String(whatsappApiKey || '').trim().slice(0, 191);
            if (!rawKey) {
                updateData.whatsappApiKey = null;
            } else if (!rawKey.includes('****')) {
                updateData.whatsappApiKey = rawKey;
            }
        }

        if (whatsappInstance !== undefined) {
            const cleanInstance = cleanPlainText(String(whatsappInstance || '')).slice(0, 120);
            updateData.whatsappInstance = cleanInstance || null;
        }

        if (whatsappNotifyPhone !== undefined) {
            const cleanNotifyPhone = cleanPlainText(String(whatsappNotifyPhone || '')).slice(0, 40);
            updateData.whatsappNotifyPhone = cleanNotifyPhone || null;
        }

        if (email) {
            const normalizedEmail = String(email).trim().toLowerCase();
            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!emailRegex.test(normalizedEmail)) {
                return res.status(400).json({
                    error: 'Email inválido',
                    message: 'Por favor, forneça um email válido.'
                });
            }

            const existingUser = await prisma.user.findUnique({ where: { email: normalizedEmail } });
            if (existingUser && existingUser.id !== userId) {
                return res.status(409).json({
                    error: 'Email em uso',
                    message: 'Este email já está sendo utilizado por outra conta.'
                });
            }
            updateData.email = normalizedEmail;
        }

        if (senha) {
            if (typeof senha !== 'string' || senha.length < 6) {
                return res.status(400).json({
                    error: 'Senha muito curta',
                    message: 'A senha deve ter pelo menos 6 caracteres.'
                });
            }
            updateData.passwordHash = await bcrypt.hash(senha, SALT_ROUNDS);
        }

        await prisma.user.update({
            where: { id: userId },
            data: updateData
        });

        const updatedPayload = await getUserPayload(userId);

        res.json({
            message: 'Perfil atualizado com sucesso',
            user: updatedPayload
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            error: 'Erro interno',
            message: 'Erro ao atualizar perfil.'
        });
    }
}

export async function getUserAnalytics(req: AuthRequest, res: Response) {
    try {
        const userId = req.user?.id;
        if (!userId) {
            return res.status(401).json({ error: 'Usuário não autenticado.' });
        }

        const user = await prisma.user.findUnique({
            where: { id: userId },
            include: { role: true, plan: true, projects: true }
        });

        if (!user) {
            return res.status(404).json({ error: 'Usuário não encontrado.' });
        }

        await ensureMonthlyGenerationReset(user);
        const limits = getEffectivePlanLimits(user);

        const totalProjects = user.projects.length;
        const maxGenerations = limits.maxGenerationsPerMonth;
        const tokensLeft = user.tokens;
        const generationsThisMonth = user.generationsThisMonth;

        const createdDate = new Date(user.createdAt);
        const diffDays = Math.max(1, Math.ceil((Date.now() - createdDate.getTime()) / (1000 * 60 * 60 * 24)));
        const weeksActive = Math.max(1, Math.ceil(diffDays / 7));
        const weeklyAverage = Number((totalProjects / weeksActive).toFixed(1));

        let reelsCount = 0;
        let carrosselCount = 0;
        let postEstaticoCount = 0;
        let storiesCount = 0;

        user.projects.forEach(p => {
            const content = p.content as any;
            if (content && Array.isArray(content.sessions)) {
                content.sessions.forEach((s: any) => {
                    const fmt = String(s.format || '').toUpperCase();
                    if (fmt.includes('REELS')) reelsCount++;
                    else if (fmt.includes('CARROSSEL')) carrosselCount++;
                    else if (fmt.includes('STORIES')) storiesCount++;
                    else postEstaticoCount++;
                });
            } else {
                reelsCount++;
            }
        });

        const totalFormats = reelsCount + carrosselCount + postEstaticoCount + storiesCount || 1;

        const formatDistribution = [
            { name: 'Reels', count: reelsCount, percentage: Math.round((reelsCount / totalFormats) * 100) },
            { name: 'Carrossel', count: carrosselCount, percentage: Math.round((carrosselCount / totalFormats) * 100) },
            { name: 'Post Estático', count: postEstaticoCount, percentage: Math.round((postEstaticoCount / totalFormats) * 100) },
            { name: 'Stories', count: storiesCount, percentage: Math.round((storiesCount / totalFormats) * 100) }
        ];

        const period = (req.query.period as string) || '30d';
        const periodDays = period === '7d' ? 7 : period === '90d' ? 90 : period === '1a' ? 365 : 30;

        const timeSeries = [];
        for (let i = periodDays - 1; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            const dateStr = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

            // Contagem de gerações/projetos do próprio usuário naquele dia
            const dayGenCount = user.projects.filter(p => {
                const pDate = new Date(p.createdAt);
                return pDate.toDateString() === d.toDateString();
            }).length;

            timeSeries.push({
                date: dateStr,
                generations: dayGenCount
            });
        }

        const recentProjects = user.projects
            .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
            .slice(0, 6)
            .map(p => ({
                id: p.id,
                name: p.name,
                updatedAt: p.updatedAt,
                shortDescription: p.shortDescription || 'Manuscrito Estratégico'
            }));

        res.json({
            user: {
                name: user.name,
                email: user.email,
                planName: limits.planName,
                tokensLeft,
                generationsThisMonth,
                maxGenerations,
                totalProjects,
                weeklyAverage
            },
            formatDistribution,
            timeSeries,
            recentProjects
        });
    } catch (error) {
        console.error('[getUserAnalytics Error]', error);
        res.status(500).json({ error: 'Erro ao carregar analytics pessoal.' });
    }
}

/**
 * Emite token temporário seguro de redefinição de senha (válido por 15 minutos) e envia e-mail.
 */
export async function forgotPassword(req: Request, res: Response) {
    try {
        const { email } = req.body;
        if (!email) {
            return res.status(400).json({ error: 'O e-mail é obrigatório.' });
        }

        const cleanEmail = String(email).trim().toLowerCase();
        const user = await prisma.user.findUnique({ where: { email: cleanEmail } });

        const genericMessage = 'Se o e-mail estiver cadastrado, enviamos as instruções de redefinição de senha.';

        if (!user) {
            return res.json({ message: genericMessage });
        }

        const resetSecret = `${JWT_SECRET}:${user.passwordHash}`;
        const resetToken = jwt.sign(
            { id: user.id, email: user.email, purpose: 'password_reset' },
            resetSecret,
            { expiresIn: '15m' }
        );

        const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173')
            .split(',')[0]
            .trim()
            .replace(/\/+$/, '');
        const resetLink = `${frontendUrl}/elite/auth/login?resetToken=${encodeURIComponent(resetToken)}`;

        await emailService.sendPasswordResetEmail(user.email, resetLink, resetToken);

        if (process.env.NODE_ENV === 'development') {
            console.log(`[AUTH] Link de redefinição emitido para ${user.email} (ambiente development).`);
        }

        return res.json({
            message: genericMessage
        });
    } catch (error: any) {
        console.error('[forgotPassword Error]', error);
        return res.status(500).json({ error: 'Erro ao processar pedido de redefinição.' });
    }
}

/**
 * Redefine a senha do usuário com validação estrita de segurança:
 * Exige ou token de redefinição válido (purpose: 'password_reset') ou sessão autenticada.
 */
export async function resetPassword(req: Request, res: Response) {
    try {
        const { token: resetToken, novaSenha } = req.body;

        if (!novaSenha || typeof novaSenha !== 'string' || novaSenha.length < 6) {
            return res.status(400).json({ error: 'A nova senha deve conter no mínimo 6 caracteres.' });
        }

        let targetUserId: string | null = null;
        let resolvedUser: any = null;

        // 1. Caso 1: Chamada autenticada com sessão ativa (ex: definição de senha após checkout)
        const authHeader = req.headers['authorization'];
        const sessionToken = authHeader && authHeader.split(' ')[1];
        if (sessionToken) {
            try {
                const sessionDecoded: any = jwt.verify(sessionToken, JWT_SECRET);
                if (
                    sessionDecoded &&
                    typeof sessionDecoded.id === 'string' &&
                    (!sessionDecoded.purpose || sessionDecoded.purpose === 'access')
                ) {
                    targetUserId = sessionDecoded.id;
                }
            } catch (err) {
                // Token de sessão inválido, prossegue para checar resetToken
            }
        }

        // 2. Caso 2: Chamada via token de redefinição temporário de uso único (forgot-password)
        if (!targetUserId && resetToken && typeof resetToken === 'string') {
            try {
                const unverified: any = jwt.decode(resetToken);
                if (!unverified || typeof unverified.id !== 'string' || unverified.purpose !== 'password_reset') {
                    return res.status(400).json({ error: 'Token de redefinição inválido ou com finalidade incorreta.' });
                }
                const candidateUser = await prisma.user.findUnique({ where: { id: unverified.id } });
                if (!candidateUser) {
                    return res.status(400).json({ error: 'Token de redefinição expirado ou inválido.' });
                }
                const resetSecret = `${JWT_SECRET}:${candidateUser.passwordHash}`;
                const resetDecoded: any = jwt.verify(resetToken, resetSecret);
                if (resetDecoded && resetDecoded.purpose === 'password_reset' && resetDecoded.id === candidateUser.id) {
                    targetUserId = candidateUser.id;
                    resolvedUser = candidateUser;
                } else {
                    return res.status(400).json({ error: 'Token de redefinição inválido ou com finalidade incorreta.' });
                }
            } catch (err: any) {
                return res.status(400).json({ error: 'Token de redefinição expirado ou inválido.' });
            }
        }

        // 3. Se nenhuma credencial válida (sessão ou token temporário) foi fornecida: REJEITA
        if (!targetUserId) {
            return res.status(401).json({
                error: 'Não autorizado',
                message: 'É necessário fornecer um token de redefinição válido ou estar autenticado para redefinir a senha.'
            });
        }

        const user = resolvedUser || (await prisma.user.findUnique({ where: { id: targetUserId } }));
        if (!user) {
            return res.status(404).json({ error: 'Usuário não encontrado.' });
        }

        const senhaHash = await bcrypt.hash(novaSenha, SALT_ROUNDS);
        await prisma.user.update({
            where: { id: user.id },
            data: { passwordHash: senhaHash }
        });

        // Emite token de sessão renovado
        const newToken = jwt.sign(
            { id: user.id, email: user.email },
            JWT_SECRET,
            { expiresIn: '7d' }
        );

        return res.json({
            message: 'Senha atualizada com sucesso!',
            token: newToken
        });
    } catch (error: any) {
        console.error('[resetPassword Error]', error);
        return res.status(500).json({ error: 'Erro ao redefinir a senha.' });
    }
}

/**
 * POST /api/whatsapp/send
 * Dispara mensagem de WhatsApp via Evolution API configurada pelo usuário ou retorna link wa.me de fallback.
 */
export async function sendWhatsAppManual(req: AuthRequest, res: Response) {
    try {
        const userId = req.user?.id;
        if (!userId) {
            return res.status(401).json({ error: 'Usuário não autenticado.' });
        }

        const { toPhone, message, text } = req.body || {};
        const rawMessage = message !== undefined ? message : text;
        const cleanMessage = typeof rawMessage === 'string' ? rawMessage.trim().slice(0, 4000) : '';
        const cleanPhone = typeof toPhone === 'string' ? toPhone.trim() : '';

        if (!cleanPhone) {
            return res.status(400).json({ error: 'Informe o número de WhatsApp do destinatário.' });
        }

        if (!cleanMessage) {
            return res.status(400).json({ error: 'Informe a mensagem a ser enviada.' });
        }

        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: {
                whatsappApiUrl: true,
                whatsappApiKey: true,
                whatsappInstance: true,
            },
        });

        if (!user) {
            return res.status(404).json({ error: 'Usuário não encontrado.' });
        }

        const result = await sendWhatsAppMessage(
            {
                apiUrl: user.whatsappApiUrl,
                apiKey: user.whatsappApiKey,
                instance: user.whatsappInstance,
            },
            cleanPhone,
            cleanMessage
        );

        return res.json(result);
    } catch (error: any) {
        console.error('[sendWhatsAppManual Error]', error);
        return res.status(500).json({ error: 'Erro interno ao enviar mensagem de WhatsApp.' });
    }
}
