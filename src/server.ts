import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register, login, verifyToken, updateProfile, getUserAnalytics, resetPassword, forgotPassword, sendWhatsAppManual } from './domains/auth/auth.controller.js';
import { authenticateToken, optionalAuthenticateToken } from './domains/auth/auth.middleware.js';
import { checkPermission, checkPlanLimits } from './domains/auth/rbac.middleware.js';
import {
    createProject,
    getProjects,
    getProjectById,
    updateProject,
    deleteProject,
    getDashboardStats
} from './domains/projects/project.controller.js';
import {
    getRoles,
    createRole,
    updateRole,
    deleteRole,
    getPermissions,
    createPermission,
    updatePermission,
    deletePermission,
    getAdminPlans,
    getAdminUsers,
    getAdminUserById,
    createAdminUser,
    updateUserRoleAndPlan,
    deleteAdminUser,
    getAnalytics
} from './domains/admin/admin.controller.js';
import {
    generateEditorialDocument,
    generateEditorialDocumentStream,
    refineEditorialBlock,
    refineEditorialBlockStream,
} from './domains/ai/ai.controller.js';
import {
    getClients,
    getClientById,
    createClient,
    updateClient,
    deleteClient,
    extractBrandVoiceDna,
    getClientPreviousThemes
} from './domains/clients/client.controller.js';
import {
    toggleProjectShare,
    getProjectApprovals,
    getPublicReview,
    submitPublicSessionFeedback
} from './domains/projects/review.controller.js';
import {
    listBriefings,
    createBriefingLink,
    markBriefingConverted,
    deleteBriefing,
    getPublicBriefing,
    transcribePublicBriefingAudio,
    submitPublicBriefing
} from './domains/briefings/briefing.controller.js';
import {
    configureProjectProposal,
    convertProposalToClient,
    getPublicProposal,
    pingPublicProposalView,
    acceptPublicProposal
} from './domains/projects/proposal.controller.js';
import {
    configureProjectProduction,
    getPublicProduction,
    updatePublicProductionStatus
} from './domains/projects/production.controller.js';
import { getSeasonalOpportunities } from './domains/integrations/brazilianSeasonality.js';
import { ensurePlanCatalogSynced } from './domains/payments/planCatalog.js';
import { ensureRunaSchema } from './shared/ensureSchema.js';
import { prisma } from './shared/prisma.js';
import {
    createAsaasCustomer,
    subscribePlan,
    getSubscriptionStatus,
    getPaymentStatus,
    cancelUserSubscription,
    handleWebhook
} from './domains/payments/payment.controller.js';
import {
    getTelescopeOverviewHandler,
    getTelescopeEntriesHandler,
    clearTelescopeHandler,
    toggleTelescopeHandler,
} from './domains/observability/telescope.controller.js';
import {
    installAxiosTelescope,
    telescopeRequestMiddleware,
} from './domains/observability/telescope.middleware.js';
import { initTelescopePersistence, recordException } from './domains/observability/telescope.service.js';

dotenv.config();

// Validação de segurança no startup (Fail-Fast)
function validateEnvironment() {
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret || jwtSecret === 'fallback_secret' || jwtSecret.length < 32) {
        console.error('[FATAL] JWT_SECRET não configurado, inseguro ou menor que 32 caracteres. Abortando inicialização.');
        process.exit(1);
    }
}
validateEnvironment();

const app = express();
const PORT = process.env.PORT || 3001;

app.set('trust proxy', 1);

// Headers de segurança HTTP
app.use(helmet());

// Suporte a múltiplas origens separadas por vírgula em FRONTEND_URL
const envOrigins = (process.env.FRONTEND_URL || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

const isProductionEnv = process.env.NODE_ENV === 'production';
const allowedOrigins = Array.from(new Set([
    ...(isProductionEnv ? [] : ['http://localhost:5173', 'http://localhost:3000']),
    ...envOrigins,
]));

app.use(cors({
    origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        const normalizedOrigin = origin.trim().replace(/\/+$/, '');
        if (allowedOrigins.includes(normalizedOrigin)) {
            callback(null, true);
        } else {
            callback(null, false);
        }
    },
    credentials: true
}));

app.use(express.json({ limit: '6mb' }));

// Runa Telescope: observabilidade leve em memória (requests + HTTP externos)
installAxiosTelescope();
app.use(telescopeRequestMiddleware);

// Rate Limiter global para proteger contra bots, scraping e flood
const globalApiRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 400,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: 'Limite de requisições excedido',
        message: 'Muitas requisições em pouco tempo. Aguarde alguns instantes e tente novamente.'
    }
});

const publicReadRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: 'Muitas requisições',
        message: 'Aguarde alguns instantes antes de acessar este link novamente.'
    }
});

const whatsappRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: 'Limite de envios atingido',
        message: 'Muitos disparos de WhatsApp em pouco tempo. Aguarde alguns minutos e tente novamente.'
    }
});

app.use('/api', globalApiRateLimiter);

// Rate Limiters para rotas sensíveis
const authRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutos
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: 'Muitas tentativas',
        message: 'Muitas requisições de autenticação em pouco tempo. Aguarde alguns minutos e tente novamente.'
    }
});

const forgotPasswordRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: 'Muitas tentativas',
        message: 'Muitas solicitações de redefinição de senha. Aguarde alguns minutos antes de tentar novamente.'
    }
});

const paymentRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: 'Muitas tentativas',
        message: 'Muitas tentativas de checkout em pouco tempo. Aguarde alguns minutos e tente novamente.'
    }
});

const aiRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: 'Limite de taxa excedido',
        message: 'Muitas gerações de IA em sequência. Aguarde alguns instantes e tente novamente.'
    }
});

app.get('/health', (req, res) => {
    res.json({ status: 'OK', message: 'Servidor rodando' });
});

/* ── AUTENTICAÇÃO ── */
app.post('/api/auth/register', authRateLimiter, register);
app.post('/api/auth/login', authRateLimiter, login);
app.post('/api/auth/forgot-password', forgotPasswordRateLimiter, forgotPassword);
app.post('/api/auth/reset-password', authRateLimiter, resetPassword);
app.get('/api/auth/verify', authenticateToken, verifyToken);
app.put('/api/auth/profile', authenticateToken, updateProfile);

/* ── PAGAMENTOS E ASSINATURAS (ASAAS) ── */
app.post('/api/payments/customer', authenticateToken, createAsaasCustomer);
app.post('/api/payments/subscribe', paymentRateLimiter, optionalAuthenticateToken, subscribePlan);
app.get('/api/payments/subscription', authenticateToken, getSubscriptionStatus);
app.get('/api/payments/:id/status', authenticateToken, getPaymentStatus);
app.post('/api/payments/cancel-subscription', authenticateToken, cancelUserSubscription);

/* ── WEBHOOKS (ASAAS) ── */
app.post('/api/webhooks/asaas', handleWebhook);
app.post('/api/payments/webhook', handleWebhook);

const publicFeedbackRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: 'Muitas avaliações em sequência',
        message: 'Aguarde alguns instantes antes de enviar novas avaliações.'
    }
});

const publicBriefingAudioRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: 'Limite de transcrições atingido',
        message: 'Muitas solicitações de transcrição em pouco tempo. Aguarde alguns minutos e tente novamente.'
    }
});

/* ── WHATSAPP AUTOMATION & RADAR SAZONAL BR ── */
app.post('/api/whatsapp/send', whatsappRateLimiter, authenticateToken, sendWhatsAppManual);
app.get('/api/seasonality', authenticateToken, (req: Request, res: Response) => {
    const rawMonth = req.query.month !== undefined ? Number(req.query.month) : undefined;
    const month = rawMonth !== undefined && Number.isInteger(rawMonth) ? rawMonth : undefined;
    const niche = typeof req.query.niche === 'string' ? req.query.niche : undefined;
    const opportunities = getSeasonalOpportunities(month, niche);
    res.json({ opportunities });
});

/* ── IA E GERAÇÃO DE CONTEÚDO ── */
app.post('/api/ai/generate', aiRateLimiter, authenticateToken, checkPermission('create', 'ai'), checkPlanLimits('generate_ai'), generateEditorialDocument);
app.post('/api/ai/generate/stream', aiRateLimiter, authenticateToken, checkPermission('create', 'ai'), checkPlanLimits('generate_ai'), generateEditorialDocumentStream);
app.post('/api/ai/refine-block', aiRateLimiter, authenticateToken, checkPermission('create', 'ai'), refineEditorialBlock);
app.post('/api/ai/refine-block/stream', aiRateLimiter, authenticateToken, checkPermission('create', 'ai'), refineEditorialBlockStream);

/* ── COFRE DE CLIENTES (BRAND KITS PERSISTENTES + BRAND VOICE DNA) ── */
app.get('/api/clients', authenticateToken, getClients);
app.get('/api/clients/:id', authenticateToken, getClientById);
app.post('/api/clients', authenticateToken, createClient);
app.put('/api/clients/:id', authenticateToken, updateClient);
app.delete('/api/clients/:id', authenticateToken, deleteClient);
app.post('/api/clients/:id/extract-voice', aiRateLimiter, authenticateToken, checkPermission('create', 'ai'), checkPlanLimits('generate_ai'), extractBrandVoiceDna);
app.get('/api/clients/:id/previous-themes', authenticateToken, getClientPreviousThemes);

/* ── PORTAL DE BRIEFING INTELIGENTE (ONBOARDING & CHECK-IN MENSAL) ── */
app.get('/api/briefings', authenticateToken, listBriefings);
app.post('/api/briefings', authenticateToken, createBriefingLink);
app.post('/api/briefings/:id/convert', authenticateToken, markBriefingConverted);
app.delete('/api/briefings/:id', authenticateToken, deleteBriefing);

app.get('/api/public/briefing/:token', publicReadRateLimiter, getPublicBriefing);
app.post('/api/public/briefing/:token/transcribe', publicBriefingAudioRateLimiter, transcribePublicBriefingAudio);
app.post('/api/public/briefing/:token/submit', publicFeedbackRateLimiter, submitPublicBriefing);

/* ── PROJETOS, APROVAÇÃO DE PAUTA, PROPOSTA COMERCIAL & HANDOFF DE PRODUÇÃO ── */
app.post('/api/projects', authenticateToken, checkPermission('create', 'projects'), checkPlanLimits('create_project'), createProject);
app.get('/api/projects', authenticateToken, checkPermission('list', 'projects'), getProjects);
app.get('/api/projects/dashboard', authenticateToken, getDashboardStats);
app.get('/api/projects/:id', authenticateToken, checkPermission('read', 'projects'), getProjectById);
app.put('/api/projects/:id', authenticateToken, checkPermission('edit', 'projects'), updateProject);
app.delete('/api/projects/:id', authenticateToken, checkPermission('delete', 'projects'), deleteProject);
app.post('/api/projects/:id/share', authenticateToken, checkPermission('edit', 'projects'), toggleProjectShare);
app.get('/api/projects/:id/approvals', authenticateToken, checkPermission('read', 'projects'), getProjectApprovals);
app.post('/api/projects/:id/proposal', authenticateToken, checkPermission('edit', 'projects'), configureProjectProposal);
app.post('/api/projects/:id/proposal/convert-client', authenticateToken, checkPermission('edit', 'projects'), convertProposalToClient);
app.post('/api/projects/:id/production', authenticateToken, checkPermission('edit', 'projects'), configureProjectProduction);

/* ── PORTAIS PÚBLICOS (SEM LOGIN): APROVAÇÃO, PROPOSTA & MODO PRODUÇÃO ── */
app.get('/api/public/review/:shareToken', publicReadRateLimiter, getPublicReview);
app.post('/api/public/review/:shareToken/feedback', publicFeedbackRateLimiter, submitPublicSessionFeedback);

app.get('/api/public/proposal/:token', publicReadRateLimiter, getPublicProposal);
app.post('/api/public/proposal/:token/ping', publicFeedbackRateLimiter, pingPublicProposalView);
app.post('/api/public/proposal/:token/accept', publicFeedbackRateLimiter, acceptPublicProposal);

app.get('/api/public/production/:token', publicReadRateLimiter, getPublicProduction);
app.post('/api/public/production/:token/session-status', publicFeedbackRateLimiter, updatePublicProductionStatus);

/* ── ADMIN: CARGOS, PERMISSÕES, PLANOS, USUÁRIOS E ANALYTICS (RBAC) ── */
app.get('/api/admin/roles', authenticateToken, checkPermission('list', 'roles'), getRoles);
app.post('/api/admin/roles', authenticateToken, checkPermission('create', 'roles'), createRole);
app.put('/api/admin/roles/:id', authenticateToken, checkPermission('edit', 'roles'), updateRole);
app.delete('/api/admin/roles/:id', authenticateToken, checkPermission('delete', 'roles'), deleteRole);

app.get('/api/admin/permissions', authenticateToken, checkPermission('list', 'permission'), getPermissions);
app.post('/api/admin/permissions', authenticateToken, checkPermission('create', 'permission'), createPermission);
app.put('/api/admin/permissions/:id', authenticateToken, checkPermission('edit', 'permission'), updatePermission);
app.delete('/api/admin/permissions/:id', authenticateToken, checkPermission('delete', 'permission'), deletePermission);

app.get('/api/admin/plans', authenticateToken, checkPermission('list', 'users'), getAdminPlans);

app.get('/api/admin/users', authenticateToken, checkPermission('list', 'users'), getAdminUsers);
app.post('/api/admin/users', authenticateToken, checkPermission('create', 'users'), createAdminUser);
app.get('/api/admin/users/:id', authenticateToken, checkPermission('read', 'users'), getAdminUserById);
app.put('/api/admin/users/:id', authenticateToken, checkPermission('edit', 'users'), updateUserRoleAndPlan);
app.put('/api/admin/users/:id/role-plan', authenticateToken, checkPermission('edit', 'users'), updateUserRoleAndPlan);
app.delete('/api/admin/users/:id', authenticateToken, checkPermission('delete', 'users'), deleteAdminUser);

app.get('/api/admin/analytics', authenticateToken, checkPermission('list', 'analytics'), getAnalytics);
app.get('/api/user/analytics', authenticateToken, getUserAnalytics);

/* ── RUNA TELESCOPE (OBSERVABILIDADE ADMIN) ── */
app.get('/api/admin/telescope/overview', authenticateToken, checkPermission('list', 'analytics'), getTelescopeOverviewHandler);
app.get('/api/admin/telescope/entries', authenticateToken, checkPermission('list', 'analytics'), getTelescopeEntriesHandler);
app.post('/api/admin/telescope/clear', authenticateToken, checkPermission('list', 'analytics'), clearTelescopeHandler);
app.post('/api/admin/telescope/toggle', authenticateToken, checkPermission('list', 'analytics'), toggleTelescopeHandler);

app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    console.error(err);
    recordException(err, {
        method: req.method,
        path: req.originalUrl,
        userId: (req as any).user?.id ? String((req as any).user.id) : undefined,
    });
    const isProduction = process.env.NODE_ENV === 'production';
    res.status(err?.status || 500).json({
        error: 'Erro interno do servidor',
        message: isProduction ? 'Erro interno do servidor' : (err?.message || 'Erro interno do servidor')
    });
});

export { app };
export default app;

const isDirectExecution =
    Boolean(process.argv[1]) &&
    path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution && process.env.NODE_ENV !== 'test') {
    ensureRunaSchema()
        .then(() => {
            console.log('[SCHEMA] Tabelas e colunas do RUNA verificadas com segurança (modo aditivo).');
            return initTelescopePersistence(prisma);
        })
        .then(() => ensurePlanCatalogSynced())
        .then(() => console.log('[PLANS] Catálogo oficial de planos sincronizado.'))
        .catch((err) => console.error('[BOOT] Aviso durante sincronização de schema/planos:', err?.message || err))
        .finally(() => {
            app.listen(PORT, () => {
                console.log(`[SERVIDOR] Servidor rodando na porta ${PORT}`);
            });
        });
}
