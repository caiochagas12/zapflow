# Mapa do atendimento ZapFlow

- Acompanhar uma mensagem → [Entrada até resposta](processes/inbound-to-reply.md).
- Alterar seleção, aprovação ou catálogo → [Impactos e dependências](effects/CONTEXT.md).
- Investigar pausa → [Atendimento humano](processes/human-handoff.md).
- Localizar outros componentes → [Objetos](objects/runtime/_index.md) e [processos](processes/_index.md).
- Criar pedido operacional → [Criação manual R08](processes/manual-order-creation.md).
- Acompanhar orçamento, perda e conversão → [Orçamento até pedido](processes/commercial-workflow.md).
- Conferir evidência e atualizar → [Contrato do mapa](CONTEXT.md).
- Executar o E2E isolado → `npm run e2e:r07.2a` com `E2E_BASE_URL` apontando para uma instância descartável.
- Matriz E01–E14 → `npm run e2e:r07.2c` com `E2E_BASE_URL` apontando para uma instância descartável.
- Ensaio de migração/recuperação → `npm run migration:r07.3` em volume descartável, sem usar `data/` operacional.

Base de revisão: R08 `3b4d158577c87b52371826a3caa7e0142580fc57`, verificada
em 2026-12-15. As revisões seguintes deste mapa são commits locais confirmados:
R08.1B `ac88393a6a19aeb5530b0f1eed51c76720ac65ea`, R09
`d06f0b7c74f2d48626cbc4dc925d84b317360dd1`, R10 `765b047f9998fae313d665a2c3ef629c9272d221`
com correção de filtros `07c1e085150e5e971ac0c0d5ac22dea321007748`, e R11
`15ee695c097ae7c8d4e1df23b8f75e599e88ffbc`. `verified` significa conferido por
símbolos e chamadores na revisão indicada; cartões R08 mantêm a data de
verificação 2026-12-15 e os cartões atualizados apontam SHA e data reais. `candidate`
descreve ausência na revisão-base; código implementado e conectado na revisão
posterior passa a `verified`.

R09 adiciona controle de etapa por item, persistido em `order_lines`, com histórico e versão agregada. Pedidos sem controle individual mantêm o fluxo por pedido.

R10 amplia a bancada operacional e a busca global; prazos e retirada excluem concluídos e a navegação dos indicadores foi percorrida em navegador. R11 gera PDFs nativos paginados; a OS interna mantém a ficha técnica acessível a produção e oculta custos sem acesso financeiro. Indicadores e listas respeitam alcance por módulo; mantenha `remainingByProduct` compatível e use `remainingByCategory` para categorias, com `Avulsos` quando não há produto catalogado.

R12–R17 ampliam o [fluxo produtivo](processes/production-workflow.md). Consulte o fluxo antes de alterar aprovação, saldos, filtros da Bancada ou permissões de produção. O ensaio completo do pedido multi-item em memória roda com `node scripts/e2e-r17-dartes.mjs` depois do build do frontend.
