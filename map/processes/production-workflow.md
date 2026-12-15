# Processo: produção

Pedidos percorrem etapas produtivas configuráveis, mantendo compatibilidade com os
IDs antigos. Saltos exigem motivo e autorização; rework e cancelamento preservam o
histórico. A entrega/conclusão é recusada para pedidos acompanhados com quantidades
pendentes ou bloqueios abertos.

O progresso é por linha, sem criar unidades artificiais para pedidos homogêneos.
Checklists são instanciados a partir do produto e guardam um snapshot da versão do
modelo. Comercial, financeiro e estoque continuam fontes independentes.

Fontes: [production-workflow](../../server/production-workflow.mjs) · [kanban](../../server/kanban.mjs) · [KanbanModule](../../src/components/KanbanModule.tsx)
