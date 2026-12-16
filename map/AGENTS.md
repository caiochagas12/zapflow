# Mapa do atendimento ZapFlow

- Acompanhar uma mensagem → [Entrada até resposta](processes/inbound-to-reply.md).
- Alterar seleção, aprovação ou catálogo → [Impactos e dependências](effects/CONTEXT.md).
- Investigar pausa → [Atendimento humano](processes/human-handoff.md).
- Localizar outros componentes → [Objetos](objects/runtime/_index.md) e [processos](processes/_index.md).
- Criar pedido operacional → [Criação manual R08](processes/manual-order-creation.md).
- Conferir evidência e atualizar → [Contrato do mapa](CONTEXT.md).
- Executar o E2E isolado → `npm run e2e:r07.2a` com `E2E_BASE_URL` apontando para uma instância descartável.
- Matriz E01–E14 → `npm run e2e:r07.2c` com `E2E_BASE_URL` apontando para uma instância descartável.
- Ensaio de migração/recuperação → `npm run migration:r07.3` em volume descartável, sem usar `data/` operacional.

Base de revisão: HEAD R08 `3b4d158577c87b52371826a3aa7e0142580fc57`, verificado
em 2026-12-15. `verified` significa conferido por símbolos e chamadores nessa
revisão. `candidate` é somente integração ausente no código-base; não classificar
como candidate módulos implementados. Mudanças locais em `server/index.mjs` e
`server/kanban.mjs` são overlays e não alteram a identidade dos cards HEAD.
