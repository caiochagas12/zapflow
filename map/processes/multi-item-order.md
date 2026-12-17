---
type: process
status: verified
universe: live
revision: ac88393a6a19aeb5530b0f1eed51c76720ac65ea
verified: 2026-12-16
---
# Criação, atualização e recuperação de pedido multi-item

## Inclusão e exclusão de itens no pedido pago

Na implementação local, a [ficha de itens](../../src/components/OrderExchangePanel.tsx) usa GET e POST em `/api/orders/:id/exchanges`. A [rota](../../server/order-exchanges.mjs) confere a versão do pedido e mantém a linha original cancelada. O POST aceita `action: remove` para retirar uma linha pendente e `action: add` para incluir uma linha com ID próprio. O último item ativo só pode ser removido após incluir outro. O snapshot do lado ausente é nulo. O histórico em `order_line_exchanges` registra os dois itens e os totais antes e depois. A alteração, o estoque e a atualização do recebível ficam na mesma transação.

O [financeiro](../../server/finance-v3.mjs) preserva o valor recebido. A diferença positiva fica a receber até registrar o pagamento em `/api/orders/:id/payment`. Se o pagamento falhar depois da troca, registre só o recebimento. Uma diferença a favor do cliente não gera estorno automático. O [teste HTTP isolado](../../scripts/test-order-exchange-api.mjs) cobre saldo, quitação posterior, crédito, preço igual e reversão por falta de estoque.

1. O payload é normalizado em linhas e convertido deterministicamente para centavos.
2. Pedido, linhas, estoque, snapshot, recebível e pagamento inicial são gravados na mesma transação local.
3. Consumidores legados recebem o formato existente acrescido de `items`; nenhum PATCH legado pode truncar linhas de um pedido multi-item.
4. Cancelamento, confirmação e reabertura percorrem cada linha, usando dedupe por linha e preservando snapshots.
5. O total acordado é a soma dos subtotais das linhas menos desconto mais frete. O preço negociado fica na linha; o preço do catálogo não muda.
6. Backfill repetido só cria linhas ausentes. Registros inválidos ficam em `order_line_migration_issues` para correção explícita.

Fontes: [order-lines](../../server/order-lines.mjs) · [orders API](../../server/index.mjs) · [kanban](../../server/kanban.mjs) · [catalog lifecycle](../../server/catalog-v3.mjs)
