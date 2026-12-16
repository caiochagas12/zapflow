---
type: object
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Workflow produtivo

O pedido continua sendo a unidade operacional; `orders.op_stage` preserva os IDs
legados (`recebido`, `preparo`, `entrega`, `concluido`) e recebe etapas produtivas
adicionais. A configuração de `operational_stages` permite rótulo, cor e desativação
sem trocar a fonte de verdade.

`order_lines` guarda progresso (`ordered_qty`, `completed_qty`, `cancelled_qty`),
com quantidade restante derivada. Bloqueios são persistidos em
`production_blockers`; modelos e instâncias imutáveis de checklist ficam em
`production_checklist_templates` e `production_checklists`. A movimentação continua
transacional no Kanban e é registrada em `kanban_history`.

Fontes: [production-workflow](../../../server/production-workflow.mjs) · [kanban](../../../server/kanban.mjs) · [orders API](../../../server/index.mjs) · [order-lines](../../../server/order-lines.mjs)
