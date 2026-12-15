---
type: object
status: verified
universe: live
revision: working-tree-r02
verified: 2026-12-15
---
# Orçamento comercial

`proposals` continua sendo a entidade de orçamento. `proposta_itens` guarda os itens negociados em centavos e `commercial_stage` separa o Kanban comercial do status legado do documento. Perdas ficam no histórico com motivo opcional; `order_id` é a associação única para conversão. [commercial-workflow:initCommercialWorkflowSchema](../../../server/commercial-workflow.mjs#L22) · [contratos:salvarItens](../../../server/contratos.mjs#L176)

Conversão aceita os itens e snapshots negociados, cria o pedido canônico do R01 e retorna o pedido existente em chamadas repetidas. Quando já existe contrato, o pedido não cria um segundo recebível. [commercial-workflow:convertProposalToOrder](../../../server/commercial-workflow.mjs#L154)
