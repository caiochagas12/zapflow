---
type: object
status: verified
universe: live
revision: ac88393a6a19aeb5530b0f1eed51c76720ac65ea
verified: 2026-12-16
---
# Pedido e linhas de pedido

`orders` preserva a identidade, o estágio operacional e o agregado compatível. `order_lines` é a fonte canônica dos itens, quantidades, valores em centavos, custo histórico e estado de estoque por item. A inicialização faz backfill idempotente dos pedidos legados e registra inconsistências em `order_line_migration_issues`. [order-lines:initOrderLinesSchema](../../../server/order-lines.mjs) · [index:orders](../../../server/index.mjs)

As rotas existentes continuam aceitando o formato de item único. A criação aceita `items[]`, retorna as linhas e sincroniza o agregado na mesma transação. Alterações legadas não podem substituir silenciosamente um pedido multi-item; nesses casos a API exige `items[]`. [index:POST /api/orders](../../../server/index.mjs) · [index:PATCH /api/orders/:id](../../../server/index.mjs)

Preço e custo históricos não são recalculados a partir do catálogo atual. Financeiro permanece no nível do pedido (`fin_entries`) e estoque/snapshots são deduplicados por linha. [catalog-v3:applyOrderStockLifecycle](../../../server/catalog-v3.mjs) · [finance-v3:syncOrderToFinance](../../../server/finance-v3.mjs)

Em R08, `orders.subtotal_cents`, `discount_cents` e `freight_cents` guardam o ajuste comercial. `total_amount` é sempre a soma de `order_lines.line_total_cents` menos desconto mais frete. `composition_json` também preserva especificação e os indicadores de personalização e aprovação de arte. [Criação manual](../../processes/manual-order-creation.md)

PATCH multi-item reconcilia IDs explícitos e correspondências únicas antes de atualizar; preserva identidade de linhas e rejeita remoção com custo histórico, progresso ou vínculos. PATCH combinado com mudança de etapa roda em transação única, incluindo histórico, versão do agregado, linhas e valores; falha reverte o conjunto. Evidência de regressão em [R08.1B](../../../scripts/test-r081-line-identity.mjs), rota e reconciliação em [server/index.mjs](../../../server/index.mjs#L1922) e transação compartilhada em [server/kanban.mjs](../../../server/kanban.mjs#L329).
