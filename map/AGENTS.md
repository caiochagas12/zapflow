# Mapa do atendimento ZapFlow

- Acompanhar uma mensagem → [Entrada até resposta](processes/inbound-to-reply.md).
- Alterar seleção de agente → [Impacto e requisitos](effects/CONTEXT.md).
- Investigar pausa → [Atendimento humano](processes/human-handoff.md).
- Localizar outros componentes → [Objetos](objects/runtime/_index.md) e [processos](processes/_index.md).
- Criar pedido operacional → [Criação manual R08](processes/manual-order-creation.md).
- Conferir evidência e atualizar → [Contrato do mapa](CONTEXT.md).
- Executar o E2E isolado → `npm run e2e:r07.2a` com `E2E_BASE_URL` apontando para uma instância descartável.
- Matriz E01–E14 → `npm run e2e:r07.2c` com `E2E_BASE_URL` apontando para uma instância descartável.
- Ensaio de migração/recuperação → `npm run migration:r07.3` em volume descartável, sem usar `data/` operacional.

Esta cópia acompanha a árvore de integração baseada no upstream `89640d9` com
atualizações verificadas por card até R08. Cards `candidate` descrevem pontos
de integração ainda não confirmados na revisão indicada em cada card.
