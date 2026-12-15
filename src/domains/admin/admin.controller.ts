import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { prisma } from '../../shared/prisma.js';
import { generateUlid } from '../../shared/ulid.js';
import { validateEmail } from '../../shared/validators.js';
import { isAdminUser } from '../payments/planLimits.js';

function toDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/* ════════════════════════════════════════════════════════════════════
   PLANS CONTROLLER (ADMIN)
════════════════════════════════════════════════════════════════════ */

export async function getAdminPlans(req: Request, res: Response) {
  try {
    const plans = await prisma.plan.findMany({
      include: {
        _count: {
          select: { users: true },
        },
      },
      orderBy: { priceMensal: 'asc' },
    });

    res.json(plans);
  } catch (error) {
    console.error('[Admin getAdminPlans Error]', error);
    res.status(500).json({ error: 'Erro interno ao buscar planos.' });
  }
}

/* ════════════════════════════════════════════════════════════════════
   ROLES (PERFIS) CONTROLLER
════════════════════════════════════════════════════════════════════ */

export async function getRoles(req: Request, res: Response) {
  try {
    const roles = await prisma.role.findMany({
      include: {
        _count: {
          select: { users: true },
        },
        rolePermissions: {
          include: {
            permission: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    const formatted = roles.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      isSystem: r.isSystem,
      userCount: r._count.users,
      permissions: r.rolePermissions.map((rp) => ({
        permissionId: rp.permissionId,
        subject: rp.permission.subject,
        name: rp.permission.name,
        actions: rp.actions,
      })),
    }));

    res.json(formatted);
  } catch (error) {
    console.error('[Admin getRoles Error]', error);
    res.status(500).json({ error: 'Erro interno ao buscar perfis.' });
  }
}

export async function createRole(req: Request, res: Response) {
  try {
    const { name, description, permissions } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'O nome do perfil é obrigatório.' });
    }

    const existing = await prisma.role.findUnique({ where: { name } });
    if (existing) {
      return res.status(409).json({ error: 'Já existe um perfil com este nome.' });
    }

    const roleId = generateUlid();

    const role = await prisma.role.create({
      data: {
        id: roleId,
        name,
        description: description || '',
        isSystem: false,
      },
    });

    if (Array.isArray(permissions)) {
      for (const p of permissions) {
        if (p.permissionId && Array.isArray(p.actions) && p.actions.length > 0) {
          await prisma.rolePermission.create({
            data: {
              id: generateUlid(),
              roleId: role.id,
              permissionId: p.permissionId,
              actions: p.actions,
            },
          });
        }
      }
    }

    res.status(201).json({ message: 'Perfil criado com sucesso.', role });
  } catch (error) {
    console.error('[Admin createRole Error]', error);
    res.status(500).json({ error: 'Erro interno ao criar perfil.' });
  }
}

export async function updateRole(req: Request, res: Response) {
  try {
    if (!isAdminUser((req as any).userFull)) {
      return res.status(403).json({
        error: 'Acesso restrito',
        message: 'Apenas administradores do sistema podem alterar perfis de acesso.',
      });
    }

    const id = req.params.id as string;
    const { name, description, permissions } = req.body;

    const existing = await prisma.role.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: 'Perfil não encontrado.' });
    }

    if (existing.isSystem) {
      return res.status(403).json({
        error: 'Operação não permitida',
        message: 'Perfis nativos do sistema não podem ser modificados.',
      });
    }

    const updatedRole = await prisma.role.update({
      where: { id },
      data: {
        name: name !== undefined ? name : existing.name,
        description: description !== undefined ? description : existing.description,
      },
    });

    if (Array.isArray(permissions)) {
      await prisma.rolePermission.deleteMany({ where: { roleId: id } });

      for (const p of permissions) {
        if (p.permissionId && Array.isArray(p.actions) && p.actions.length > 0) {
          await prisma.rolePermission.create({
            data: {
              id: generateUlid(),
              roleId: id,
              permissionId: p.permissionId,
              actions: p.actions,
            },
          });
        }
      }
    }

    res.json({ message: 'Perfil atualizado com sucesso.', role: updatedRole });
  } catch (error) {
    console.error('[Admin updateRole Error]', error);
    res.status(500).json({ error: 'Erro interno ao atualizar perfil.' });
  }
}

export async function deleteRole(req: Request, res: Response) {
  try {
    const id = req.params.id as string;

    const role = await prisma.role.findUnique({ where: { id } });
    if (!role) {
      return res.status(404).json({ error: 'Perfil não encontrado.' });
    }

    if (role.isSystem) {
      return res.status(400).json({ error: 'Perfis do sistema não podem ser excluídos.' });
    }

    await prisma.role.delete({ where: { id } });

    res.json({ message: 'Perfil excluído com sucesso.' });
  } catch (error) {
    console.error('[Admin deleteRole Error]', error);
    res.status(500).json({ error: 'Erro interno ao excluir perfil.' });
  }
}

/* ════════════════════════════════════════════════════════════════════
   PERMISSIONS (SUBJECTS) CONTROLLER
════════════════════════════════════════════════════════════════════ */

export async function getPermissions(req: Request, res: Response) {
  try {
    const permissions = await prisma.permission.findMany({
      orderBy: { name: 'asc' },
    });
    res.json(permissions);
  } catch (error) {
    console.error('[Admin getPermissions Error]', error);
    res.status(500).json({ error: 'Erro interno ao buscar permissões.' });
  }
}

export async function createPermission(req: Request, res: Response) {
  try {
    const { name, subject, availableActions } = req.body;

    if (!name || !subject) {
      return res.status(400).json({ error: 'Nome e assunto (subject) são obrigatórios.' });
    }

    const existing = await prisma.permission.findUnique({ where: { subject } });
    if (existing) {
      return res.status(409).json({ error: 'Já existe uma permissão cadastrada com este assunto.' });
    }

    const permission = await prisma.permission.create({
      data: {
        id: generateUlid(),
        name,
        subject,
        availableActions: Array.isArray(availableActions) && availableActions.length > 0
          ? availableActions
          : ['read', 'list', 'create', 'edit', 'delete'],
      },
    });

    res.status(201).json({ message: 'Permissão criada com sucesso.', permission });
  } catch (error) {
    console.error('[Admin createPermission Error]', error);
    res.status(500).json({ error: 'Erro interno ao criar permissão.' });
  }
}

export async function updatePermission(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const { name, subject, availableActions } = req.body;

    const existing = await prisma.permission.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: 'Permissão não encontrada.' });
    }

    const updated = await prisma.permission.update({
      where: { id },
      data: {
        name: name !== undefined ? name : existing.name,
        subject: subject !== undefined ? subject : existing.subject,
        availableActions: Array.isArray(availableActions) ? availableActions : (existing.availableActions as any),
      },
    });

    res.json({ message: 'Permissão atualizada com sucesso.', permission: updated });
  } catch (error) {
    console.error('[Admin updatePermission Error]', error);
    res.status(500).json({ error: 'Erro interno ao atualizar permissão.' });
  }
}

export async function deletePermission(req: Request, res: Response) {
  try {
    const id = req.params.id as string;

    const existing = await prisma.permission.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: 'Permissão não encontrada.' });
    }

    await prisma.permission.delete({ where: { id } });

    res.json({ message: 'Permissão excluída com sucesso.' });
  } catch (error) {
    console.error('[Admin deletePermission Error]', error);
    res.status(500).json({ error: 'Erro interno ao excluir permissão.' });
  }
}

/* ════════════════════════════════════════════════════════════════════
   USERS & PROFILE MANAGEMENT CONTROLLER
════════════════════════════════════════════════════════════════════ */

export async function getAdminUsers(req: Request, res: Response) {
  try {
    const users = await prisma.user.findMany({
      include: {
        role: true,
        plan: true,
        _count: {
          select: { projects: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const formatted = users.map((u) => ({
      id: u.id,
      name: u.name || 'Sem nome',
      email: u.email,
      phone: u.phone || '',
      cpf: u.cpf || '',
      role: u.role ? u.role.name : 'User',
      roleId: u.roleId,
      plan: u.plan ? u.plan.name : 'Sem plano',
      planId: u.planId,
      subscriptionStatus: u.subscriptionStatus || 'INACTIVE',
      tokens: u.tokens,
      generationsThisMonth: u.generationsThisMonth,
      billingCycle: u.billingCycle || 'mensal',
      projectCount: u._count.projects,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    }));

    res.json(formatted);
  } catch (error) {
    console.error('[Admin getAdminUsers Error]', error);
    res.status(500).json({ error: 'Erro interno ao buscar usuários.' });
  }
}

export async function getAdminUserById(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const user = await prisma.user.findUnique({
      where: { id },
      include: {
        role: true,
        plan: true,
        projects: {
          select: {
            id: true,
            name: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: { updatedAt: 'desc' },
        },
        tokenTransactions: {
          take: 10,
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!user) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    res.json({
      id: user.id,
      name: user.name || 'Sem nome',
      email: user.email,
      phone: user.phone || '',
      cpf: user.cpf || '',
      role: user.role ? user.role.name : 'User',
      roleId: user.roleId,
      plan: user.plan ? user.plan.name : 'Sem plano',
      planId: user.planId,
      subscriptionStatus: user.subscriptionStatus || 'INACTIVE',
      tokens: user.tokens,
      generationsThisMonth: user.generationsThisMonth,
      billingCycle: user.billingCycle || 'mensal',
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      projects: user.projects,
      tokenTransactions: user.tokenTransactions,
    });
  } catch (error) {
    console.error('[Admin getAdminUserById Error]', error);
    res.status(500).json({ error: 'Erro interno ao carregar perfil do usuário.' });
  }
}

export async function createAdminUser(req: Request, res: Response) {
  try {
    if (!isAdminUser((req as any).userFull)) {
      return res.status(403).json({
        error: 'Acesso restrito',
        message: 'Apenas administradores do sistema podem criar usuários diretamente.',
      });
    }

    const {
      name,
      email,
      password,
      phone,
      cpf,
      roleId,
      planId,
      tokens,
      billingCycle,
      subscriptionStatus,
    } = req.body || {};

    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanPassword = typeof password === 'string' ? password : '';

    if (!cleanName || cleanName.length < 2) {
      return res.status(400).json({ error: 'Informe o nome completo do usuário.' });
    }
    if (!cleanEmail || !validateEmail(cleanEmail)) {
      return res.status(400).json({ error: 'Informe um e-mail válido.' });
    }
    if (!cleanPassword || cleanPassword.length < 6) {
      return res.status(400).json({ error: 'A senha inicial deve ter no mínimo 6 caracteres.' });
    }

    const existing = await prisma.user.findUnique({ where: { email: cleanEmail } });
    if (existing) {
      return res.status(409).json({ error: 'Já existe um usuário cadastrado com este e-mail.' });
    }

    let resolvedRoleId: string | null = typeof roleId === 'string' && roleId.trim() ? roleId.trim() : null;
    if (!resolvedRoleId) {
      const defaultRole = await prisma.role.findFirst({
        where: { isSystem: false },
        orderBy: { createdAt: 'asc' },
      });
      resolvedRoleId = defaultRole?.id || null;
    }

    const resolvedPlanId: string | null = typeof planId === 'string' && planId.trim() ? planId.trim() : null;
    const allowedStatuses = new Set(['ACTIVE', 'INACTIVE', 'PENDING', 'OVERDUE', 'CANCELLED']);
    const resolvedStatus =
      typeof subscriptionStatus === 'string' && allowedStatuses.has(subscriptionStatus.toUpperCase())
        ? subscriptionStatus.toUpperCase()
        : resolvedPlanId
        ? 'ACTIVE'
        : 'INACTIVE';

    const passwordHash = await bcrypt.hash(cleanPassword, 10);

    const created = await prisma.user.create({
      data: {
        id: generateUlid(),
        name: cleanName,
        email: cleanEmail,
        passwordHash,
        phone: typeof phone === 'string' && phone.trim() ? phone.trim() : null,
        cpf: typeof cpf === 'string' && cpf.trim() ? cpf.trim() : null,
        roleId: resolvedRoleId,
        planId: resolvedPlanId,
        subscriptionStatus: resolvedStatus,
        tokens: Number.isFinite(Number(tokens)) ? Number(tokens) : 40,
        billingCycle: billingCycle === 'anual' ? 'anual' : 'mensal',
      },
      include: {
        role: true,
        plan: true,
      },
    });

    const { passwordHash: _omitPassword, whatsappApiKey: _omitWaKey, ...safeUser } = created;
    res.status(201).json({
      message: 'Usuário criado com sucesso.',
      user: safeUser,
    });
  } catch (error) {
    console.error('[Admin createAdminUser Error]', error);
    res.status(500).json({ error: 'Erro interno ao criar usuário.' });
  }
}

export async function updateUserRoleAndPlan(req: Request, res: Response) {
  try {
    if (!isAdminUser((req as any).userFull)) {
      return res.status(403).json({
        error: 'Acesso restrito',
        message: 'Apenas administradores do sistema podem alterar dados, cargos ou planos de usuários.',
      });
    }

    const id = req.params.id as string;
    const { name, email, phone, cpf, roleId, planId, tokens, billingCycle, subscriptionStatus } = req.body;

    const user = await prisma.user.findUnique({
      where: { id },
      include: { role: true },
    });
    if (!user) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    const requesterIsSystemAdmin = Boolean((req as any).userFull?.role?.isSystem);
    if (user.role?.isSystem && !requesterIsSystemAdmin) {
      return res.status(403).json({
        error: 'Operação não permitida',
        message: 'Apenas um administrador de sistema pode editar outra conta nativa do sistema.',
      });
    }

    if (roleId !== undefined && roleId !== user.roleId) {
      const targetRole = await prisma.role.findUnique({ where: { id: String(roleId) } });
      if (!targetRole) {
        return res.status(400).json({ error: 'Cargo informado não encontrado.' });
      }
      if (targetRole.isSystem && !requesterIsSystemAdmin) {
        return res.status(403).json({
          error: 'Operação não permitida',
          message: 'Apenas um administrador de sistema pode atribuir um cargo nativo do sistema.',
        });
      }
    }

    let normalizedEmail = user.email;
    if (email !== undefined) {
      normalizedEmail = String(email).trim().toLowerCase();
      if (!validateEmail(normalizedEmail)) {
        return res.status(400).json({ error: 'E-mail inválido.' });
      }
    }

    let safeTokens = user.tokens;
    if (tokens !== undefined) {
      const parsedTokens = Number(tokens);
      if (!Number.isFinite(parsedTokens) || parsedTokens < 0) {
        return res.status(400).json({ error: 'Quantidade de tokens inválida.' });
      }
      safeTokens = Math.floor(parsedTokens);
    }

    const allowedStatuses = new Set(['ACTIVE', 'INACTIVE', 'OVERDUE', 'CANCELED', 'PENDING']);
    let safeStatus = user.subscriptionStatus;
    if (subscriptionStatus !== undefined) {
      const normalizedStatus = String(subscriptionStatus).trim().toUpperCase();
      if (!allowedStatuses.has(normalizedStatus)) {
        return res.status(400).json({ error: 'Status de assinatura inválido.' });
      }
      safeStatus = normalizedStatus;
    }

    const updated = await prisma.user.update({
      where: { id },
      data: {
        name: name !== undefined ? name : user.name,
        email: normalizedEmail,
        phone: phone !== undefined ? phone : user.phone,
        cpf: cpf !== undefined ? cpf : user.cpf,
        roleId: roleId !== undefined ? roleId : user.roleId,
        planId: planId !== undefined ? planId : user.planId,
        subscriptionStatus: safeStatus,
        tokens: safeTokens,
        billingCycle: billingCycle !== undefined ? (billingCycle === 'anual' ? 'anual' : 'mensal') : user.billingCycle,
      },
      include: {
        role: true,
        plan: true,
      },
    });

    const { passwordHash: _omitPassword, whatsappApiKey: _omitWaKey, ...safeUpdated } = updated;
    res.json({ message: 'Dados do usuário atualizados com sucesso.', user: safeUpdated });
  } catch (error) {
    console.error('[Admin updateUserRoleAndPlan Error]', error);
    res.status(500).json({ error: 'Erro interno ao atualizar usuário.' });
  }
}

export async function deleteAdminUser(req: Request, res: Response) {
  try {
    if (!isAdminUser((req as any).userFull)) {
      return res.status(403).json({
        error: 'Acesso restrito',
        message: 'Apenas administradores do sistema podem excluir usuários.',
      });
    }

    const id = req.params.id as string;
    const requesterId = (req as any).user?.id ? String((req as any).user.id) : '';

    if (!id) {
      return res.status(400).json({ error: 'ID do usuário inválido.' });
    }

    if (requesterId && requesterId === id) {
      return res.status(400).json({
        error: 'Operação não permitida',
        message: 'Você não pode excluir a sua própria conta de administrador.',
      });
    }

    const target = await prisma.user.findUnique({
      where: { id },
      include: { role: true },
    });

    if (!target) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    if (target.role?.isSystem) {
      return res.status(403).json({
        error: 'Operação protegida',
        message: 'Não é permitido excluir outra conta de administrador do sistema.',
      });
    }

    await prisma.user.delete({ where: { id } });

    res.json({ message: 'Usuário excluído com sucesso.' });
  } catch (error) {
    console.error('[Admin deleteAdminUser Error]', error);
    res.status(500).json({ error: 'Erro interno ao excluir usuário.' });
  }
}

/* ════════════════════════════════════════════════════════════════════
   EXECUTIVE ANALYTICS DASHBOARD CONTROLLER
════════════════════════════════════════════════════════════════════ */

export async function getAnalytics(req: Request, res: Response) {
  try {
    const period = (req.query.period as string) || '30d';

    let days = 30;
    if (period === '7d') days = 7;
    else if (period === '90d') days = 90;
    else if (period === '1a') days = 365;

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startDate = new Date(startOfToday);
    startDate.setDate(startDate.getDate() - (days - 1));

    const [
      totalUsers,
      totalProjects,
      newUsersToday,
      usersWithPlan,
      roles,
      plans,
      recentUsers,
      topProjectsUsers,
      projectsInPeriod,
      usersInPeriod,
      paymentsInPeriod,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.project.count(),
      prisma.user.count({ where: { createdAt: { gte: startOfToday } } }),
      prisma.user.findMany({
        include: { plan: true, role: true, _count: { select: { projects: true } } },
      }),
      prisma.role.findMany({ include: { _count: { select: { users: true } } } }),
      prisma.plan.findMany({ include: { _count: { select: { users: true } } } }),
      prisma.user.findMany({
        take: 10,
        orderBy: { createdAt: 'desc' },
        select: { id: true, name: true, email: true, createdAt: true },
      }),
      prisma.user.findMany({
        take: 5,
        include: { _count: { select: { projects: true } }, plan: true, role: true },
        orderBy: { projects: { _count: 'desc' } },
      }),
      prisma.project.findMany({
        where: { createdAt: { gte: startDate } },
        select: { createdAt: true },
      }),
      prisma.user.findMany({
        where: { createdAt: { gte: startDate } },
        select: { createdAt: true },
      }),
      prisma.paymentTransaction.findMany({
        where: {
          status: 'RECEIVED',
          OR: [
            { paymentDate: { gte: startDate } },
            { paymentDate: null, createdAt: { gte: startDate } },
          ],
        },
        select: { value: true, paymentDate: true, createdAt: true },
      }),
    ]);

    // Total AI Generations and Real MRR calculation (apenas assinantes ACTIVE, excluindo admins)
    let totalGenerations = 0;
    let totalTokensLeft = 0;
    let estimatedMRR = 0;
    let activePaidUsersCount = 0;
    let alertUsersCount = 0;

    usersWithPlan.forEach((u) => {
      totalGenerations += u.generationsThisMonth;
      totalTokensLeft += u.tokens;

      const isAdmin = isAdminUser(u);
      const isPaidActive = u.subscriptionStatus === 'ACTIVE' && Boolean(u.plan) && !isAdmin;

      if (isPaidActive && u.plan) {
        activePaidUsersCount++;
        const price = u.billingCycle === 'anual' ? u.plan.priceAnual / 12 : u.plan.priceMensal;
        estimatedMRR += price;

        if (u.plan.maxGenerationsPerMonth > 0 && u.generationsThisMonth >= u.plan.maxGenerationsPerMonth * 0.9) {
          alertUsersCount++;
        }
      }

      if (u.tokens <= 5) {
        alertUsersCount++;
      }
    });

    // Agrupar eventos reais por dia (YYYY-MM-DD)
    const projectsByDay = new Map<string, number>();
    for (const p of projectsInPeriod) {
      const key = toDayKey(new Date(p.createdAt));
      projectsByDay.set(key, (projectsByDay.get(key) || 0) + 1);
    }

    const usersByDay = new Map<string, number>();
    for (const u of usersInPeriod) {
      const key = toDayKey(new Date(u.createdAt));
      usersByDay.set(key, (usersByDay.get(key) || 0) + 1);
    }

    const revenueByDay = new Map<string, number>();
    for (const tx of paymentsInPeriod) {
      const txDate = tx.paymentDate ? new Date(tx.paymentDate) : new Date(tx.createdAt);
      const key = toDayKey(txDate);
      revenueByDay.set(key, (revenueByDay.get(key) || 0) + Number(tx.value || 0));
    }

    // Série temporal 100% real a partir do banco de dados
    const timeSeriesData: Array<{ date: string; generations: number; revenue: number; newUsers: number }> = [];

    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(startOfToday);
      d.setDate(d.getDate() - i);
      const dayKey = toDayKey(d);
      const dateStr = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

      timeSeriesData.push({
        date: dateStr,
        generations: projectsByDay.get(dayKey) || 0,
        revenue: Number((revenueByDay.get(dayKey) || 0).toFixed(2)),
        newUsers: usersByDay.get(dayKey) || 0,
      });
    }

    const todayKey = toDayKey(startOfToday);

    // Role Distribution (Donut Chart)
    const roleDistribution = roles.map((r) => ({
      name: r.name,
      count: r._count.users,
      percentage: totalUsers > 0 ? Math.round((r._count.users / totalUsers) * 100) : 0,
    }));

    // Plan Distribution (Donut Chart)
    const planDistribution = plans.map((p) => ({
      name: p.name,
      count: p._count.users,
      percentage: totalUsers > 0 ? Math.round((p._count.users / totalUsers) * 100) : 0,
    }));

    // Top Rankings
    const topUsers = topProjectsUsers.map((u) => ({
      id: u.id,
      name: u.name || 'Sem nome',
      email: u.email,
      role: u.role?.name || 'User',
      plan: u.plan?.name || 'Sem plano',
      projectsCount: u._count.projects,
      generationsThisMonth: u.generationsThisMonth,
    }));

    res.json({
      period,
      kpis: {
        totalUsers,
        totalProjects,
        totalGenerations,
        estimatedMRR: Math.round(estimatedMRR),
        totalTokensLeft,
      },
      badges: {
        newUsersToday,
        aiGenerationsToday: projectsByDay.get(todayKey) || 0,
        activePlansCount: activePaidUsersCount,
        alertCount: alertUsersCount,
      },
      timeSeries: timeSeriesData,
      roleDistribution,
      planDistribution,
      topUsers,
      recentUsers,
    });
  } catch (error) {
    console.error('[Admin getAnalytics Error]', error);
    res.status(500).json({ error: 'Erro interno ao gerar analytics.' });
  }
}
