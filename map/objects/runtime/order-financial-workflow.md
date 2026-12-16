---
type: object
status: verified
universe: live
revision: beb2d05a263cd950f59b5d88c46405b96a31e53d
verified: 2026-12-16
---
# Financeiro do pedido

`fin_entries` continua a fonte de verdade para recebíveis, pagamentos parciais e
estornos. O pedido guarda um snapshot imutável dos termos acordados e do sinal
necessário. Custos diretos manuais usam `order_direct_costs`; rentabilidade só é
calculada quando custos e snapshots estão confirmados.

Pedidos novos recebem termos explícitos. `fin_entries` recebe o total ajustado e
`fin_entry_payments` registra o recebimento inicial. A criação usa uma transação
única, e a chave de requisição impede pagamentos repetidos. Pedidos legados sem
termos persistidos continuam sujeitos à regra de compatibilidade. Exceções de
produção são expostas no resumo com ator, motivo e data, sem alterar a dívida.

`canSeeOrderFinance` pede `financeiro:ver` e `verValores` para sessões. `orderWithFinancialAccess` e `maskProductionCosts` aplicam a regra às respostas de bootstrap, lista e resumo da produção sem tocar nos dados gravados. O resumo autorizado expõe `directCosts` e `exceptionHistory`. [Teste de acesso por perfil](../../../scripts/test-order-documents-r11.mjs)

Fontes: [order-financial-workflow](../../../server/order-financial-workflow.mjs) · [finance-v3](../../../server/finance-v3.mjs) · [orders API](../../../server/index.mjs)
