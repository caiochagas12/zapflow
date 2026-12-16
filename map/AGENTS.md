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

Base de revisão: R08 `3b4d158577c87b52371826a3caa7e0142580fc57`, verificada
em 2026-12-15. `verified` significa conferido por símbolos e chamadores nessa
revisão. `working-tree-r08` identifica evidência de implementação local além da
base. `candidate` é integração explicitamente ausente na revisão-base; código
implementado e conectado deve ser classificado como `verified`.

R09 adiciona controle de etapa por item, persistido em `order_lines`, com histórico e versão agregada. Processo e efeitos documentam essa alteração local; pedidos sem controle individual mantêm o fluxo por pedido.

R10 amplia a bancada operacional e a busca global no checkout local. Indicadores e listas respeitam alcance por módulo; mantenha `remainingByProduct` compatível e use `remainingByCategory` para categorias, com `Avulsos` quando não há produto catalogado.
