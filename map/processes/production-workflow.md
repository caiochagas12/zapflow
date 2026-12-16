---
type: process
status: verified
universe: live
revision: d06f0b7c74f2d48626cbc4dc925d84b317360dd1
verified: 2026-12-16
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

R09 habilita opcionalmente controle de etapa por item. `orders.production_mode` seleciona o modo e `order_lines.production_stage` persiste cada etapa; pedidos legados e novos sem esse modo continuam no Kanban por pedido. Movimentação por item valida versão agregada, transição, sinal, arte da linha e bloqueios, registra histórico com `lineId` e sincroniza a etapa do pedido quando todos os itens alinham. Pedido divergente não pode ser movido em bloco; reordenar na mesma coluna não altera etapas. O modo por pedido só pode ser retomado quando as linhas estão alinhadas. Conclusão verifica quantidades mesmo em pedido itemizado de uma linha; item com histórico produtivo não pode ser removido.
