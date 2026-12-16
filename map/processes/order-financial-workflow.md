---
type: process
status: verified
universe: live
revision: 80b211fea877b8e664d1b51d837091b2eccf6ee9
verified: 2026-12-16
---
# Processo: financeiro do pedido

Na R18, a ficha financeira permite confirmar um custo unitário por item avulso. Um valor zero exige registro explícito. Enquanto faltar um custo, a margem fica “A apurar”. O sistema multiplica o custo unitário pela quantidade e soma os custos diretos confirmados uma vez. Uma venda de R$ 100 com custo unitário zero e R$ 40 de custo direto resulta em 60% de margem bruta. [Painel](../../src/components/OrderFinancialPanel.tsx) · [Cálculo e autorização](../../server/order-financial-workflow.mjs) · [Teste](../../scripts/test-financial-workflow-r04.mjs)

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
