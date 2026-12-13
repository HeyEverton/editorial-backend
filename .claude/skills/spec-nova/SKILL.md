---
name: spec-nova
description: Escreve uma spec nova do Runa a partir de uma descrição de feature, correção ou mudança. Faz perguntas antes de escrever, analisa os domínios do backend (editorial-backend) e frontend (editorial-frontend) e entrega spec.md em rascunho com requisitos SHALL, contrato de API, isolamento/segurança e critérios de aceite testáveis. Use sempre que o desenvolvedor pedir uma feature, mudança de comportamento ou endpoint novo, mesmo sem dizer a palavra spec.
argument-hint: "<descrição da feature ou mudança>"
---

# /spec-nova — especificar antes de codificar (Runa)

Pedido: **$ARGUMENTS**

Objetivo: uma spec completa o bastante para ser aprovada em uma única revisão humana e implementada sem perguntas. Escrever spec é mais barato que reescrever código.

## 1. Entender antes de escrever (sem escrever ainda)

1. Leia `c:/projetos/editorial-backend/.spec/config.json` e `c:/projetos/editorial-backend/.spec/constituicao.md`.
2. Identifique os domínios envolvidos (`auth`, `ai`, `projects`, `clients`, `briefings`, `review`, `proposals`, `production`, `payments`, `admin`, `observability`, `integrations`, `marketing`, `settings`).
3. Verifique specs existentes em `c:/projetos/editorial-backend/.spec/todo/` e `c:/projetos/editorial-backend/.spec/done/` para não duplicar e para preencher `depende_de`.
4. Leia o código relevante nos dois repositórios:
   - Backend (`c:/projetos/editorial-backend`): `src/server.ts`, `prisma/schema.prisma`, `src/domains/<dominio>/*`, `src/shared/*`.
   - Frontend (`c:/projetos/editorial-frontend`): `App.tsx`, `domains/<dominio>/*`, `shared/*`.
5. Faça ao desenvolvedor **as perguntas que mudam a spec**, de uma vez, numeradas e objetivas: papéis/planos afetados (Gratuito, Essencial, Estrategista/Elite, Boutique/Master, Admin), regras de negócio ambíguas, casos de borda, compatibilidade com dados existentes, prioridade. Não pergunte o que o código já responde. Espere as respostas.

## 2. Criar a spec

Crie a pasta `c:/projetos/editorial-backend/.spec/todo/<NNNNNN>-<slug>/spec.md` (próximo número sequencial de 6 dígitos, ex: `000001-nome-da-feature`) usando o template `c:/projetos/editorial-backend/.spec/_templates/spec.md` e preencha **todas** as seções:

- **Requisitos (seção 5):** um `### Requisito:` por regra, frase com SHALL, e `#### Cenário:` com WHEN/THEN concretos (valores reais, códigos HTTP, mensagens). Cada cenário vira ao menos um critério de aceite.
- **Contrato da API (seção 6):** uma linha por endpoint novo ou alterado, com auth JWT, permissão CASL/plano e rate limit. Escopo só frontend: liste os endpoints existentes consumidos.
- **Modelo de dados (seção 7):** alterações em `prisma/schema.prisma`, migrations e compatibilidade aditiva em `src/shared/ensureSchema.ts`.
- **Isolamento, segurança e planos (seção 8):** responda todos os itens — de onde vem `userId` (sempre `req.user.id`), permissões CASL, regras em `planLimits.ts`, sanitização de dados sensíveis e impacto em IA/Railway.
- **Critérios de aceite (seção 9):** cada cenário vira uma linha `CA-NN` com camada (`api:unit`, `web:unit`, `web:build`, `manual`) e arquivo de teste. Inclua `CA-SEC-01` (isolamento entre usuários / autorização) sempre que tocar o backend.
- **Questões em aberto (seção 10):** só o que ficou sem resposta, cada linha com `❓`.
- **Histórico (seção 11):** "Spec criada" com a data.

Nunca escreva "TBD" fora da seção 10. Não invente regra de negócio: o que não souber vira `❓`.

## 3. Entregar

Mostre ao desenvolvedor:
- Caminho do arquivo `spec.md` criado.
- Resumo objetivo do escopo e das questões `❓` restantes (se houver).
- Peça aprovação explícita (quando aprovada, o `status` no frontmatter passa de `rascunho` para `aprovada` e segue para `/spec-implementar`).

Não aprove você mesmo. Não implemente código nesta etapa.
