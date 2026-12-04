export interface SeasonalOpportunity {
  id: string;
  month: number;
  day: number;
  title: string;
  niches: string[];
  editorialAngle: string;
}

export const BRAZILIAN_SEASONALITY: SeasonalOpportunity[] = [
  // JANEIRO (1)
  {
    id: 'jan-replanejamento',
    month: 1,
    day: 5,
    title: 'Replanejamento de Ano Novo & Metas Reais',
    niches: ['geral', 'b2b', 'fitness', 'saude'],
    editorialAngle: 'Desconstrua promessas genéricas de janeiro e apresente um método prático de 90 dias com foco em constância e resultado mensurável.',
  },
  {
    id: 'jan-branco',
    month: 1,
    day: 15,
    title: 'Janeiro Branco (Saúde Mental e Equilíbrio)',
    niches: ['saude', 'geral', 'b2b'],
    editorialAngle: 'Evite frases motivacionais prontas; conecte rotina sustentável, prevenção silenciosa e decisões conscientes dentro da realidade do seu público.',
  },
  {
    id: 'jan-verao-autocuidado',
    month: 1,
    day: 22,
    title: 'Alta Temporada de Verão & Protocolos de Recuperação',
    niches: ['estetica', 'fitness', 'moda', 'gastronomia'],
    editorialAngle: 'Fale sobre cuidados pós-sol, leveza inteligente e escolhas de alto padrão que preservam resultados mesmo fora da rotina.',
  },

  // FEVEREIRO (2)
  {
    id: 'fev-pre-carnaval',
    month: 2,
    day: 10,
    title: 'Pré-Carnaval & Preparação Estratégica',
    niches: ['estetica', 'fitness', 'moda', 'gastronomia'],
    editorialAngle: 'Mostre preparação de curto prazo sem promessas milagrosas: protocolos express, combinações versáteis ou experiências exclusivas para quem viaja ou fica na cidade.',
  },
  {
    id: 'fev-pos-carnaval-ano-comeca',
    month: 2,
    day: 24,
    title: 'Retomada Pós-Carnaval ("O Ano Comercial Começa Agora")',
    niches: ['geral', 'b2b', 'arquitetura', 'direito'],
    editorialAngle: 'Capture a janela de decisão de quem adiou projetos até março; publique um diagnóstico dos custos invisíveis de esperar mais um trimestre.',
  },

  // MARÇO (3)
  {
    id: 'mar-dia-mulher',
    month: 3,
    day: 8,
    title: 'Dia Internacional da Mulher',
    niches: ['geral', 'saude', 'estetica', 'moda', 'direito'],
    editorialAngle: 'Fuja do card clichê de homenagem floral: dê voz a histórias reais de autonomia, liderança feminina no setor ou critérios técnicos voltados ao universo feminino.',
  },
  {
    id: 'mar-dia-consumidor',
    month: 3,
    day: 15,
    title: 'Dia do Consumidor',
    niches: ['geral', 'direito', 'b2b', 'moda', 'gastronomia'],
    editorialAngle: 'Troque liquidação desesperada por manifesto de transparência: revele bastidores de qualidade, garantias reais ou direitos pouco conhecidos pelo cliente.',
  },
  {
    id: 'mar-outono-transicao',
    month: 3,
    day: 20,
    title: 'Início do Outono & Mudança de Estação',
    niches: ['estetica', 'moda', 'arquitetura', 'gastronomia'],
    editorialAngle: 'Abertura da temporada nobre para protocolos dermatológicos, paletas sóbrias, conforto térmico em ambientes e menus de estação.',
  },

  // ABRIL (4)
  {
    id: 'abr-saude-mundial',
    month: 4,
    day: 7,
    title: 'Dia Mundial da Saúde',
    niches: ['saude', 'fitness', 'estetica'],
    editorialAngle: 'Traduza longevidade e medicina preventiva em indicadores objetivos que o paciente consegue acompanhar no trimestre.',
  },
  {
    id: 'abr-pascoa-editorial',
    month: 4,
    day: 15,
    title: 'Páscoa & Rituais de Reencontro',
    niches: ['gastronomia', 'arquitetura', 'geral'],
    editorialAngle: 'Explore curadoria de mesa posta, hospitalidade autoral, receitas de assinatura ou pausa estratégica para reavaliar prioridades.',
  },
  {
    id: 'abr-irpf-planejamento',
    month: 4,
    day: 25,
    title: 'Reta Final do Imposto de Renda & Governança Patrimonial',
    niches: ['direito', 'b2b', 'saude'],
    editorialAngle: 'Aborde organização tributária, dedutibilidade de despesas médicas/empresariais e blindagem jurídica sem juridiquês.',
  },

  // MAIO (5)
  {
    id: 'mai-dia-trabalho',
    month: 5,
    day: 1,
    title: 'Dia do Trabalho & Maestria Profissional',
    niches: ['b2b', 'direito', 'arquitetura', 'geral'],
    editorialAngle: 'Em vez de parabéns genérico, mostre o padrão artesanal de bastidor que diferencia um especialista de um executor comum.',
  },
  {
    id: 'mai-dia-maes',
    month: 5,
    day: 10,
    title: 'Dia das Mães',
    niches: ['geral', 'estetica', 'moda', 'gastronomia', 'saude'],
    editorialAngle: 'Saia do óbvio presente genérico: crie narrativa sobre tempo de qualidade, autocuidado real e experiências memoráveis com alto valor percebido.',
  },
  {
    id: 'mai-noivas-eventos',
    month: 5,
    day: 20,
    title: 'Temporada de Casamentos & Eventos Sociais',
    niches: ['estetica', 'moda', 'gastronomia', 'arquitetura'],
    editorialAngle: 'Posicione cronogramas de preparação com antecedência (pele, silhueta, alfaiataria, projeto de recepção) para clientes que valorizam previsibilidade.',
  },

  // JUNHO (6)
  {
    id: 'jun-namorados',
    month: 6,
    day: 12,
    title: 'Dia dos Namorados',
    niches: ['gastronomia', 'moda', 'estetica', 'geral'],
    editorialAngle: 'Construa desejo através de experiências a dois, curadoria de presentes autorais e ambientação sofisticada em vez de descontos apressados.',
  },
  {
    id: 'jun-inverno-protocolos',
    month: 6,
    day: 21,
    title: 'Chegada do Inverno & Temporada de Alta Performance Estética',
    niches: ['estetica', 'moda', 'gastronomia', 'arquitetura'],
    editorialAngle: 'Destaque procedimentos com menor exposição solar, tecidos estruturados, iluminação acolhedora e gastronomia de conforto elevada.',
  },
  {
    id: 'jun-balanco-semestre',
    month: 6,
    day: 28,
    title: 'Balanço de Meio de Ano (H1 para H2)',
    niches: ['b2b', 'geral', 'fitness', 'direito'],
    editorialAngle: 'Conduza uma auditoria editorial de 6 meses: o que funcionou, o que precisa ser cortado e como recalibrar metas para o segundo semestre.',
  },

  // JULHO (7)
  {
    id: 'jul-ferias-inverno',
    month: 7,
    day: 10,
    title: 'Férias de Julho & Rotina em Movimento',
    niches: ['geral', 'fitness', 'gastronomia', 'moda'],
    editorialAngle: 'Mostre como manter constância e padrão de qualidade mesmo em viagens e recessos familiares.',
  },
  {
    id: 'jul-dia-amigo-indicacao',
    month: 7,
    day: 20,
    title: 'Dia do Amigo & Marketing de Comunidade',
    niches: ['geral', 'b2b', 'gastronomia', 'fitness'],
    editorialAngle: 'Ative prova social elegante: bastidores de parcerias duradouras, clientes embaixadores e histórias de confiança mútua.',
  },

  // AGOSTO (8)
  {
    id: 'ago-dia-pais',
    month: 8,
    day: 9,
    title: 'Dia dos Pais',
    niches: ['geral', 'moda', 'gastronomia', 'saude', 'arquitetura'],
    editorialAngle: 'Abandone clichês de gravata e churrasco: fale de legado, presença, saúde masculina preventiva e experiências que marcam gerações.',
  },
  {
    id: 'ago-dia-advogado',
    month: 8,
    day: 11,
    title: 'Dia da Advocacia',
    niches: ['direito', 'b2b'],
    editorialAngle: 'Eleve o posicionamento jurídico falando de advocacia preventiva, segurança contratual e clareza estratégica na tomada de decisão.',
  },
  {
    id: 'ago-dia-nutricionista',
    month: 8,
    day: 31,
    title: 'Dia do Nutricionista & Ciência da Alimentação',
    niches: ['saude', 'fitness', 'gastronomia'],
    editorialAngle: 'Combata mitos de dietas restritivas com educação nutricional baseada em evidência, performance cognitiva e prazer à mesa.',
  },

  // SETEMBRO (9)
  {
    id: 'set-educador-fisico',
    month: 9,
    day: 1,
    title: 'Dia do Profissional de Educação Física',
    niches: ['fitness', 'saude'],
    editorialAngle: 'Valorize prescrição individualizada, biomecânica e longevidade articular contra treinos genéricos de internet.',
  },
  {
    id: 'set-amarelo',
    month: 9,
    day: 10,
    title: 'Setembro Amarelo (Prevenção e Escuta Ativa)',
    niches: ['saude', 'geral', 'b2b'],
    editorialAngle: 'Trate o tema com sobriedade e responsabilidade técnica, trazendo orientação prática de acolhimento e limites saudáveis no trabalho e na vida.',
  },
  {
    id: 'set-dia-cliente',
    month: 9,
    day: 15,
    title: 'Dia do Cliente',
    niches: ['geral', 'b2b', 'moda', 'estetica', 'arquitetura'],
    editorialAngle: 'Transforme a data em demonstração de cuidado tangível: bastidores de atendimento boutique, cases reais e benefícios exclusivos para a base atual.',
  },
  {
    id: 'set-primavera',
    month: 9,
    day: 22,
    title: 'Início da Primavera & Renovação de Ciclo',
    niches: ['arquitetura', 'moda', 'estetica', 'gastronomia'],
    editorialAngle: 'Conecte luz natural, frescor cromático, preparação para o verão e renovação de espaços e coleções.',
  },

  // OUTUBRO (10)
  {
    id: 'out-rosa',
    month: 10,
    day: 10,
    title: 'Outubro Rosa (Prevenção e Diagnóstico Precoce)',
    niches: ['saude', 'estetica', 'geral'],
    editorialAngle: 'Substitua laços simbólicos vazios por informação de utilidade pública clara sobre exames de rotina, sinais de alerta e autocuidado contínuo.',
  },
  {
    id: 'out-dia-medico',
    month: 10,
    day: 18,
    title: 'Dia do Médico & Autoridade Clínica',
    niches: ['saude', 'estetica'],
    editorialAngle: 'Humanize a trajetória clínica mostrando método de diagnóstico, ética, atualização científica e relação de confiança com o paciente.',
  },
  {
    id: 'out-aquecimento-bf',
    month: 10,
    day: 25,
    title: 'Pré-Aquecimento Black Friday (Construção de Desejo)',
    niches: ['geral', 'b2b', 'moda', 'estetica', 'gastronomia'],
    editorialAngle: 'Comece a educar o mercado 30 dias antes com lista VIP e critérios de valor, evitando guerra de preço em novembro.',
  },

  // NOVEMBRO (11)
  {
    id: 'nov-azul',
    month: 11,
    day: 10,
    title: 'Novembro Azul (Saúde Masculina Integral)',
    niches: ['saude', 'fitness', 'geral'],
    editorialAngle: 'Quebre o tabu masculino com linguagem direta, objetiva e sem paternalismo sobre prevenção, energia e exames anuais.',
  },
  {
    id: 'nov-black-friday',
    month: 11,
    day: 24,
    title: 'Black Friday & Condições Estratégicas de Alto Ticket',
    niches: ['geral', 'b2b', 'moda', 'estetica', 'fitness', 'gastronomia'],
    editorialAngle: 'Em marcas premium, troque liquidação de margem por condições exclusivas de assinatura, bônus de acompanhamento ou edições limitadas.',
  },

  // DEZEMBRO (12)
  {
    id: 'dez-dia-arquiteto',
    month: 12,
    day: 15,
    title: 'Dia do Arquiteto e Urbanista',
    niches: ['arquitetura', 'b2b'],
    editorialAngle: 'Mostre como arquitetura autoral impacta bem-estar, valorização patrimonial e rotina real muito além da estética de revista.',
  },
  {
    id: 'dez-festas-ceia',
    month: 12,
    day: 20,
    title: 'Festas de Fim de Ano & Curadoria de Celebração',
    niches: ['gastronomia', 'moda', 'estetica', 'geral'],
    editorialAngle: 'Ofereça guias práticos e sofisticados de última hora, protocolos de brilho imediato ou menus/looks que resolvem a agenda de dezembro.',
  },
  {
    id: 'dez-retrospectiva-visao',
    month: 12,
    day: 28,
    title: 'Retrospectiva Editorial & Manifesto do Próximo Ano',
    niches: ['geral', 'b2b', 'direito', 'saude', 'arquitetura'],
    editorialAngle: 'Feche o ciclo destacando aprendizados concretos, agradecendo clientes-chave e antecipando a tese central que guiará a marca no próximo ano.',
  },
];

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

const NICHE_KEYWORDS: Record<string, string[]> = {
  saude: ['saude', 'medic', 'clinic', 'odonto', 'dentist', 'psicolog', 'nutri', 'fisio', 'hospital', 'terapia'],
  estetica: ['estetic', 'dermat', 'harmoniz', 'belez', 'skincare', 'salao', 'spa', 'cosmetic', 'lash', 'sobrancelh'],
  arquitetura: ['arquitet', 'interior', 'decor', 'imob', 'engenhari', 'construtor', 'moveis', 'design de ambientes'],
  direito: ['direit', 'advog', 'juridic', 'escritorio', 'tributar', 'trabalhist', 'contrat'],
  gastronomia: ['gastronom', 'restaur', 'cafe', 'confeit', 'padari', 'bar', 'vinho', 'chef', 'culinar', 'food', 'delivery'],
  moda: ['moda', 'roupa', 'boutique', 'loja', 'joia', 'acessorio', 'calcad', 'vestuar', 'estilo', 'fashion'],
  b2b: ['b2b', 'consultor', 'agenci', 'saas', 'tecnolog', 'empres', 'mentor', 'contabil', 'financ', 'marketing', 'software'],
  fitness: ['fitness', 'academi', 'personal', 'treino', 'esport', 'pilates', 'crossfit', 'corrida', 'suplement'],
};

function resolveNicheTags(niche?: string): string[] {
  if (!niche || !niche.trim()) return [];
  const norm = normalizeText(niche);
  const matched = new Set<string>();

  for (const [tag, keywords] of Object.entries(NICHE_KEYWORDS)) {
    if (norm === tag || keywords.some((kw) => norm.includes(kw))) {
      matched.add(tag);
    }
  }

  // Também adiciona o próprio termo normalizado caso bata exatamente
  matched.add(norm);
  return Array.from(matched);
}

/**
 * Retorna oportunidades sazonais brasileiras filtradas por mês (1..12) e nicho.
 * Prioriza oportunidades específicas do nicho antes das gerais.
 */
export function getSeasonalOpportunities(month?: number, niche?: string): SeasonalOpportunity[] {
  let items = [...BRAZILIAN_SEASONALITY];

  if (typeof month === 'number' && Number.isInteger(month) && month >= 1 && month <= 12) {
    items = items.filter((item) => item.month === month);
  }

  const nicheTags = resolveNicheTags(niche);
  if (nicheTags.length === 0) {
    return items.sort((a, b) => a.month - b.month || a.day - b.day);
  }

  const scored = items
    .map((item) => {
      const hasDirectMatch = item.niches.some((n) => n !== 'geral' && nicheTags.includes(n));
      const hasGeneral = item.niches.includes('geral');
      if (!hasDirectMatch && !hasGeneral) return null;
      return {
        item,
        score: hasDirectMatch ? 2 : 1,
      };
    })
    .filter((entry): entry is { item: SeasonalOpportunity; score: number } => entry !== null);

  scored.sort((a, b) => b.score - a.score || a.item.month - b.item.month || a.item.day - b.item.day);
  return scored.map((entry) => entry.item);
}
