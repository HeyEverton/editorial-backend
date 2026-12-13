# Tarefas — {{id}} {{titulo}}

## Fase 1 — Backend (`editorial-backend`)

- [ ] T010 Escrever testes dos critérios funcionais e de isolamento/segurança, falhando (CA-01, CA-SEC-01)
- [ ] T011 Implementar alterações em `prisma/schema.prisma` / `src/domains/<dominio>/` e rotas em `src/server.ts`
- [ ] T012 Rodar `npm test` e `npx tsc --noEmit` verdes

## Fase 2 — Frontend (`editorial-frontend`)

- [ ] T020 Implementar serviços/componentes em `domains/<dominio>/` (e `shared/` se reutilizável)
- [ ] T021 Escrever/atualizar testes unitários quando aplicável (`utils/*.test.mjs`)
- [ ] T022 Rodar `npm test` e `npm run build` verdes

## Fase 3 — Verificação final

- [ ] T030 Conferir todos os CAs da spec e atualizar o Histórico em `spec.md`
- [ ] T031 Mover a pasta da spec de `.spec/todo/` para `.spec/done/` com `status: concluida`
