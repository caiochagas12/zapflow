---
type: object
status: verified
universe: live
revision: 12a5331b42734597a4c6e2ea028c5c0f0f35a969
verified: 2026-12-17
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

`updateProductionProgress` usa a versão agregada para registrar as quantidades por linha. A autorização de arte nas movimentações, baixa e entrega vem de `assertArtworkAuthorized`. Seu conjunto de tarefas, definido em `artworkTasks`, é consumido também pelas consultas da Bancada. `maskProductionCosts` controla a exposição de custos por sessão no resumo de produção. [Arte e anexos](../../../server/order-assets.mjs) · [Bancada](../../../server/operations-workspace.mjs) · [Financeiro do pedido](../../../server/order-financial-workflow.mjs)

O arraste em [KanbanModule](../../../src/components/KanbanModule.tsx) usa `PATCH /api/production/orders/:id/stage-group` em modo itemizado para mover o grupo da etapa de origem.

`productionSummary` deriva a etapa efetiva de conclusão a partir das quantidades: saldo zero com pelo menos uma unidade produzida expõe `order_stage='concluido'` e projeta linhas produzidas como `production_stage='concluido'` sem alterar o histórico de movimentos. A lista e o Kanban usam esse resumo; entrega logística falha enquanto `complete` for falso ou houver bloqueio. A lista ordena `created_at DESC` via `sort=created_desc`.

A reabertura confirmada de um pedido concluído utiliza orders.production_reopened para preservar a etapa escolhida mesmo com saldo produtivo zero. O servidor exige confirmação explícita e versão agregada, registra a movimentação e, se já estava entregue, reverte a logística para preparação com histórico da entrega anterior, sem alterar quantidades, recebíveis ou estoque. A conclusão explícita ou um novo registro autorizado de entrega desativa a reabertura. Produção/Pedidos usam production.order_stage como etapa efetiva; grupos itemizados concluídos consideram apenas linhas não integralmente canceladas ao reabrir e reconcluir. [EVAL API](../../../scripts/test-reopen-completed-order.mjs) e [EVAL Chromium](../../../scripts/test-reopen-completed-order-ui.mjs).

Exclusivamente no laboratório Asaas Sandbox de crédito, a captura CONFIRMED conciliada do sinal pode satisfazer o bloqueio financeiro sem baixa contábil. O resumo distingue cartão aprovado aguardando liquidação de recebido. Revisão de cartão bloqueia novos avanços; não altera a autorização de arte nem quantidades/estoque. [Financeiro](order-financial-workflow.md).
