---
type: object
status: verified
universe: live
revision: working-tree-r08
verified: 2026-12-15
---
# Pedido e linhas de pedido

`orders` preserva a identidade, o estágio operacional e o agregado compatível. `order_lines` é a fonte canônica dos itens, quantidades, valores em centavos, custo histórico e estado de estoque por item. A inicialização faz backfill idempotente dos pedidos legados e registra inconsistências em `order_line_migration_issues`. [order-lines:initOrderLinesSchema](../../../server/order-lines.mjs#L5) · [index:orders](../../../server/index.mjs#L421)

As rotas existentes continuam aceitando o formato de item único. A criação aceita `items[]`, retorna as linhas e sincroniza o agregado na mesma transação. Alterações legadas não podem substituir silenciosamente um pedido multi-item; nesses casos a API exige `items[]`. [index:POST /api/orders](../../../server/index.mjs#L1778) · [index:PATCH /api/orders/:id](../../../server/index.mjs#L1852)

Preço e custo históricos não são recalculados a partir do catálogo atual. Financeiro permanece no nível do pedido (`fin_entries`) e estoque/snapshots são deduplicados por linha. [catalog-v3:applyOrderStockLifecycle](../../../server/catalog-v3.mjs#L1031) · [finance-v3:syncOrderToFinance](../../../server/finance-v3.mjs#L302)

Em R08, `orders.subtotal_cents`, `discount_cents` e `freight_cents` guardam o ajuste comercial. `total_amount` é sempre a soma de `order_lines.line_total_cents` menos desconto mais frete. `composition_json` também preserva especificação e os indicadores de personalização e aprovação de arte. [Criação manual](../../processes/manual-order-creation.md)
