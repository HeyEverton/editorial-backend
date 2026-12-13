/**
 * Benchmark comparativo de modelos e níveis de thinking do Runa.
 * Execute com: npx tsx scripts/benchmark-ai.ts
 */
import dotenv from 'dotenv';
import { Type } from '@google/genai';
import { generateWithAI } from '../src/domains/ai/ai.service.js';
import { resetCircuitBreaker } from '../src/domains/ai/circuitBreaker.js';
import { AIThinkingEffort } from '../src/domains/ai/ai.types.js';

dotenv.config();

interface BenchCase {
  label: string;
  model: string;
  thinkingEffort: AIThinkingEffort;
}

const REFINE_CASES: BenchCase[] = [
  { label: 'ANTES (3.8-flash / medium)', model: 'gemini-3.8-flash', thinkingEffort: 'medium' },
  { label: '3.6-flash / minimal', model: 'gemini-3.6-flash', thinkingEffort: 'minimal' },
  { label: 'NOVO PADRAO (3.5-flash-lite / minimal)', model: 'gemini-3.5-flash-lite', thinkingEffort: 'minimal' },
];

const GENERATE_CASES: BenchCase[] = [
  { label: 'ANTES (3.8-flash / medium)', model: 'gemini-3.8-flash', thinkingEffort: 'medium' },
  { label: '3.8-flash / low', model: 'gemini-3.8-flash', thinkingEffort: 'low' },
  { label: 'NOVO PADRAO (3.6-flash / low)', model: 'gemini-3.6-flash', thinkingEffort: 'low' },
  { label: 'ULTRA-RAPIDO (3.5-flash-lite / minimal)', model: 'gemini-3.5-flash-lite', thinkingEffort: 'minimal' },
];

const MINI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    positionPhrase: { type: Type.STRING },
    sessions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          session: { type: Type.STRING },
          format: { type: Type.STRING },
          theme: { type: Type.STRING },
          caption: { type: Type.STRING },
        },
        required: ['session', 'format', 'theme', 'caption'],
      },
    },
  },
  required: ['title', 'positionPhrase', 'sessions'],
};

async function runRefineBenchmark() {
  console.log('\n=== 1. BENCHMARK: MELHORAR TEXTO CURTO (refine-block) ===\n');
  const prompt = `CAMPO: Gancho de Atenção (0-3s de Reels)
TEXTO ATUAL:
Você sabia que a maioria das clínicas perde pacientes por causa do Instagram mal feito?

AJUSTE SOLICITADO:
Mais provocativo e magnético`;

  const systemInstruction =
    'Você é um Diretor Criativo Sênior. Retorne APENAS o texto final reescrito em texto puro, sem aspas, sem explicações e SEM EMOJIS.';

  for (const c of REFINE_CASES) {
    resetCircuitBreaker();
    try {
      const res = await generateWithAI({
        profile: 'fast',
        modelOverride: c.model,
        thinkingEffort: c.thinkingEffort,
        prompt,
        systemInstruction,
        temperature: 0.72,
        maxOutputTokens: 220,
        timeoutMs: 45_000,
        operationLabel: `bench-refine:${c.model}:${c.thinkingEffort}`,
      });
      console.log(
        `[${c.label}]\n  Tempo: ${(res.durationMs / 1000).toFixed(2)}s | thinkTokens: ${res.usage?.thoughtTokens ?? 0} | outTokens: ${res.usage?.outputTokens ?? '?'}\n  Saída: ${res.text}\n`
      );
    } catch (err: any) {
      console.log(`[${c.label}] ERRO: ${err?.message || err}\n`);
    }
  }
}

async function runGenerateBenchmark() {
  console.log('\n=== 2. BENCHMARK: GERAR DOCUMENTO EDITORIAL (3 sessões) ===\n');
  const prompt =
    'Cliente: Clínica odontológica de alto padrão focada em lentes de contato dental naturais em São Paulo. Público: empresários e executivos de 30 a 50 anos. Gere exatamente 3 sessões (1 REELS, 1 CARROSSEL, 1 POST).';

  const systemInstruction =
    'Você é o Diretor Criativo de uma Agência de Social Media de Elite. Português do Brasil sofisticado, direto e SEM EMOJIS.';

  for (const c of GENERATE_CASES) {
    resetCircuitBreaker();
    try {
      const res = await generateWithAI({
        profile: 'balanced',
        modelOverride: c.model,
        thinkingEffort: c.thinkingEffort,
        prompt,
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: MINI_SCHEMA,
        temperature: 0.7,
        timeoutMs: 60_000,
        operationLabel: `bench-generate:${c.model}:${c.thinkingEffort}`,
      });
      const parsed = JSON.parse(res.text);
      console.log(
        `[${c.label}]\n  Tempo: ${(res.durationMs / 1000).toFixed(2)}s | thinkTokens: ${res.usage?.thoughtTokens ?? 0} | outTokens: ${res.usage?.outputTokens ?? '?'}\n  Título: ${parsed.title}\n  Tese: ${parsed.positionPhrase}\n  Sessão 1 (${parsed.sessions?.[0]?.format}): ${parsed.sessions?.[0]?.theme}\n`
      );
    } catch (err: any) {
      console.log(`[${c.label}] ERRO: ${err?.message || err}\n`);
    }
  }
}

async function main() {
  if (!process.env.GEMINI_API_KEY && !process.env.GEMINI_API_KEYS) {
    console.error('Configure GEMINI_API_KEY no .env para executar o benchmark.');
    process.exit(1);
  }
  await runRefineBenchmark();
  await runGenerateBenchmark();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
