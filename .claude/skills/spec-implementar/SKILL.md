---
name: spec-implementar
description: Implementa uma spec aprovada do Runa do início ao fim: gera plano.md e tarefas.md a partir dos templates, segue TDD critério a critério (teste vermelho, código, teste verde), respeita a arquitetura por domínios e isolamento por userId/CASL, valida testes e builds no backend e frontend e conclui a spec movendo para .spec/done/. Use quando o desenvolvedor pedir para implementar, executar ou continuar uma spec pelo id.
argument-hint: "<id da spec> [tarefa inicial, ex. T020]"
disable-model-invocation: true
---

# /spec-implementar — da spec aprovada ao código testado (Runa)

Spec: **$ARGUMENTS**

## 1. Pré-condições

1. Localize a pasta da spec em `c:/projetos/editorial-backend/.spec/todo/<id>-*/spec.md`.
2. Verifique se `status` no frontmatter é `aprovada` ou `em-andamento` e se não restam `❓` abertos na seção 10. Caso contrário, pare e informe o que falta.
3. Verifique se todas as dependências em `depende_de` já estão em `.spec/done/`.
4. Se `status: aprovada`, atualize para `status: em-andamento` e `atualizado: <hoje>`.

## 2. Leitura obrigatória

Leia:
- `c:/projetos/editorial-backend/.spec/config.json`
- `c:/projetos/editorial-backend/.spec/constituicao.md`
- O `spec.md` da spec atual
- Os arquivos dos domínios impactados em `editorial-backend/src/domains/<dominio>/` e `editorial-frontend/domains/<dominio>/`

## 3. Plano, tarefas e implementação (TDD)

1. Se `plano.md` e `tarefas.md` não existirem na pasta da spec, crie-os a partir de `c:/projetos/editorial-backend/.spec/_templates/`:
   - `plano.md`: abordagem técnica por domínio, checklist da constituição e mapa `CA -> teste`.
   - `tarefas.md`: apenas as fases dos apps tocados (`editorial-backend` e/ou `editorial-frontend`).
2. Mostre um resumo curto (5 linhas) do plano ao desenvolvedor e siga a implementação sem pausar (a aprovação humana já foi dada na spec).
3. Execute as tarefas na ordem (`backend -> frontend`):
   - Para cada critério de aceite testável: escreva o teste com o ID do CA no nome, rode para confirmar a falha pelo motivo certo, implemente o mínimo limpo dentro do domínio correto, rode novamente para confirmar verde.
   - Respeite rigorosamente:
     - Isolamento por `userId` (`req.user.id`, nunca payload) e RBAC CASL.
     - Chamadas de IA passando por `src/domains/ai/ai.service.ts` (nunca SDK direto no controller).
     - Sanitização de dados sensíveis e proteção de rotas públicas com rate limit.
   - Marque `[x]` em `tarefas.md` apenas depois que os testes/checks da tarefa passarem.

## 4. Validação obrigatória

- **Backend (`c:/projetos/editorial-backend`):**
  - `npm test` (no Windows PowerShell: `npm.cmd test`) — 100% verde.
  - `npx tsc --noEmit` (no Windows PowerShell: `npx.cmd tsc --noEmit`) — zero erros.
- **Frontend (`c:/projetos/editorial-frontend`):**
  - `npm test` (`npm.cmd test`) — 100% verde.
  - `npm run build` (`npm.cmd run build`) — `tsc && vite build` sem erros.

## 5. Revisão de segurança e conclusão

1. Revise todos os arquivos tocados conferindo:
   - Todos os CAs da seção 9 cobertos e verdes.
   - Nenhuma regressão de isolamento por usuário, CASL, XSS ou vazamento de segredos.
   - Todos os checkboxes `[x]` marcados em `tarefas.md`.
2. Atualize o frontmatter de `spec.md` (`status: concluida`, `atualizado: <hoje>`, `concluido: <hoje>`) e registre a conclusão na seção 11 (Histórico).
3. Mova a pasta da spec de `.spec/todo/<id>-<slug>` para `.spec/done/<id>-<slug>`.

## Relatório final

Apresente ao desenvolvedor:
- ID e título da spec concluída.
- Domínios e arquivos alterados (com links clicáveis).
- Resultado real dos testes e builds executados no backend e frontend.
- Critérios de aceite cobertos e eventuais melhorias identificadas fora do escopo (sugeridas para futuras specs).
