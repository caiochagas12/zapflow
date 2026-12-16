---
type: process
status: verified
universe: live
revision: beb2d05a263cd950f59b5d88c46405b96a31e53d
verified: 2026-12-16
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

O painel de pedido mostra saldo, sinal pendente, custo total, lucro, margem e histórico. Financeiro com permissão de criação lança custos diretos. A exceção de sinal exige gestão com acesso financeiro e grava o identificador do ator e o motivo. Custos e margem ficam a apurar enquanto houver custo desconhecido ou estimado. [Painel financeiro](../../src/components/OrderFinancialPanel.tsx) · [Teste financeiro](../../scripts/test-financial-workflow-r04.mjs)

Fontes: [order-financial-workflow](../../server/order-financial-workflow.mjs) · [finance-v3](../../server/finance-v3.mjs) · [production workflow](../../server/production-workflow.mjs)
