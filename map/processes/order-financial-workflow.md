---
type: process
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Processo: financeiro do pedido

Cada pedido congela a condição de pagamento (50% por padrão, 100% antecipado,
100% na entrega ou valor customizado). O recebimento reduz o saldo em aberto, mas
cancelamento não estorna automaticamente. A produção efetiva exige o sinal ou uma
exceção autorizada, com ator, motivo e data; nenhuma exceção marca o recebível como
pago.

Em R08, todo pedido novo recebe termos persistidos, inclusive quando a criação manual
omite `payment_terms`. O padrão é `upfront_50`. Pedidos legados sem política
persistida mantêm a compatibilidade. O sinal usa o total acordado após desconto e
frete. O recebimento inicial é registrado em `fin_entry_payments` na transação de
criação. Uma repetição com o mesmo `client_request_id` não cria outro pedido nem
pagamento; um payload diferente com a mesma chave recebe conflito.

Fontes: [order-financial-workflow](../../server/order-financial-workflow.mjs) · [finance-v3](../../server/finance-v3.mjs) · [production workflow](../../server/production-workflow.mjs)
