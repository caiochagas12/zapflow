---
type: object
status: candidate
universe: live
revision: working-tree-r06
verified: 2026-12-15
---
# Espaço operacional

`operations-workspace` deriva indicadores e listagens a partir de `orders` e `order_lines`, excluindo cancelados e concluídos. A logística tem estado próprio (`preparacao`, `retirada`, `entrega`, `entregue`) e histórico; pagamentos, estoque e produção não são duplicados. A duplicação copia apenas itens e snapshots, criando nova identidade. [operations-workspace](../../../server/operations-workspace.mjs) · [MesaModule](../../../src/components/MesaModule.tsx) · [KanbanModule](../../../src/components/KanbanModule.tsx)
