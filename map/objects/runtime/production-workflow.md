---
type: object
status: verified
universe: live
revision: d06f0b7c74f2d48626cbc4dc925d84b317360dd1
verified: 2026-12-16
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

No controle itemizado R09, `orders.production_mode='item'` ativa etapas independentes em `order_lines.production_stage`; `aggregate_version` protege alterações concorrentes. Linhas recentes sem etapa usam a etapa do pedido como fallback e recebem o valor ao sincronizar o agregado. `productionSummary`, `setProductionMode` e `moveProductionLine` expõem estado, ativação e avanço; mover todas as linhas para a mesma etapa alinha `orders.op_stage`. Versão de arte mais recente por linha/personalização, sinal e bloqueios continuam condicionando avanço. As rotas novas são `PATCH /api/production/orders/:id/mode` e `PATCH /api/production/orders/:id/lines/:lineId/stage`.
