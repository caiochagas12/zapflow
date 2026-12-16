---
type: process
status: verified
universe: live
revision: ac88393a6a19aeb5530b0f1eed51c76720ac65ea
verified: 2026-12-16
---
# Criação, atualização e recuperação de pedido multi-item

1. O payload é normalizado em linhas e convertido deterministicamente para centavos.
2. Pedido, linhas, estoque, snapshot, recebível e pagamento inicial são gravados na mesma transação local.
3. Consumidores legados recebem o formato existente acrescido de `items`; nenhum PATCH legado pode truncar linhas de um pedido multi-item.
4. Cancelamento, confirmação e reabertura percorrem cada linha, usando dedupe por linha e preservando snapshots.
5. O total acordado é a soma dos subtotais das linhas menos desconto mais frete. O preço negociado fica na linha; o preço do catálogo não muda.
6. Backfill repetido só cria linhas ausentes. Registros inválidos ficam em `order_line_migration_issues` para correção explícita.

Fontes: [order-lines](../../server/order-lines.mjs) · [orders API](../../server/index.mjs) · [kanban](../../server/kanban.mjs) · [catalog lifecycle](../../server/catalog-v3.mjs)
