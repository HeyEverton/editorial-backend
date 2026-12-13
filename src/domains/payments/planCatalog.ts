import { prisma } from '../../shared/prisma.js';
import { generateUlid } from '../../shared/ulid.js';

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
    sub: '1 a 3 clientes',
    audience: 'Para quem atende de 1 a 3 clientes.',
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
      '10 planejamentos por mês',
      'Até 3 clientes salvos',
      '5 presets de identidade visual',
      'Dossiê Runa em PDF sem o selo da Runa',
      'Suporte por e-mail',
    ],
  },
  {
    slug: 'elite',
    aliases: ['elite', 'estrategista', 'pro'],
    name: 'Estrategista',
    sub: '4 a 15 clientes · Mais escolhido',
    audience: 'Para quem atende de 4 a 15 clientes.',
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
      'Planejamentos ilimitados',
      'Edição com IA bloco a bloco',
      'Até 15 clientes salvos, com paleta, logo e assinaturas de cada um',
      'Link para o cliente aprovar a pauta com 1 clique, sem login',
      'Modo para apresentar o diagnóstico em reunião de venda',
      'Dossiê Runa em versão para celular e teleprompter para Reels',
      '12+ presets, sua própria marca d’água e assinatura de Designer, Social Media e Agência',
    ],
  },
  {
    slug: 'master',
    aliases: ['master', 'boutique', 'agencia'],
    name: 'Boutique',
    sub: 'Agências e consultorias',
    audience: 'Para agências e consultorias.',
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
      'Tudo do Estrategista, sem limites',
      'Clientes e projetos ilimitados',
      'White-label: Dossiê Runa e link de aprovação com a sua marca',
      'Exportação para CSV e Notion',
      'Suporte prioritário por WhatsApp',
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
