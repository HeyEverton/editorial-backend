import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { Request, Response } from 'express';
import { prisma } from '../../shared/prisma.js';
import { generateUlid } from '../../shared/ulid.js';
import { asaasService } from './asaas.service.js';
import { validateCPF, validateEmail, cleanPlainText } from '../../shared/validators.js';
import { JWT_SECRET } from '../auth/auth.middleware.js';
import { AsaasPaymentResponse } from './asaas.types.js';
import {
    parsePlanMetadataFromDescription,
    ParsedPlanMetadata,
    isAdminUser,
} from './planLimits.js';
import { resolvePlanSlugAlias } from './planCatalog.js';
import { sendMetaPurchaseEvent } from '../integrations/metaCapi.service.js';

export { parsePlanMetadataFromDescription, type ParsedPlanMetadata };

function isPaidStatus(status?: string | null): boolean {
    return status === 'RECEIVED' || status === 'CONFIRMED' || status === 'RECEIVED_IN_CASH';
}

async function activateUserSubscriptionFromPayment(params: {
    userId: string;
    description?: string | null;
    paymentDate?: Date;
    asaasSubscriptionId?: string | null;
    explicitPlanId?: string;
    explicitCycle?: 'mensal' | 'anual';
}) {
    const user = await prisma.user.findUnique({ where: { id: params.userId } });
    if (!user) return;

    const parsed = parsePlanMetadataFromDescription(params.description);
    const targetPlanId = params.explicitPlanId || parsed.planId;
    const resolvedCycle: 'mensal' | 'anual' =
        params.explicitCycle ||
        parsed.billingCycle ||
        (user.billingCycle === 'anual' ? 'anual' : 'mensal');

    const paymentDate = params.paymentDate || new Date();
    const nextDueDate = new Date(paymentDate);
    nextDueDate.setDate(nextDueDate.getDate() + (resolvedCycle === 'anual' ? 365 : 30));

    // Se havia assinatura anterior ativa diferente da nova, cancela a antiga no Asaas para evitar cobrança dupla
    if (
        user.asaasSubscriptionId &&
        user.subscriptionStatus === 'ACTIVE' &&
        params.asaasSubscriptionId !== undefined &&
        user.asaasSubscriptionId !== params.asaasSubscriptionId
    ) {
        try {
            await asaasService.cancelSubscription(user.asaasSubscriptionId);
        } catch (err: any) {
            console.warn(
                '[PaymentController] Aviso ao cancelar assinatura anterior durante upgrade/troca:',
                err?.message
            );
        }
    }

    const updateData: any = {
        subscriptionStatus: 'ACTIVE',
        subscriptionDueDate: nextDueDate,
        billingCycle: resolvedCycle,
    };

    if (targetPlanId) {
        const planExists = await prisma.plan.findUnique({ where: { id: targetPlanId } });
        if (planExists) {
            updateData.planId = planExists.id;
        }
    }

    if (params.asaasSubscriptionId !== undefined) {
        updateData.asaasSubscriptionId = params.asaasSubscriptionId;
    }

    await prisma.user.update({
        where: { id: user.id },
        data: updateData,
    });
}

/**
 * Cria/Obtém um cliente no Asaas.
 */
export const createAsaasCustomer = async (req: Request, res: Response) => {
    try {
        const userId = (req as any).user?.id;
        const { name, email, cpf, phone } = req.body;

        const cleanEmail = email ? String(email).trim().toLowerCase() : '';
        const cleanName = cleanPlainText(name);
        const cleanCpf = cpf ? String(cpf).replace(/\D/g, '') : undefined;
        const cleanPhone = phone ? String(phone).replace(/\D/g, '') : undefined;

        if (cleanCpf && !validateCPF(cleanCpf)) {
            return res.status(400).json({ error: 'CPF informado é inválido' });
        }

        if (cleanEmail && !validateEmail(cleanEmail)) {
            return res.status(400).json({ error: 'E-mail informado é inválido' });
        }

        const user = await prisma.user.findUnique({ where: { id: userId } });
        if (!user) {
            return res.status(404).json({ error: 'Usuário não encontrado' });
        }

        const customer = await asaasService.getOrCreateCustomer({
            name: cleanName || user.name || user.email.split('@')[0],
            email: cleanEmail || user.email,
            cpfCnpj: cleanCpf || user.cpf || undefined,
            phone: cleanPhone || user.phone || undefined,
        });

        await prisma.user.update({
            where: { id: userId },
            data: {
                asaasCustomerId: customer.id,
                cpf: cleanCpf || user.cpf,
                phone: cleanPhone || user.phone,
            }
        });

        return res.json({
            message: 'Cliente Asaas configurado com sucesso',
            customer
        });
    } catch (error: any) {
        console.error('[PaymentController] Erro ao criar cliente Asaas:', error);
        return res.status(500).json({
            error: 'Erro ao processar cadastro de cliente no gateway',
            message: error.message
        });
    }
};

/**
 * Processa a assinatura e gera cobrança Pix / Cartão / Boleto.
 */
export const subscribePlan = async (req: Request, res: Response) => {
    try {
        const isAnonymous = !(req as any).user?.id;
        let userId: string | undefined = (req as any).user?.id;

        const {
            planId,
            billingCycle = 'mensal',
            billingType = 'PIX',
            name,
            email,
            cpf,
            phone,
            creditCard,
            creditCardHolderInfo,
            installments: rawInstallments,
        } = req.body;

        if (!planId || !billingType) {
            return res.status(400).json({ error: 'Parâmetros obrigatórios incompletos (planId, billingType)' });
        }

        const parsedInstallments = Number(rawInstallments ?? 1);
        const installments = Number.isFinite(parsedInstallments)
            ? Math.min(12, Math.max(1, Math.floor(parsedInstallments)))
            : 1;

        const userEmail = email ? String(email).trim().toLowerCase() : '';
        const userName = cleanPlainText(name) || (userEmail ? userEmail.split('@')[0] : '');
        const userCpf = cpf ? String(cpf).replace(/\D/g, '') : null;
        const userPhone = phone ? String(phone).replace(/\D/g, '') : null;

        let user = null;
        if (userId) {
            user = await prisma.user.findUnique({
                where: { id: userId },
                include: { plan: true }
            });
            if (!user) {
                return res.status(401).json({ error: 'Usuário autenticado não encontrado.' });
            }
        } else {
            // Requisição anônima: se o e-mail já estiver cadastrado, bloqueia para impedir Account Takeover
            if (userEmail) {
                const existingUser = await prisma.user.findUnique({
                    where: { email: userEmail }
                });
                if (existingUser) {
                    return res.status(409).json({
                        error: 'Conta existente',
                        message: 'Este e-mail já possui cadastro. Por favor, faça login antes de alterar ou renovar sua assinatura.'
                    });
                }
            }
        }

        let plan = await prisma.plan.findUnique({
            where: { id: planId }
        });

        if (!plan) {
            const canonicalSlug = resolvePlanSlugAlias(planId);
            plan = await prisma.plan.findUnique({
                where: { slug: canonicalSlug }
            });
        }

        if (!plan) {
            return res.status(404).json({ error: 'Plano não encontrado' });
        }

        const finalCpf = userCpf || user?.cpf || null;
        const finalEmail = userEmail || user?.email || '';
        const finalName = userName || user?.name || (finalEmail ? finalEmail.split('@')[0] : '');
        const finalPhone = userPhone || user?.phone || null;

        if (!finalEmail) {
            return res.status(400).json({ error: 'E-mail é obrigatório para registrar a assinatura' });
        }

        if (!validateEmail(finalEmail)) {
            return res.status(400).json({ error: 'E-mail informado é inválido' });
        }

        // Validação de entrada no backend
        if (billingType === 'PIX' || billingType === 'BOLETO') {
            if (!finalCpf) {
                return res.status(400).json({ error: 'CPF é obrigatório para pagamentos via Pix ou Boleto' });
            }
            if (!validateCPF(finalCpf)) {
                return res.status(400).json({ error: 'CPF informado é inválido' });
            }
        }

        // Validação estrita para Cartão de Crédito (sem valores falsos hardcoded)
        let finalHolderInfo: any = undefined;
        if (billingType === 'CREDIT_CARD') {
            if (
                !creditCard ||
                !cleanPlainText(creditCard.holderName) ||
                !String(creditCard.number || '').replace(/\D/g, '') ||
                !cleanPlainText(creditCard.expiryMonth) ||
                !cleanPlainText(creditCard.expiryYear) ||
                !cleanPlainText(creditCard.ccv)
            ) {
                return res.status(400).json({
                    error: 'Dados do cartão incompletos',
                    message: 'Informe todos os dados obrigatórios do cartão de crédito (nome, número, validade e CVV).'
                });
            }

            const holderPostalCode = creditCardHolderInfo?.postalCode
                ? String(creditCardHolderInfo.postalCode).replace(/\D/g, '')
                : '';
            const holderAddressNumber = cleanPlainText(creditCardHolderInfo?.addressNumber);
            const holderCpfCnpj = creditCardHolderInfo?.cpfCnpj
                ? String(creditCardHolderInfo.cpfCnpj).replace(/\D/g, '')
                : (finalCpf || '');
            const holderPhone = creditCardHolderInfo?.phone
                ? String(creditCardHolderInfo.phone).replace(/\D/g, '')
                : (finalPhone || '');

            if (!holderPostalCode || holderPostalCode.length < 8 || !holderAddressNumber) {
                return res.status(400).json({
                    error: 'Endereço do titular obrigatório',
                    message: 'CEP (postalCode) e número do endereço (addressNumber) do titular do cartão são obrigatórios.'
                });
            }

            if (!holderCpfCnpj || !validateCPF(holderCpfCnpj)) {
                return res.status(400).json({
                    error: 'CPF do titular inválido',
                    message: 'Informe um CPF válido do titular do cartão.'
                });
            }

            if (!holderPhone || holderPhone.length < 10) {
                return res.status(400).json({
                    error: 'Telefone do titular obrigatório',
                    message: 'Informe um telefone válido com DDD para o titular do cartão.'
                });
            }

            finalHolderInfo = {
                ...creditCardHolderInfo,
                name: cleanPlainText(creditCardHolderInfo?.name) || finalName,
                email: (creditCardHolderInfo?.email ? String(creditCardHolderInfo.email).trim().toLowerCase() : '') || finalEmail,
                cpfCnpj: holderCpfCnpj,
                postalCode: holderPostalCode,
                addressNumber: holderAddressNumber,
                phone: holderPhone,
            };
        }

        // Criar usuário anônimo somente após validações básicas passarem
        if (!user) {
            const defaultRole = await prisma.role.findUnique({ where: { name: 'User' } });
            const dummyHash = await bcrypt.hash(generateUlid(), 10);
            user = await prisma.user.create({
                data: {
                    id: generateUlid(),
                    name: finalName,
                    email: finalEmail,
                    passwordHash: dummyHash,
                    cpf: finalCpf,
                    phone: finalPhone,
                    roleId: defaultRole?.id,
                    planId: null,
                    subscriptionStatus: 'PENDING',
                },
                include: { plan: true }
            });
        }

        userId = user.id;

        const issueAnonymousToken = () =>
            isAnonymous
                ? jwt.sign({ id: user!.id, email: user!.email }, JWT_SECRET, { expiresIn: '7d' })
                : undefined;

        // 1. Criar/Obter Cliente no Asaas
        const customer = await asaasService.getOrCreateCustomer({
            name: finalName,
            email: finalEmail,
            cpfCnpj: finalCpf || undefined,
            phone: finalPhone || undefined
        });

        // Atualizar dados cadastrais do usuário no banco MySQL (sem alterar planId / subscriptionStatus ainda)
        await prisma.user.update({
            where: { id: userId },
            data: {
                name: finalName,
                email: finalEmail,
                cpf: finalCpf,
                phone: finalPhone,
                asaasCustomerId: customer.id
            }
        });

        // 2. Definir valor e ciclo
        const isAnual = String(billingCycle).toLowerCase() === 'anual';
        const cycleTag: 'mensal' | 'anual' = isAnual ? 'anual' : 'mensal';
        const value = isAnual ? plan.priceAnual : plan.priceMensal;
        const cycle = isAnual ? 'YEARLY' : 'MONTHLY';

        if (value <= 0) {
            // Plano Gratuito / Free
            await prisma.user.update({
                where: { id: userId },
                data: {
                    planId: plan.id,
                    billingCycle: 'mensal',
                    subscriptionStatus: 'ACTIVE',
                    asaasSubscriptionId: null
                }
            });

            return res.json({
                message: 'Plano gratuito ativado com sucesso',
                plan,
                subscriptionStatus: 'ACTIVE',
                isPaid: true,
                token: issueAnonymousToken(),
            });
        }

        // P0-2: Evitar conflito Pix→Cartão e cobrança dupla cancelando assinatura pendente anterior
        if (user.asaasSubscriptionId && user.subscriptionStatus === 'PENDING') {
            try {
                await asaasService.cancelSubscription(user.asaasSubscriptionId);
            } catch (cancelErr: any) {
                console.warn(
                    '[PaymentController] Não foi possível cancelar assinatura pendente anterior:',
                    cancelErr?.message
                );
            }
        }

        // 3. Criar cobrança/assinatura no Asaas codificando plano e ciclo na descrição
        const description = `Assinatura Plano ${plan.name} (${isAnual ? 'Anual' : 'Mensal'}) - Runa [plan:${plan.id}|cycle:${cycleTag}]`;

        let subscriptionId: string | null = null;
        let initialPayment: AsaasPaymentResponse | null = null;

        if (billingType === 'CREDIT_CARD' && isAnual && installments > 1) {
            // P0-7: Parcelamento real no Asaas via cobrança parcelada
            const installmentValue = Number((value / installments).toFixed(2));
            initialPayment = await asaasService.createOneTimePayment({
                customerId: customer.id,
                billingType: 'CREDIT_CARD',
                value,
                installmentCount: installments,
                installmentValue,
                description,
                creditCard,
                creditCardHolderInfo: finalHolderInfo,
            });
            subscriptionId = initialPayment.subscription || null;
        } else {
            const subscription = await asaasService.createSubscription({
                customerId: customer.id,
                billingType,
                value,
                cycle,
                description,
                creditCard,
                creditCardHolderInfo: finalHolderInfo
            });
            subscriptionId = subscription.id;

            // 4. Buscar cobrança gerada para a assinatura inicial
            const payments = await asaasService.getSubscriptionPayments(subscription.id);
            initialPayment = payments.length > 0 ? payments[0] : null;
        }

        let pixQrCode = null;
        if (billingType === 'PIX' && initialPayment) {
            try {
                pixQrCode = await asaasService.getPaymentPixQrCode(initialPayment.id);
            } catch (err) {
                console.error('[PaymentController] Erro ao gerar QR Code Pix:', err);
            }
        }

        const currentPaymentStatus = initialPayment?.status || 'PENDING';
        const isImmediatePaid = billingType === 'CREDIT_CARD' && isPaidStatus(currentPaymentStatus);

        // 5. Registrar transação localmente
        if (initialPayment) {
            await prisma.paymentTransaction.upsert({
                where: { asaasPaymentId: initialPayment.id },
                update: {
                    status: isImmediatePaid ? 'RECEIVED' : currentPaymentStatus,
                    pixQrCodeUrl: pixQrCode?.encodedImage || null,
                    pixCopyPaste: pixQrCode?.payload || null,
                    description,
                },
                create: {
                    id: generateUlid(),
                    userId,
                    asaasPaymentId: initialPayment.id,
                    asaasSubscriptionId: subscriptionId,
                    value: initialPayment.value ?? value,
                    netValue: initialPayment.netValue || null,
                    billingType: initialPayment.billingType || billingType,
                    status: isImmediatePaid ? 'RECEIVED' : currentPaymentStatus,
                    pixQrCodeUrl: pixQrCode?.encodedImage || null,
                    pixCopyPaste: pixQrCode?.payload || null,
                    bankSlipUrl: initialPayment.bankSlipUrl || null,
                    invoiceUrl: initialPayment.invoiceUrl || null,
                    description,
                    dueDate: initialPayment.dueDate ? new Date(initialPayment.dueDate) : null,
                    paymentDate: isImmediatePaid
                        ? (initialPayment.paymentDate ? new Date(initialPayment.paymentDate) : new Date())
                        : null,
                }
            });
        }

        // 6. Atualizar status do usuário com segurança (P0-4: nunca ativar plano antes da confirmação real)
        if (isImmediatePaid) {
            await activateUserSubscriptionFromPayment({
                userId,
                description,
                paymentDate: initialPayment?.paymentDate ? new Date(initialPayment.paymentDate) : new Date(),
                asaasSubscriptionId: subscriptionId,
                explicitPlanId: plan.id,
                explicitCycle: cycleTag,
            });
        } else if (user.subscriptionStatus !== 'ACTIVE') {
            // Se ainda não possui plano ativo, marca como PENDING e registra a nova assinatura sem atribuir planId pago
            await prisma.user.update({
                where: { id: userId },
                data: {
                    asaasSubscriptionId: subscriptionId,
                    subscriptionStatus: 'PENDING'
                }
            });
        }
        // Se user.subscriptionStatus === 'ACTIVE' e a nova cobrança ainda está PENDING,
        // mantém o plano atual ativo intacto até confirmação real via webhook/polling.

        const userToken = issueAnonymousToken();

        return res.json({
            message: isImmediatePaid
                ? 'Pagamento aprovado e plano ativado com sucesso'
                : 'Assinatura e cobrança geradas com sucesso',
            subscriptionId,
            paymentId: initialPayment?.id || null,
            billingType,
            status: currentPaymentStatus,
            isPaid: isImmediatePaid,
            installments: billingType === 'CREDIT_CARD' && isAnual ? installments : 1,
            token: userToken,
            user: {
                id: user.id,
                email: finalEmail,
                name: finalName
            },
            pixQrCode: pixQrCode ? {
                encodedImage: pixQrCode.encodedImage,
                payload: pixQrCode.payload,
                expirationDate: pixQrCode.expirationDate
            } : null,
            bankSlipUrl: initialPayment?.bankSlipUrl || null,
            invoiceUrl: initialPayment?.invoiceUrl || null
        });
    } catch (error: any) {
        console.error('[PaymentController] Erro no checkout:', error);
        return res.status(500).json({
            error: 'Erro ao processar cobrança/assinatura',
            message: error.message
        });
    }
};

/**
 * Polling Endpoint: Retorna o status de um pagamento e atualiza o banco local se necessário.
 * Rota: GET /api/payments/:id/status
 */
export const getPaymentStatus = async (req: Request, res: Response) => {
    try {
        const paymentId = String(req.params.id);
        const reqUser = (req as any).user;
        const userId = reqUser?.id;

        if (!paymentId || !/^[a-zA-Z0-9_-]{4,80}$/.test(paymentId)) {
            return res.status(400).json({ error: 'ID de pagamento inválido' });
        }

        if (!userId) {
            return res.status(401).json({ error: 'Não autenticado', message: 'Acesso negado. Por favor, faça login.' });
        }

        // 1. Buscar transação local no MySQL (nunca consulta Asaas sem transação registrada)
        const transaction = await prisma.paymentTransaction.findUnique({
            where: { asaasPaymentId: paymentId }
        });

        if (!transaction) {
            return res.status(404).json({
                error: 'Transação não encontrada',
                message: 'Pagamento não localizado para sua conta.'
            });
        }

        // Validação estrita de IDOR: a transação DEVE pertencer ao usuário autenticado ou a um administrador verificado no banco
        if (transaction.userId !== userId) {
            const requester = await prisma.user.findUnique({
                where: { id: userId },
                include: { role: true }
            });
            if (!isAdminUser(requester)) {
                return res.status(403).json({
                    error: 'Acesso negado',
                    message: 'Você não possui permissão para consultar os dados desta transação.'
                });
            }
        }

        // 2. Se o status local ainda é PENDING, consultar API do Asaas
        let currentStatus = transaction.status || 'PENDING';
        let paymentDetails: any = null;

        if (currentStatus === 'PENDING') {
            try {
                paymentDetails = await asaasService.getPaymentDetails(paymentId);
                currentStatus = paymentDetails.status;

                // Se o status mudou para pago (RECEIVED, CONFIRMED ou RECEIVED_IN_CASH)
                if (isPaidStatus(currentStatus)) {
                    const paymentDate = paymentDetails.paymentDate ? new Date(paymentDetails.paymentDate) : new Date();

                    await prisma.paymentTransaction.update({
                        where: { id: transaction.id },
                        data: {
                            status: 'RECEIVED',
                            netValue: paymentDetails.netValue || null,
                            paymentDate
                        }
                    });

                    const effectiveDescription = transaction.description || paymentDetails?.description;
                    const effectiveSubId =
                        transaction.asaasSubscriptionId ?? paymentDetails?.subscription ?? undefined;

                    await activateUserSubscriptionFromPayment({
                        userId: transaction.userId,
                        description: effectiveDescription,
                        paymentDate,
                        asaasSubscriptionId: effectiveSubId,
                    });
                }
            } catch (err: any) {
                console.warn(`[PaymentController] Polling no Asaas falhou para ${paymentId}:`, err.message);
            }
        }

        const isPaid = isPaidStatus(currentStatus);

        return res.json({
            id: paymentId,
            status: currentStatus,
            isPaid,
            paymentDate: paymentDetails?.paymentDate || transaction?.paymentDate || null,
            pixQrCodeUrl: transaction?.pixQrCodeUrl || null,
            pixCopyPaste: transaction?.pixCopyPaste || null,
        });
    } catch (error: any) {
        console.error('[PaymentController] Erro no polling de pagamento:', error);
        return res.status(500).json({ error: 'Erro ao verificar status do pagamento' });
    }
};

/**
 * Obtém o status completo da assinatura do usuário autenticado.
 */
export const getSubscriptionStatus = async (req: Request, res: Response) => {
    try {
        const userId = (req as any).user?.id;
        const user = await prisma.user.findUnique({
            where: { id: userId },
            include: {
                plan: true,
                paymentTransactions: {
                    orderBy: { createdAt: 'desc' },
                    take: 5
                }
            }
        });

        if (!user) {
            return res.status(404).json({ error: 'Usuário não encontrado' });
        }

        return res.json({
            plan: user.plan,
            billingCycle: user.billingCycle,
            subscriptionStatus: user.subscriptionStatus,
            subscriptionDueDate: user.subscriptionDueDate,
            asaasSubscriptionId: user.asaasSubscriptionId,
            recentPayments: user.paymentTransactions
        });
    } catch (error: any) {
        console.error('[PaymentController] Erro ao buscar status:', error);
        return res.status(500).json({ error: 'Erro ao buscar detalhes da assinatura' });
    }
};

/**
 * Cancela a assinatura do usuário.
 */
export const cancelUserSubscription = async (req: Request, res: Response) => {
    try {
        const userId = (req as any).user?.id;
        const user = await prisma.user.findUnique({ where: { id: userId } });

        if (!user || !user.asaasSubscriptionId) {
            return res.status(400).json({ error: 'Nenhuma assinatura ativa encontrada para cancelamento' });
        }

        await asaasService.cancelSubscription(user.asaasSubscriptionId);

        await prisma.user.update({
            where: { id: userId },
            data: {
                subscriptionStatus: 'CANCELED'
            }
        });

        return res.json({ message: 'Assinatura cancelada com sucesso' });
    } catch (error: any) {
        console.error('[PaymentController] Erro ao cancelar assinatura:', error);
        return res.status(500).json({
            error: 'Erro ao cancelar assinatura',
            message: process.env.NODE_ENV === 'production'
                ? 'Não foi possível cancelar a assinatura no momento.'
                : error.message
        });
    }
};

/**
 * Webhook Asaas: Recebe notificações de eventos de pagamento (PAYMENT_RECEIVED, PAYMENT_CONFIRMED, etc.)
 * Rotas: POST /api/webhooks/asaas ou POST /api/payments/webhook
 */
export const handleWebhook = async (req: Request, res: Response) => {
    try {
        const rawToken = req.headers['asaas-access-token'];
        const webhookToken = Array.isArray(rawToken) ? rawToken[0] : rawToken;
        const configuredToken = process.env.ASAAS_WEBHOOK_TOKEN;

        // 1. Verificação de Token/Segurança (Fail-Secure + tempo constante)
        const isTokenValid = (() => {
            if (!configuredToken || !webhookToken) return false;
            const expectedDigest = crypto.createHash('sha256').update(configuredToken).digest();
            const receivedDigest = crypto.createHash('sha256').update(webhookToken).digest();
            return crypto.timingSafeEqual(expectedDigest, receivedDigest);
        })();

        if (!isTokenValid) {
            console.warn('[Webhook Asaas] Token de acesso ausente, inválido ou não configurado no servidor');
            return res.status(401).json({ error: 'Token de webhook inválido ou não configurado' });
        }

        const { event, payment } = req.body;
        console.log(`[Webhook Asaas] Evento recebido: ${event}`, payment?.id);

        if (!payment || !payment.id) {
            return res.status(200).json({ received: true });
        }

        // 2. Buscar transação e usuário vinculados
        const transaction = await prisma.paymentTransaction.findUnique({
            where: { asaasPaymentId: payment.id }
        });

        let user = null;
        if (transaction) {
            user = await prisma.user.findUnique({ where: { id: transaction.userId } });
        } else if (payment.customer) {
            user = await prisma.user.findUnique({ where: { asaasCustomerId: payment.customer } });
        }

        // 3. Idempotência: Se o evento é de confirmação e a transação já foi processada como RECEIVED, ignore o reprocessamento.
        if ((event === 'PAYMENT_RECEIVED' || event === 'PAYMENT_CONFIRMED') && transaction?.status === 'RECEIVED') {
            console.log(`[Webhook Asaas] Pagamento ${payment.id} já processado anteriormente (Idempotente).`);
            return res.status(200).json({ received: true, idempotent: true });
        }

        // 4. Processamento dos Eventos
        if (event === 'PAYMENT_RECEIVED' || event === 'PAYMENT_CONFIRMED') {
            const paymentDate = payment.paymentDate ? new Date(payment.paymentDate) : new Date();
            const effectiveDescription = transaction?.description || payment.description;
            const effectiveSubId =
                transaction?.asaasSubscriptionId ?? payment.subscription ?? undefined;

            if (user) {
                await activateUserSubscriptionFromPayment({
                    userId: user.id,
                    description: effectiveDescription,
                    paymentDate,
                    asaasSubscriptionId: effectiveSubId,
                });

                // Conversão server-side Meta CAPI (deduplicada por payment.id; não bloqueia webhook)
                sendMetaPurchaseEvent({
                    eventId: payment.id,
                    email: user.email,
                    phone: user.phone,
                    value: Number(payment.value || 0),
                    currency: 'BRL',
                    contentName: effectiveDescription || 'Assinatura Runa',
                }).catch(() => {});
            }

            if (transaction) {
                await prisma.paymentTransaction.update({
                    where: { id: transaction.id },
                    data: {
                        status: 'RECEIVED',
                        netValue: payment.netValue || null,
                        paymentDate
                    }
                });
            } else if (user) {
                await prisma.paymentTransaction.create({
                    data: {
                        id: generateUlid(),
                        userId: user.id,
                        asaasPaymentId: payment.id,
                        asaasSubscriptionId: payment.subscription || null,
                        value: payment.value,
                        netValue: payment.netValue || null,
                        billingType: payment.billingType,
                        status: 'RECEIVED',
                        description: payment.description || 'Cobrança confirmada via Asaas',
                        paymentDate
                    }
                });
            }
        } else if (event === 'PAYMENT_OVERDUE') {
            if (user) {
                const matchesCurrentSub =
                    !user.asaasSubscriptionId ||
                    !payment.subscription ||
                    user.asaasSubscriptionId === payment.subscription ||
                    transaction?.asaasSubscriptionId === user.asaasSubscriptionId;
                if (matchesCurrentSub) {
                    await prisma.user.update({
                        where: { id: user.id },
                        data: { subscriptionStatus: 'OVERDUE' }
                    });
                }
            }

            if (transaction) {
                await prisma.paymentTransaction.update({
                    where: { id: transaction.id },
                    data: { status: 'OVERDUE' }
                });
            }
        } else if (
            event === 'PAYMENT_REFUNDED' ||
            event === 'PAYMENT_CHARGEBACK_REQUESTED' ||
            event === 'PAYMENT_DELETED'
        ) {
            const txStatus =
                event === 'PAYMENT_REFUNDED'
                    ? 'REFUNDED'
                    : event === 'PAYMENT_CHARGEBACK_REQUESTED'
                        ? 'CHARGEBACK_REQUESTED'
                        : 'CANCELED';

            if (transaction) {
                await prisma.paymentTransaction.update({
                    where: { id: transaction.id },
                    data: { status: txStatus }
                });
            }

            if (user) {
                const paymentSubId = payment.subscription || transaction?.asaasSubscriptionId || null;
                const matchesCurrentSub =
                    !user.asaasSubscriptionId ||
                    !paymentSubId ||
                    user.asaasSubscriptionId === paymentSubId;

                if (matchesCurrentSub) {
                    await prisma.user.update({
                        where: { id: user.id },
                        data: {
                            subscriptionStatus: event === 'PAYMENT_REFUNDED' ? 'REFUNDED' : 'CANCELED'
                        }
                    });
                }
            }
        }

        return res.status(200).json({ received: true });
    } catch (error: any) {
        console.error('[PaymentController] Erro ao processar webhook:', error);
        return res.status(500).json({ error: 'Erro interno ao processar webhook' });
    }
};
