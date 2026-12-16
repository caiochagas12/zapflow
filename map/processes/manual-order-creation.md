---
type: process
status: verified
universe: live
revision: ac88393a6a19aeb5530b0f1eed51c76720ac65ea
verified: 2026-12-16
---
# Criação manual de pedido operacional

O formulário [NewOrderForm](../../src/components/NewOrderForm.tsx) cria pedidos sem orçamento prévio. Seleciona ou cadastra um cliente na unidade, mostra seus últimos pedidos, aceita várias linhas com preço negociado, especificação e indicadores de personalização/arte, e mostra subtotal, desconto, frete, sinal e saldo antes de gravar. O preço do catálogo permanece separado do preço histórico da linha. O pedido guarda prazo combinado, data do evento, prioridade, responsável, logística e instruções. O servidor valida os vínculos da unidade e usa a identidade autenticada como responsável padrão.

A rota [POST /api/orders](../../server/index.mjs) valida o payload e grava cliente novo, pedido, linhas, termos, reserva de estoque, recebível e pagamento inicial em uma transação. `client_request_id` evita repetição e rejeita reutilização com outro payload. O recebível é sincronizado uma vez por origem. O pagamento inicial usa [registerEntryPayment](../../server/finance-v3.mjs), com registro real no livro financeiro. O total acordado é a soma das linhas menos desconto mais frete, em centavos. [syncLegacyOrderAggregate](../../server/order-lines.mjs) mantém esse cálculo nas atualizações.

Pedidos legados persistidos sem política continuam sem bloqueio de sinal. Pedido novo sem termos recebe `upfront_50`. Conversão de orçamento e duplicação inicializam termos; nenhuma delas transforma exceção de produção em recebimento. [Testes R08](../../scripts/test-r08-order-creation.mjs) cobrem os cenários de API, inclusive rollback com falha induzida de pagamento. [E2E R08](../../scripts/e2e-r08.mjs) percorre o formulário no desktop e no celular.
