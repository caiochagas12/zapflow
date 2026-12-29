---
type: object
status: verified
universe: live
revision: e5ffad6573ca8a72e6a099f57312fbf83cc681c2
verified: 2026-12-16
---
# Espaço operacional

`operations-workspace` deriva indicadores e listagens a partir de `orders` e `order_lines`. Pedidos concluídos podem continuar na consulta geral quando aguardam retirada/entrega, mas ficam fora dos indicadores e filtros de prazo e da fila de retirada. Cancelados ficam fora das listas operacionais. A logística tem estado próprio (`preparacao`, `retirada`, `entrega`, `entregue`) e histórico; pagamentos, estoque e produção não são duplicados. A duplicação copia apenas itens e snapshots, criando nova identidade. O calendário mensal de entregas reutiliza a mesma listagem autorizada e navega diretamente para o pedido. [operations-workspace](../../../server/operations-workspace.mjs) · [MesaModule](../../../src/components/MesaModule.tsx) · [KanbanModule](../../../src/components/KanbanModule.tsx)

`workspaceSummary(req)` e `/api/operations/orders` filtram pedidos pelo alcance de `funil`. A busca global localiza qualquer linha do pedido e aplica alcance independente a propostas e clientes. A consulta de arte compartilha `artworkTasks` e os filtros `artwork=create|pending|rejected|revision_requested`, excluindo pedidos cancelados e concluídos. `production=waiting` conta saldo em Recebido, Criação, Aprovação ou Fila de produção. `stageSet` resolve as etapas atuais por linha no modo itemizado. `logistics=retirada` exclui concluídos e exige quantidades concluídas e estágio de conferência/embalagem. `deadline=overdue|today|upcoming` também exclui concluídos. `remainingByProduct` mantém `{product, remaining}`; `remainingByCategory` agrega categoria e unidade, usa `Avulsos` como fallback e abre somente pedidos com saldo no par selecionado. Listagem e calendário compartilham o mesmo total autorizado e a mesma ordenação paginada.

`/api/operations/orders?sort=created_desc` coloca `created_at` mais recente primeiro para a tela Pedidos; os demais usos mantêm a ordenação de prazo do calendário. A etapa visual vem do `productionSummary` compartilhado, que pode projetar conclusão por quantidades sem reescrever `orders.op_stage` nem o histórico. A rota logística exige `summary.complete` e ausência de bloqueios antes de persistir `entregue`.

A listagem de Pedidos apresenta Valor e Status adjacentes, com etapa efetiva e texto logístico em uma única linha quando pronto ou concluído. Na ficha aberta por Pedidos, logística e controles produtivos são somente leitura; na Produção, a ficha mantém os controles autorizados de etapa, progresso e logística. O estado derivado `logistics_display_state=em_andamento` não sobrescreve a logística persistida. Prazo ausente mantém travessão. [EVAL](../../../scripts/test-pedidos-status-read-only.mjs).

A listagem de Pedidos aplica os filtros de busca e alcance antes das etapas: "stage" seleciona a etapa efetiva agregada de "productionSummary.order_stage"; "stageSet" preserva a consulta de etapas efetivas dos itens, mas pedidos efetivamente concluídos só aparecem em Concluído. "stageCounts" conta cada pedido autorizado uma vez por etapa agregada sem os filtros stage/stageSet e antes da paginação; "stageTotal" é sua soma, "total" e "pages" refletem os filtros de etapa aplicados. Mantém a exclusão anterior de pedidos cancelados e não grava estados legados. [EVAL HTTP](../../../scripts/test-order-effective-stage-filters.mjs).

Os indicadores e filtros de prazo (Atrasados, Hoje, Próximos) e Aguardando retirada excluem pedidos efetivamente concluídos antes de contar/paginar, mantendo pedidos reabertos e retirada condicionada à produção pronta. O filtro por intervalo de datas explícito e as outras filas permanecem com seu contrato anterior. [EVAL](../../../scripts/test-order-effective-stage-filters.mjs).
