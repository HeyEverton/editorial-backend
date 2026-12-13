---
id: "{{id}}"
titulo: {{titulo}}
status: rascunho
apps: [{{apps}}]
dominios: [{{dominios}}]
tipo: {{tipo}}
prioridade: {{prioridade}}
depende_de: [{{depende_de}}]
criado: {{data}}
atualizado: {{data}}
concluido:
---

# {{id}} — {{titulo}}

## 1. Contexto e problema

<!-- Por que isso existe? Quem é afetado e como? Referencie arquivos de backend/frontend. -->

## 2. Objetivos

-

## 3. Fora de escopo

-

## 4. Histórias de usuário

- Como <papel (usuário gratuito, assinante Pro, cliente público, admin)>, quero <ação>, para <benefício>.

## 5. Requisitos

### Requisito: <nome curto>

O sistema SHALL ...

#### Cenário: <nome>

- WHEN ...
- THEN ...

## 6. Contrato da API

| Método | Caminho | Auth | Permissão (CASL / Plano) | Rate Limit | Observação |
|---|---|---|---|---|---|
| POST | /api/... | JWT | `checkPermission(...)` | padrão | novo |

## 7. Modelo de dados (Prisma / MySQL)

<!-- Alterações em prisma/schema.prisma, migrations ou ensureSchema.ts (modo aditivo). -->

## 8. Isolamento, segurança e planos

- **Isolamento por usuário (`userId`):** de onde vem o dono do recurso (sempre `req.user.id`).
- **Autorização e limites de plano:** permissões CASL e regras em `planLimits.ts`.
- **Validação e sanitização:** regras contra XSS/SQLi/payloads abusivos.
- **Superfície pública:** rotas sem login, rate limiter e campos expostos.
- **Impacto em IA / Infra (Railway):** custo estimado, perfil de modelo usado e telemetria no Telescope.

## 9. Critérios de aceite

| CA | Critério | Camada | Teste |
|---|---|---|---|
| CA-01 | | api:unit | src/__tests__/security.regression.test.ts |
| CA-SEC-01 | Usuário B não consegue ler, editar ou excluir recurso do usuário A (retorna 404/403) | api:unit | src/__tests__/security.regression.test.ts |

## 10. Questões em aberto

- ❓

## 11. Histórico

| Data | Quem | O quê |
|---|---|---|
| {{data}} | dev | Spec criada |
