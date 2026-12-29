---
type: process
status: verified
universe: live
revision: 12a5331b42734597a4c6e2ea028c5c0f0f35a969
verified: 2026-12-17
---
# Processo: produção

Na R19, a [ficha técnica](../../src/components/OrderTechnicalPanel.tsx) abre pelo pedido e reúne prazo, evento, responsável, prioridade e entrega. A [API técnica](../../server/order-technical.mjs) consulta as especificações por linha e o histórico de etapas, logística e edições técnicas. A gravação altera somente a especificação do item escolhido e conserva as exigências de arte e personalização. [Teste de isolamento entre pedidos](../../scripts/test-order-technical-api-r19.mjs)

Na R21, o [ensaio em Chromium](../../scripts/e2e-r17-dartes.mjs) usa dados fictícios. O proprietário registra custos e edita a ficha. Produção e atendimento com leitura de pedidos e sem acesso financeiro têm restrições verificadas pelo servidor. O ensaio não cadastra pedidos reais no piloto.

Pedidos percorrem etapas produtivas configuráveis, mantendo compatibilidade com os
IDs antigos. Saltos exigem autorização, com motivo opcional; rework e cancelamento preservam o
histórico. A entrega/conclusão é recusada para pedidos acompanhados com quantidades
pendentes ou bloqueios abertos.

O progresso é por linha, sem criar unidades artificiais para pedidos homogêneos.
Checklists são instanciados a partir do produto e guardam um snapshot da versão do
modelo. Comercial, financeiro e estoque continuam fontes independentes.

Em R08, todo pedido novo entra com política de pagamento explícita. A produção
consulta o sinal recebido no livro financeiro ou uma exceção autorizada com ator,
motivo e data. Uma exceção permite o avanço sem reduzir a dívida. As etapas anteriores ao trabalho produtivo (recebido, preparo, aprovação e fila de produção) não exigem o sinal; o primeiro avanço para em_producao exige sinal ou exceção, tanto por pedido quanto por item. Pedidos legados
sem política persistida mantêm o comportamento anterior.

Fontes: [production-workflow](../../server/production-workflow.mjs) · [kanban](../../server/kanban.mjs) · [KanbanModule](../../src/components/KanbanModule.tsx)

R09 habilita opcionalmente controle de etapa por item. `orders.production_mode` seleciona o modo e `order_lines.production_stage` persiste cada etapa; pedidos legados e novos sem esse modo continuam no Kanban por pedido. Movimentação por item valida versão agregada, transição, sinal, arte da linha e bloqueios, registra histórico com `lineId` e sincroniza a etapa do pedido quando todos os itens alinham. Pedido divergente não pode ser movido em bloco; reordenar na mesma coluna não altera etapas. O modo por pedido só pode ser retomado quando as linhas estão alinhadas. Conclusão verifica quantidades mesmo em pedido itemizado de uma linha; item com histórico produtivo não pode ser removido.

O painel do pedido permite registrar quantidades produzidas e canceladas, resolver bloqueios e marcar ou desmarcar tarefas de checklist. Um modelo novo é configurado na esteira e copiado em novos pedidos ao incluir o produto.

As etapas de criação e revisão ficam disponíveis antes da aprovação de arte. Entrada em produção, incremento da baixa produtiva e entrega verificam a versão vigente. Uma linha com exigência de aprovação e sem versão aparece em Arte a criar e bloqueia essas operações. Havendo personalizações individuais, cada uma tem seu próprio histórico de versões. A [regra e as filas de arte](../../server/order-assets.mjs) compartilham os mesmos destinos e estados com a [lista operacional](../../server/operations-workspace.mjs).

Quando o item exige personalização individual, a fila de produção, o avanço
produtivo, o incremento da baixa e a entrega exigem um nome preenchido por unidade
da quantidade pedida, mesmo sem exigência de arte. A personalização existente
com nome vazio pode ser corrigida informando o nome para a mesma unidade. O
registro mantém o identificador usado pelo histórico de arte. Se um PATCH avança
a etapa e edita a quantidade, o servidor também valida a quantidade final
antes de confirmar a transação. Registrar a entrega logística exige saldo
produtivo zerado e bloqueios operacionais resolvidos.

A Bancada conta itens com quantidade pendente nas etapas anteriores a Em produção. Os saldos por categoria e unidade incluem itens em andamento. A lista aplica busca por qualquer linha do pedido em conjunto com prazo, prioridade, responsável e pagamento. O calendário percorre todas as páginas do mês.

O [financeiro do pedido](../../src/components/OrderFinancialPanel.tsx) mostra saldo, custos, margem e histórico a quem tem acesso financeiro e pode ver valores. A [regra financeira](../../server/order-financial-workflow.mjs) registra ator, motivo e data da exceção de sinal. A exceção permite produzir mantendo o saldo do recebível em pedidos sem intenção automática de sinal da Clara. Uma intenção automática exige a confirmação vinculada e verificável, conforme o [fluxo de pagamento](../objects/runtime/order-financial-workflow.md). As respostas de bootstrap, lista e resumo de produção ocultam o custo para perfis sem esse acesso.

No Kanban, pedidos em modo item aparecem uma vez em cada etapa ocupada, com os respectivos produtos e quantidades. O valor integral fica na etapa consolidada. A ficha move uma linha e o arraste move o grupo da coluna de origem. O [ensaio R17](../../scripts/e2e-r17-dartes.mjs) verifica a separação e o reagrupamento dos produtos.

O resumo produtivo é a fonte comum para a etapa exibida na Produção e em Pedidos. Quando todas as unidades estiverem concluídas ou canceladas e houver ao menos uma unidade produzida, a etapa efetiva exibida é Concluído; itens totalmente cancelados não são promovidos a Concluído. A API de logística só aceita Entregue após a produção efetivamente concluída e sem bloqueios. Pedidos ordena pela criação mais recente primeiro; Concluído usa verde e Em produção usa âmbar. O EVAL da lista cobre a divergência entre etapa persistida e progresso produtivo, a entrega prematura, as cores e a ordem em [test-pedidos-list-ui](../../scripts/test-pedidos-list-ui.mjs).

R22–R25 permitem produtos sob encomenda sem alerta de estoque baixo, remoção protegida para preservar o histórico, e filtros operacionais no Kanban. R26–R28 refinam os controles de quantidade e os cartões produtivos; pedidos itemizados podem ser movidos em grupo por etapa, mantendo a separação quando os itens estão em colunas distintas. O cartão mostra os produtos e quantidades da etapa; a ficha mostra progresso por linha. Quantidades feitas e canceladas reduzem o saldo pendente, mas não significam a mesma coisa na interface. Para `ordered_qty > 0` e `cancelled_qty >= ordered_qty`, o item fica **Cancelado** nas abas Itens e Produção, não **Pronto**; não oferece seletor de etapa, inclusive após fechar e reabrir a ficha. Uma linha ativa, não integralmente cancelada, com saldo restante zero pode aparecer como Pronto em verde. [EVAL de cancelamento integral](../../scripts/e2e-production-cancelled-counter.mjs), verificado no SHA-base `7db8d94`. Se a produção avançar para conferência ou etapas posteriores com saldo restante, a ficha e o cartão exibem alerta visual de revisão. Fontes: [KanbanModule](../../src/components/KanbanModule.tsx) · [estilos](../../src/styles.css) · [kanban API](../../server/kanban.mjs).

Uma reabertura deliberada de Concluído/Entregue exige confirmação com a etapa de destino. O saldo produzido permanece, mas a etapa efetiva deixa de ser Concluído até nova conclusão explícita. A entrega registrada por engano é desfeita com histórico; um novo registro autorizado da entrega encerra a reabertura, mantendo as travas de saldo e bloqueios. A lista Pedidos e o Kanban leem o mesmo resumo. [EVAL](../../scripts/test-reopen-completed-order-ui.mjs).
