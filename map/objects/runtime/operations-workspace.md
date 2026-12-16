---
type: object
status: verified
universe: live
revision: working-tree-r10
verified: 2026-12-16
---
# Espaço operacional

`operations-workspace` deriva indicadores e listagens a partir de `orders` e `order_lines`, excluindo cancelados e concluídos. A logística tem estado próprio (`preparacao`, `retirada`, `entrega`, `entregue`) e histórico; pagamentos, estoque e produção não são duplicados. A duplicação copia apenas itens e snapshots, criando nova identidade. O calendário mensal de entregas reutiliza a mesma listagem autorizada e navega diretamente para o pedido. [operations-workspace](../../../server/operations-workspace.mjs) · [MesaModule](../../../src/components/MesaModule.tsx) · [KanbanModule](../../../src/components/KanbanModule.tsx)

R10 `workspaceSummary(req)` e `/api/operations/orders` filtram pedidos pelo alcance de `funil`; a busca aplica alcance independente a `propostas` e `clientes` e requer acesso ao módulo antes de retornar esses tipos. Resultados de propostas não carregam valor quando `verValores` está desativado. `artworkPending` e o filtro `approval=pending` consideram a maior versão por item/personalização, incluindo rejeição vigente como retrabalho, e excluem pedidos cancelados/concluídos. `artwork=create` lista personalizações sem versão. `production=waiting` e `stageSet` filtram etapas atuais por linha no modo itemizado. `logistics=retirada` exige quantidades concluídas e estágio de conferência/embalagem ou posterior. `remainingByProduct` mantém `{product, remaining}`; `remainingByCategory` agrega unidade e categoria, usando `Avulsos` para linhas sem `product_id`.`
