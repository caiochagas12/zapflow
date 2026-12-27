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

[Clara Pix](../../../server/clara-pix-homologation.mjs) cria a cobrança fictícia do sinal de 50% na mesma transação da criação de pedido de retirada com pagamento Pix, usando o valor do pedido persistido. Somente a unidade fictícia explicitamente autorizada (gate da [Clara](../../../server/clara-order-runtime.mjs), sem números WhatsApp) com clara_pix_homologation_enabled=true pode simular recebimento; desativado por padrão. A sessão do dono usa a ficha financeira e não informa valor, status, chave Pix nem referência externa. No modo simulado não há QR pagável, credenciais, gateway ou webhook público. A confirmação simulada confere referência, valor, moeda, pedido, recebível e sinal, rejeita divergências, cancelamentos em revisão e pagamento anterior. Em uma transação única, registra pagamento por [finance-v3](../../../server/finance-v3.mjs), confirma a cobrança, emite aviso exclusivamente interno e mensagem simulada. Repetição é idempotente; saldo restante fica pendente. A produção continua sujeita a aprovação da arte e demais bloqueios. [EVAL](../../../scripts/test-clara-pix-homologation.mjs).

Validação visual: após o EVAL persistente com dados descartáveis, execute npm run e2e:clara-pix no servidor local isolado, ZAPFLOW_CLARA_PIX_E2E_FIXTURE=1 e ZAPFLOW_CLARA_PIX_E2E_URL=http://127.0.0.1:4197. [E2E](../../../scripts/e2e-clara-pix-homologation.mjs).


## Adaptador Asaas Sandbox

O modo de provedor local clara_pix_homologation_provider=asaas_sandbox afeta somente novos pedidos fictícios, sem alterar cobranças anteriores. A configuração é exclusiva da unidade TESTE Clara e depende do opt-in do Pix, ambiente ZAPFLOW_CLARA_ASAAS_SANDBOX_TOKEN com prefixo de sandbox, e ZAPFLOW_CLARA_ASAAS_SANDBOX_CUSTOMER_ID de um cliente fictício do Sandbox com externalReference=zapflow-clara-test, notificationDisabled=true e sem email/telefone e CPF/CNPJ numérico com dígitos verificáveis; a falta de documento é rejeitada antes de reivindicar ou emitir a cobrança. Não use dados de clientes reais, credenciais de produção ou chaves em chats Git/logs, e nunca transfira dinheiro real. A URL HTTPS é fixa para o Sandbox, sem redirecionamentos; não há webhook público ou envio externo. QR dinâmico e copia e cola do Sandbox são consultados sob demanda, exclusivamente pelo dono na unidade de teste, sem persistir imagem ou código. O servidor valida pagamento pendente e condições locais antes e depois da consulta, formato PNG, CRC do payload e expiração. A ficha exibe o QR por até um minuto, com aviso de não usar banco real; não exibe após confirmação, cancelamento em revisão ou divergências. O dono inicia a cobrança de teste na ficha; o valor congelado, moeda, cliente e referência são verificados no servidor. A reivindicação da criação é gravada antes do POST. Timeout ou resposta inconclusiva somente consulta pela referência, não repete POST. CONFIRMED não libera produção; somente RECEIVED após GET autenticado e correspondência exata aplica a baixa única no financeiro, aviso e mensagem fictícia, com saldo restante preservado. A consulta periódica de 60s é limitada ao ID da unidade fictícia, até 3 cobranças vinculadas por rodada e timeout de 8s por requisição, sem criação de cobrança em background. Falhas de rede ficam pendentes e retomáveis; divergências de valores, estado ou cancelamento vão para revisão humana. O botão Confirmar pagamento de teste no Asaas aciona apenas o endpoint de confirmação Sandbox e depois consulta novamente; não se confia no resultado do POST. Não monitora alterações pós-liquidação nem estorna. [Adaptador](../../../server/asaas-sandbox.mjs) · [EVAL de contrato](../../../scripts/test-clara-asaas-sandbox.mjs) · [Docs oficiais](https://docs.asaas.com/docs/sandbox) · [criar cobrança](https://docs.asaas.com/reference/criar-nova-cobranca) · [consultar cobrança](https://docs.asaas.com/reference/recuperar-uma-unica-cobranca) · [confirmar pagamento de teste](https://docs.asaas.com/reference/confirmar-pagamento).

E2E de interface com API simulada: execute o EVAL em disco num contêiner descartável sem rede, copie somente seus dados fictícios para um diretório zapflow-clara-asaas-visual-*/data em workspace isolado, inicie o servidor de teste na porta 4197 com ZAPFLOW_CLARA_ASAAS_E2E_FIXTURE=1 e node --import ./scripts/lib/asaas-sandbox-fixture.mjs server/index.mjs. Execute npm run e2e:clara-asaas com ZAPFLOW_CLARA_ASAAS_E2E_URL=http://127.0.0.1:4197. [E2E](../../../scripts/e2e-clara-asaas-sandbox.mjs) · [Mock de contrato](../../../scripts/lib/asaas-sandbox-fixture.mjs).

Com a API real do Asaas Sandbox, a homologação de 27/12 confirmou a necessidade de documento no cliente fictício antes da emissão, recebimento do sinal após GET e persistência após reinício. O teste de QR expande o mesmo EVAL e o E2E da ficha; o QR não fica no resumo financeiro nem em mensagens reais. [Referência QR](https://docs.asaas.com/reference/obter-qr-code-para-pagamentos-via-pix).

## Cartão de crédito de homologação

O opt-in local adicional clara_card_homologation_enabled=true (desativado por padrão) só funciona na mesma unidade fictícia com Asaas Sandbox e automação de sinal habilitados. A escolha inequívoca de crédito cria uma única intenção com billing_type=CREDIT_CARD e valor congelado de 50%, sem desconto Pix. Cartão genérico ou débito permanecem manuais; não há parcelamento. A migração aditiva mantém intents antigos PIX. O dono gera/consulta a cobrança na ficha e recebe somente a invoiceUrl HTTPS do domínio Sandbox permitido, sem persistir o link no resumo nem capturar dados de cartão. QR e confirmação Pix não se aplicam a cartão. O GET autenticado valida provedor, identidade, cliente, valor, referência, modalidade e estado. CONFIRMED registra captured_at e aviso interno uma vez; a etapa financeira libera produção sem registrar dinheiro recebido, mantendo aprovação de arte e bloqueios. RECEIVED registra o recebimento bruto uma vez no financeiro e conserva o prazo iniciado na aprovação. Taxas e saldo bancário líquido não são conciliados por este protótipo. Contestação, suspeita, cancelamento, divergências e estado regressivo exigem revisão; não estorna automaticamente. O poll limitado consulta também cartões liquidados para detectar contestação, sem criar novas cobranças. Revisão exige resolução humana fora da automação; sem WhatsApp, webhook público ou dados reais. [Teste ampliado](../../../scripts/test-clara-asaas-sandbox.mjs) · [E2E](../../../scripts/e2e-clara-asaas-sandbox.mjs) · [Documentação Asaas](https://docs.asaas.com/docs/cobrancas-via-cartao-de-credito).

A API real Sandbox aceitou a cobrança de crédito fictícia e retornou link de fatura válido, que abriu com R$140,00 pendentes. A confirmação oficial retornou HTTP 400 por exigir email do titular; a consulta posterior confirmou PENDING e zero recebido. O checkout também solicitou dados cadastrais de titular e exibiu opções crédito/débito e dados do cadastro do estabelecimento. Não submetemos informações pessoais ou de terceiros. Divergência de modalidade é rejeitada pelo backend. O fluxo CONFIRMED→RECEIVED e contestação foi validado por fixture determinística, não por um pagamento efetivamente processado na interface do Asaas. Não habilitar operacionalmente sem finalizar a homologação e revisar os dados públicos do estabelecimento.
