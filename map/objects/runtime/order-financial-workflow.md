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


## Pix de homologação da Clara

[Clara Pix](../../../server/clara-pix-homologation.mjs) cria a cobrança fictícia do sinal de 50% na mesma transação da criação de pedido de retirada com pagamento Pix, usando o valor do pedido persistido. Somente a unidade fictícia explicitamente autorizada (gate da [Clara](../../../server/clara-order-runtime.mjs), sem números WhatsApp) com clara_pix_homologation_enabled=true pode simular recebimento; desativado por padrão. A sessão do dono usa a ficha financeira e não informa valor, status, chave Pix nem referência externa. Não há QR pagável, credenciais, gateway real ou webhook público. A confirmação simulada confere referência, valor, moeda, pedido, recebível e sinal, rejeita divergências, cancelamentos em revisão e pagamento anterior. Em uma transação única, registra pagamento por [finance-v3](../../../server/finance-v3.mjs), confirma a cobrança, emite aviso exclusivamente interno e mensagem simulada. Repetição é idempotente; saldo restante fica pendente. A produção continua sujeita a aprovação da arte e demais bloqueios. [EVAL](../../../scripts/test-clara-pix-homologation.mjs).

Validação visual: após o EVAL persistente com dados descartáveis, execute npm run e2e:clara-pix no servidor local isolado, ZAPFLOW_CLARA_PIX_E2E_FIXTURE=1 e ZAPFLOW_CLARA_PIX_E2E_URL=http://127.0.0.1:4197. [E2E](../../../scripts/e2e-clara-pix-homologation.mjs).
