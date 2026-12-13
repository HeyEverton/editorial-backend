import { Response, NextFunction } from 'express';
import { prisma } from '../../shared/prisma.js';
import { AuthRequest } from './auth.middleware.js';
import { defineAbilityForUser, AppAbility } from './ability.js';
import {
  ensureMonthlyGenerationReset,
  getEffectivePlanLimits,
  isAdminUser,
} from '../payments/planLimits.js';

export interface RbacRequest extends AuthRequest {
  userFull?: any;
  ability?: AppAbility;
}

export function checkPermission(action: string, subject: string) {
  return async (req: RbacRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user || !req.user.id) {
        return res.status(401).json({
          error: 'Não autenticado',
          message: 'Usuário não autenticado.',
        });
      }

      // Buscar usuário com cargo, permissões e plano
      const user = await prisma.user.findUnique({
        where: { id: req.user.id },
        include: {
          role: {
            include: {
              rolePermissions: {
                include: {
                  permission: true,
                },
              },
            },
          },
          plan: true,
        },
      });

      if (!user) {
        return res.status(404).json({
          error: 'Usuário não encontrado',
          message: 'Conta de usuário não encontrada.',
        });
      }

      const ability = defineAbilityForUser(user);
      req.userFull = user;
      req.ability = ability;

      if (ability.cannot(action, subject)) {
        return res.status(403).json({
          error: 'Acesso Negado',
          message: `Você não tem permissão para realizar a ação '${action}' no recurso '${subject}'.`,
        });
      }

      next();
    } catch (error) {
      console.error('[RBAC Error]', error);
      res.status(500).json({
        error: 'Erro de Autorização',
        message: 'Erro interno ao validar permissões de acesso.',
      });
    }
  };
}

export function checkPlanLimits(action: 'generate_ai' | 'create_project') {
  return async (req: RbacRequest, res: Response, next: NextFunction) => {
    try {
      const user =
        req.userFull ||
        (await prisma.user.findUnique({
          where: { id: req.user.id },
          include: { plan: true, role: true },
        }));

      if (!user) {
        return res.status(404).json({
          error: 'Usuário não encontrado',
          message: 'Conta de usuário não encontrada.',
        });
      }

      // Administradores não sofrem trava de assinatura/limites de plano
      if (isAdminUser(user)) {
        return next();
      }

      const limits = getEffectivePlanLimits(user);

      if (action === 'generate_ai') {
        const resetResult = await ensureMonthlyGenerationReset(user);
        const currentGenerations = resetResult.generationsThisMonth;

        if (
          limits.maxGenerationsPerMonth !== -1 &&
          currentGenerations >= limits.maxGenerationsPerMonth
        ) {
          const message = limits.hasActivePaidPlan
            ? `Você atingiu o limite mensal de ${limits.maxGenerationsPerMonth} gerações do seu Plano ${limits.planName}. Faça upgrade para o Plano Elite para ter gerações ilimitadas.`
            : `Você atingiu o limite de ${limits.maxGenerationsPerMonth} geração da Degustação Gratuita. Assine um plano Runa para liberar novas gerações com IA.`;

          return res.status(403).json({
            error: 'Limite do Plano Atingido',
            message,
          });
        }
      }

      if (action === 'create_project') {
        // Contar apenas projetos ativos no banco (alinhado com "Histórico de até X Projetos Ativos")
        const activeProjectsCount = await prisma.project.count({
          where: { userId: user.id },
        });

        if (limits.maxProjects !== -1 && activeProjectsCount >= limits.maxProjects) {
          const message = limits.hasActivePaidPlan
            ? `Você atingiu o limite de ${limits.maxProjects} projetos ativos do seu Plano ${limits.planName}. Exclua um projeto antigo ou faça upgrade de plano para criar novos projetos.`
            : `Você atingiu o limite de ${limits.maxProjects} projeto ativo da Degustação Gratuita. Assine um plano Runa para liberar mais projetos.`;

          return res.status(403).json({
            error: 'Limite de Projetos Atingido',
            message,
          });
        }
      }

      next();
    } catch (error) {
      console.error('[Plan Limit Error]', error);
      res.status(500).json({
        error: 'Erro de Limite de Plano',
        message: 'Erro interno ao checar limites do plano.',
      });
    }
  };
}
