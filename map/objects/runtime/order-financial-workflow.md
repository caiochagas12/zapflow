# Financeiro do pedido

`fin_entries` continua a fonte de verdade para recebíveis, pagamentos parciais e
estornos. O pedido guarda um snapshot imutável dos termos acordados e do sinal
necessário. Custos diretos manuais usam `order_direct_costs`; rentabilidade só é
calculada quando custos e snapshots estão confirmados.

Fontes: [order-financial-workflow](../../../server/order-financial-workflow.mjs) · [finance-v3](../../../server/finance-v3.mjs) · [orders API](../../../server/index.mjs#L1780)
