# Constituição do Projeto Runa

Princípios invioláveis que toda spec e implementação devem respeitar:

1. **Arquitetura por domínios:**
   - Backend em `src/domains/<dominio>/` e utilitários comuns em `src/shared/`.
   - Frontend em `domains/<dominio>/` e componentes/primitivos comuns em `shared/`.
   - Nunca jogar arquivos novos soltos em pastas genéricas na raiz.

2. **Isolamento por usuário e autorização (CASL RBAC):**
   - Toda leitura, edição ou exclusão de recurso privado (projetos, clientes, briefings, transações) DEVE filtrar por `userId` vindo do token JWT (`req.user.id`), **nunca** confiar em `userId` vindo do payload.
   - Rotas administrativas exigem `authenticateToken` + `checkPermission(...)` + validação `isAdminUser`.
   - Rotas públicas (`/api/public/*`) devem ter rate limiting e nunca vazar dados privados ou credenciais.

3. **Qualidade e performance de IA:**
   - Toda chamada de IA passa pela camada abstraída `src/domains/ai/ai.service.ts` (`generateWithAI` / `streamWithAI`), nunca instanciando SDK de provedor diretamente em controllers.
   - Usar perfis adequados (`fast`, `balanced`, `strategic`) e respeitar o Circuit Breaker.

4. **Testes e builds obrigatórios:**
   - Backend: `npm test` + `npx tsc --noEmit` verdes.
   - Frontend: `npm test` + `npm run build` verdes.

5. **Observabilidade e privacidade:**
   - Nunca logar nem expor senhas, tokens JWT, chaves de API, CPF ou payloads sensíveis sem sanitização (`sanitizePayload` no Runa Telescope).
