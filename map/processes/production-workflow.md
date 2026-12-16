---
type: process
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Processo: produção

Pedidos percorrem etapas produtivas configuráveis, mantendo compatibilidade com os
IDs antigos. Saltos exigem motivo e autorização; rework e cancelamento preservam o
histórico. A entrega/conclusão é recusada para pedidos acompanhados com quantidades
pendentes ou bloqueios abertos.

O progresso é por linha, sem criar unidades artificiais para pedidos homogêneos.
Checklists são instanciados a partir do produto e guardam um snapshot da versão do
modelo. Comercial, financeiro e estoque continuam fontes independentes.

Em R08, todo pedido novo entra com política de pagamento explícita. A produção
consulta o sinal recebido no livro financeiro ou uma exceção autorizada com ator,
motivo e data. Uma exceção permite o avanço sem reduzir a dívida. Pedidos legados
sem política persistida mantêm o comportamento anterior.

Fontes: [production-workflow](../../server/production-workflow.mjs) · [kanban](../../server/kanban.mjs) · [KanbanModule](../../src/components/KanbanModule.tsx)
