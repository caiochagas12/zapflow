# Processo: financeiro do pedido

Cada pedido congela a condição de pagamento (50% por padrão, 100% antecipado,
100% na entrega ou valor customizado). O recebimento reduz o saldo em aberto, mas
cancelamento não estorna automaticamente. A produção efetiva exige o sinal ou uma
exceção autorizada, com ator, motivo e data; nenhuma exceção marca o recebível como
pago.

Fontes: [order-financial-workflow](../../server/order-financial-workflow.mjs) · [finance-v3](../../server/finance-v3.mjs) · [production workflow](../../server/production-workflow.mjs)
