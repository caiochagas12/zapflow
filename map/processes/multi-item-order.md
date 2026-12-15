---
type: process
status: verified
universe: live
revision: working-tree-r01
verified: 2026-12-15
---
# Criação, atualização e recuperação de pedido multi-item

1. O payload é normalizado em linhas e convertido deterministicamente para centavos.
2. Pedido, linhas, estoque, snapshot e agregado financeiro são gravados na mesma transação local.
3. Consumidores legados recebem o formato existente acrescido de `items`; nenhum PATCH legado pode truncar linhas de um pedido multi-item.
4. Cancelamento, confirmação e reabertura percorrem cada linha, usando dedupe por linha e preservando snapshots.
5. Backfill repetido só cria linhas ausentes. Registros inválidos ficam em `order_line_migration_issues` para correção explícita.

Fontes: [order-lines](../../server/order-lines.mjs) · [orders API](../../server/index.mjs#L1778) · [kanban](../../server/kanban.mjs#L280) · [catalog lifecycle](../../server/catalog-v3.mjs#L1031)
