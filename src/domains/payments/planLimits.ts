import { prisma } from '../../shared/prisma.js';
import { getMaxClientsForPlanSlug, resolvePlanSlugAlias } from './planCatalog.js';

export const FREE_TASTING_LIMITS = {
  maxGenerationsPerMonth: 1,
  maxProjects: 1,
  maxClients: 1,
} as const;

export interface PlanLike {
  id?: string;
  name?: string;
  slug?: string;
  maxGenerationsPerMonth: number;
  maxProjects: number;
  hasA3Export?: boolean;
  hasWhiteLabel?: boolean;
}

export interface UserPlanContext {
  id?: string;
  role?: { name?: string } | string | null;
  plan?: PlanLike | null;
  subscriptionStatus?: string | null;
  generationsThisMonth?: number;
  lastGenerationReset?: Date | string | null;
}

export function isAdminUser(user: UserPlanContext | null | undefined): boolean {
  const roleName = typeof user?.role === 'string' ? user.role : user?.role?.name;
  return roleName === 'Admin System' || roleName === 'Administrator';
}

export function hasActivePaidPlan(user: UserPlanContext | null | undefined): boolean {
  return Boolean(user && user.subscriptionStatus === 'ACTIVE' && user.plan);
}

export function needsMonthlyReset(
  lastReset: Date | string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!lastReset) return true;
  const resetDate = lastReset instanceof Date ? lastReset : new Date(lastReset);
  if (Number.isNaN(resetDate.getTime())) return true;
  return (
    resetDate.getUTCFullYear() !== now.getUTCFullYear() ||
    resetDate.getUTCMonth() !== now.getUTCMonth()
  );
}

export async function ensureMonthlyGenerationReset<
  T extends { id: string; generationsThisMonth: number; lastGenerationReset: Date | string | null }
>(
  userOrId: T | string,
  now: Date = new Date()
): Promise<{ reset: boolean; generationsThisMonth: number; lastGenerationReset: Date }> {
  const user =
    typeof userOrId === 'string'
      ? await prisma.user.findUnique({
          where: { id: userOrId },
          select: { id: true, generationsThisMonth: true, lastGenerationReset: true },
        })
      : userOrId;

  if (!user) {
    return { reset: false, generationsThisMonth: 0, lastGenerationReset: now };
  }

  if (needsMonthlyReset(user.lastGenerationReset, now)) {
    await prisma.user.update({
      where: { id: user.id },
      data: {
        generationsThisMonth: 0,
        lastGenerationReset: now,
      },
    });

    if (typeof userOrId !== 'string') {
      userOrId.generationsThisMonth = 0;
      userOrId.lastGenerationReset = now;
    }

    return { reset: true, generationsThisMonth: 0, lastGenerationReset: now };
  }

  const lastDate =
    user.lastGenerationReset instanceof Date
      ? user.lastGenerationReset
      : new Date(user.lastGenerationReset || now);

  return {
    reset: false,
    generationsThisMonth: user.generationsThisMonth,
    lastGenerationReset: lastDate,
  };
}

export interface EffectivePlanLimits {
  isAdmin: boolean;
  hasActivePaidPlan: boolean;
  planName: string;
  planSlug: string;
  maxGenerationsPerMonth: number;
  maxProjects: number;
  maxClients: number;
  canUseProFeatures: boolean;
  hasWhiteLabel: boolean;
}

export function getEffectivePlanLimits(user: UserPlanContext | null | undefined): EffectivePlanLimits {
  if (isAdminUser(user)) {
    return {
      isAdmin: true,
      hasActivePaidPlan: true,
      planName: user?.plan?.name || 'Admin',
      planSlug: 'admin',
      maxGenerationsPerMonth: -1,
      maxProjects: -1,
      maxClients: -1,
      canUseProFeatures: true,
      hasWhiteLabel: true,
    };
  }

  if (hasActivePaidPlan(user) && user?.plan) {
    const canonicalSlug = resolvePlanSlugAlias(user.plan.slug);
    const isProOrAbove = canonicalSlug === 'elite' || canonicalSlug === 'master';
    return {
      isAdmin: false,
      hasActivePaidPlan: true,
      planName: user.plan.name || 'Plano Ativo',
      planSlug: canonicalSlug,
      maxGenerationsPerMonth: user.plan.maxGenerationsPerMonth,
      maxProjects: user.plan.maxProjects,
      maxClients: getMaxClientsForPlanSlug(canonicalSlug, true, false),
      canUseProFeatures: isProOrAbove,
      hasWhiteLabel: Boolean(user.plan.hasWhiteLabel || canonicalSlug === 'master'),
    };
  }

  return {
    isAdmin: false,
    hasActivePaidPlan: false,
    planName: 'Degustação Gratuita',
    planSlug: 'free',
    maxGenerationsPerMonth: FREE_TASTING_LIMITS.maxGenerationsPerMonth,
    maxProjects: FREE_TASTING_LIMITS.maxProjects,
    maxClients: FREE_TASTING_LIMITS.maxClients,
    canUseProFeatures: false,
    hasWhiteLabel: false,
  };
}

/**
 * Aplica regras de branding/White-Label no conteúdo de um projeto conforme role, assinatura e plano:
 * - Admins: acesso irrestrito.
 * - Master Black (ACTIVE + hasWhiteLabel): acesso irrestrito (companyName + marca d'água + assinaturas).
 * - Elite (ACTIVE + slug === 'elite'): permite watermarkImage e assinaturas (designer, socialMedia, agency), trava apenas companyName = 'RUNA'.
 * - Essencial ou Inativo/Degustação: trava companyName = 'RUNA' e limpa marca d'água e assinaturas.
 */
export function applyBrandingRules(user: UserPlanContext | null | undefined, content: any): any {
  if (!content || typeof content !== 'object') return content || {};
  if (!content.settings || typeof content.settings !== 'object') return content;

  if (isAdminUser(user)) {
    return content;
  }

  const isActive = user?.subscriptionStatus === 'ACTIVE';
  const hasWhiteLabel = Boolean(isActive && user?.plan?.hasWhiteLabel);
  if (hasWhiteLabel) {
    return content;
  }

  const settings = { ...content.settings };
  const isActiveElite = Boolean(isActive && user?.plan?.slug === 'elite');

  if (isActiveElite) {
    settings.companyName = 'RUNA';
    return { ...content, settings };
  }

  // Essencial ou Inativo/Degustação
  settings.companyName = 'RUNA';
  settings.watermarkImage = '';
  settings.designerSignature = '';
  settings.socialMediaSignature = '';
  settings.agencySignature = '';

  return { ...content, settings };
}

export interface ParsedPlanMetadata {
  planId?: string;
  billingCycle?: 'mensal' | 'anual';
}

/**
 * Extrai [plan:<id>|cycle:<mensal|anual>] da descrição da cobrança/assinatura.
 */
export function parsePlanMetadataFromDescription(
  description?: string | null
): ParsedPlanMetadata {
  if (!description || typeof description !== 'string') return {};
  const match = description.match(/\[plan:([^|\]]+)\|cycle:(mensal|anual)\]/i);
  if (!match) return {};
  return {
    planId: match[1].trim(),
    billingCycle: match[2].toLowerCase() === 'anual' ? 'anual' : 'mensal',
  };
}

