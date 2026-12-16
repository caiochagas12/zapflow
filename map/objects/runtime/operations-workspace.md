---
type: object
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Espaço operacional

`operations-workspace` deriva indicadores e listagens a partir de `orders` e `order_lines`, excluindo cancelados e concluídos. A logística tem estado próprio (`preparacao`, `retirada`, `entrega`, `entregue`) e histórico; pagamentos, estoque e produção não são duplicados. A duplicação copia apenas itens e snapshots, criando nova identidade. O calendário mensal de entregas reutiliza a mesma listagem autorizada e navega diretamente para o pedido. [operations-workspace](../../../server/operations-workspace.mjs) · [MesaModule](../../../src/components/MesaModule.tsx) · [KanbanModule](../../../src/components/KanbanModule.tsx)
