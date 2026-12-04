import { prisma } from './prisma.js';
import { generateUlid } from './ulid.js';

export interface OfficialPlanDefinition {
  slug: 'essencial' | 'elite' | 'master';
  aliases: string[];
  name: string;
  sub: string;
  audience: string;
  cta: string;
  priceMensal: number;
  priceAnual: number;
  maxGenerationsPerMonth: number;
  maxProjects: number;
  maxClients: number;
  hasA3Export: boolean;
  hasWhiteLabel: boolean;
  asaasPlanId: string;
  items: string[];
}

export const OFFICIAL_PLANS: OfficialPlanDefinition[] = [
  {
    slug: 'essencial',
    aliases: ['essencial', 'solo'],
    name: 'Essencial',
    sub: 'Plano Solo',
    audience: 'Para social medias iniciantes que atendem de 1 a 3 clientes.',
    cta: 'Começar no Essencial',
    priceMensal: 67,
    priceAnual: 660, // 12x de R$ 55
    maxGenerationsPerMonth: 10,
    maxProjects: 5,
    maxClients: 3,
    hasA3Export: true,
    hasWhiteLabel: false,
    asaasPlanId: 'plan_asaas_essencial_mock',
    items: [
      '10 gerações editoriais por mês (reset mensal)',
      'Até 3 clientes salvos no Cofre de Clientes',
      '5 presets editoriais curados',
      'PDF A3 e A4 sem marca d’água Runa',
      'Suporte via e-mail',
    ],
  },
  {
    slug: 'elite',
    aliases: ['elite', 'estrategista', 'pro'],
    name: 'Estrategista',
    sub: 'Plano Pro · Mais Escolhido',
    audience: 'Para estrategistas consolidados com 4 a 15 clientes ativos.',
    cta: 'Assinar Estrategista',
    priceMensal: 147,
    priceAnual: 1428, // 12x de R$ 119
    maxGenerationsPerMonth: -1,
    maxProjects: 15,
    maxClients: 15,
    hasA3Export: true,
    hasWhiteLabel: false,
    asaasPlanId: 'plan_asaas_elite_mock',
    items: [
      'Gerações ilimitadas com IA + Edição Cirúrgica por Bloco',
      'Até 15 clientes no Cofre (paleta, logo e assinaturas)',
      'Link Interativo de Aprovação de Pauta (1 clique sem login)',
      'Modo Diagnóstico Pré-Venda para fechar contratos',
      'PDF A3, Mobile-First e Modo Teleprompter de Reels',
      'Todos os 12+ presets + Marca d’água e Assinatura Tripla',
    ],
  },
  {
    slug: 'master',
    aliases: ['master', 'boutique', 'agencia'],
    name: 'Boutique',
    sub: 'Plano Agência',
    audience: 'Para agências boutique e consultorias de alto padrão.',
    cta: 'Assinar Boutique',
    priceMensal: 297,
    priceAnual: 2868, // 12x de R$ 239
    maxGenerationsPerMonth: -1,
    maxProjects: -1,
    maxClients: -1,
    hasA3Export: true,
    hasWhiteLabel: true,
    asaasPlanId: 'plan_asaas_master_mock',
    items: [
      'Tudo do Plano Estrategista sem limites',
      'Clientes e projetos ativos ilimitados no Cofre',
      'White-Label total (PDFs e Link de Aprovação com sua marca)',
      'Exportação operacional (CSV/Notion/Teleprompter/Mobile)',
      'Suporte VIP prioritário via WhatsApp',
    ],
  },
];

export function resolvePlanSlugAlias(input?: string | null): string {
  if (!input) return '';
  const normalized = input.trim().toLowerCase();
  const found = OFFICIAL_PLANS.find(
    (p) => p.slug === normalized || p.aliases.includes(normalized)
  );
  return found ? found.slug : normalized;
}

export function getMaxClientsForPlanSlug(slug?: string | null, isActivePaid = false, isAdmin = false): number {
  if (isAdmin) return -1;
  if (!isActivePaid) return 1; // Degustação Gratuita
  const canonical = resolvePlanSlugAlias(slug);
  const plan = OFFICIAL_PLANS.find((p) => p.slug === canonical);
  return plan ? plan.maxClients : 3;
}

/**
 * Sincroniza de forma idempotente os 3 planos oficiais no banco de produção/dev
 * mantendo os slugs existentes ('essencial', 'elite', 'master') para 100% de
 * retrocompatibilidade com assinaturas já vinculadas por FK.
 */
export async function ensurePlanCatalogSynced(): Promise<void> {
  for (const plan of OFFICIAL_PLANS) {
    const existing = await prisma.plan.findUnique({ where: { slug: plan.slug } });
    if (!existing) {
      await prisma.plan.create({
        data: {
          id: generateUlid(),
          slug: plan.slug,
          name: plan.name,
          sub: plan.sub,
          audience: plan.audience,
          cta: plan.cta,
          priceMensal: plan.priceMensal,
          priceAnual: plan.priceAnual,
          maxGenerationsPerMonth: plan.maxGenerationsPerMonth,
          maxProjects: plan.maxProjects,
          hasA3Export: plan.hasA3Export,
          hasWhiteLabel: plan.hasWhiteLabel,
          asaasPlanId: plan.asaasPlanId,
          items: plan.items,
        },
      });
    } else {
      await prisma.plan.update({
        where: { id: existing.id },
        data: {
          name: plan.name,
          sub: plan.sub,
          audience: plan.audience,
          cta: plan.cta,
          priceMensal: plan.priceMensal,
          priceAnual: plan.priceAnual,
          maxGenerationsPerMonth: plan.maxGenerationsPerMonth,
          maxProjects: plan.maxProjects,
          hasA3Export: plan.hasA3Export,
          hasWhiteLabel: plan.hasWhiteLabel,
          items: plan.items,
        },
      });
    }
  }
}
