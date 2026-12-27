---
type: object
status: pending
universe: live
revision: pending
verified: 2026-12-24
---
# Runtime persistente do pedido da Clara

**Escopo do laboratório:** pedido automático de um único item de canecas do catálogo sob regras estritas, sem liberação fora do ambiente em memória. O preço, desconto, disponibilidade e prazo são reavaliados na confirmação. Nenhum efeito em produção.

A criacao autonoma permanece bloqueada fora de testes em memoria e desativada por padrao mesmo nesses testes; somente o opt-in booleano da unidade no laboratorio permite testar a persistencia. A confirmacao padrao repassa a equipe sem criar pedido, estoque, recebivel ou anexo operacional. Nenhuma configuracao do piloto deve ser modificada.

## Registro operacional após confirmação

Somente no laboratorio isolado em memoria, com a configuracao de teste explicitamente habilitada, [entrada](../../../server/inbound.mjs) habilita a criação para um único item de canecas. [A checklist](../../../server/ai-order-checklist.mjs) calcula os itens e o texto juntos. A mensagem da Clara guarda a cotação, o briefing e as referências de mídia. Uma confirmação explícita imediatamente depois do resumo enviado autoriza a retirada e registra o valor confirmado somente se as condições atuais forem idênticas. Alterações exigem revisão e nova confirmação. A simulação não cria pedido.

[Registro da Clara](../../../server/clara-operational-order.mjs) usa a [persistência compartilhada](../../../server/persist-order.mjs) com o cadastro manual. O identificador do resumo evita duplicidade. Pedido, linhas, checklist de produção, reserva, recebível pendente, anexos, pausa e nota ficam na mesma transação SQLite. O pedido guarda o resumo e as mensagens originais do briefing, inclusive correções em sequência. Não há baixa automática do sinal. Falhas geram nota interna e cancelam a gravação. [EVAL de criação autônoma](../../../scripts/test-clara-autonomous-order.mjs).

`clara_order_runtime` guarda o estado de trabalho do pedido ativo de canecas por contato e unidade: produto do catálogo, referências às mensagens de entrada, quantidade, forma de pagamento, arquivo de arte recebido e fase da confirmação. A tabela SQLite é a persistência do runtime entre turnos e reinícios; não substitui o histórico de mensagens nem guarda regras comerciais.

O catálogo continua sendo a fonte do preço e das variações. `company_profile.serviceRules` continua sendo a fonte do checklist e das regras de sinal/PIX. A execução passa pela revisão de segurança antes de atualizar o runtime. O fechamento exige anexo real, quantidade e forma de pagamento antes do resumo; confirmação explícita gera repasse humano. [Runtime](../../../server/clara-order-runtime.mjs) · [Checklist](../../../server/ai-order-checklist.mjs) · [EVAL](../../../scripts/test-clara-order-runtime.mjs)

Consulta isolada sobre aceitar cartão (com ou sem pontuação) não seleciona pagamento nem volta a perguntar o checklist. A resposta usa somente declarações explícitas e inequívocas cadastradas nas regras da unidade, inclusive a lista não condicional PIX e cartões de crédito/débito; ausência, conflito ou restrição textual não reconhecida resulta em ausência de informação confirmada. A consulta de preço PIX também não grava a escolha. A escolha explícita posterior conserva arte e quantidade. Perguntas compostas permanecem no fluxo contextual normal sem transformar a consulta em escolha. [EVAL de consulta de pagamento](../../../scripts/test-clara-payment-question.mjs).

## Contrato

- **Lê:** mensagem já validada, histórico persistido elegível, produto escopado do catálogo e regras estáveis da empresa.
- **Faz:** atualiza somente fatos de entrada do pedido ativo de canecas; associa IDs de mensagens; retoma o estado salvo em cada turno.
- **Escreve:** uma linha por contato/unidade em `clara_order_runtime`; o histórico conserva anexos e IDs originais.
- **Check:** `node scripts/test-clara-order-runtime.mjs` e `node scripts/test-ai-order-closing-checklist.mjs`.

A retirada deve ser escolhida explicitamente e constar no resumo. Envio, datas específicas ou urgentes, quantidade fora das faixas cadastradas e condições comerciais não verificáveis encaminham para revisão. Produtos sob encomenda sem controle de estoque são aceitos conforme decisão de Caio; quando há controle, a quantidade disponível é obrigatória, mesmo se o catálogo permitir estoque negativo. O prazo mínimo por faixa é reaproveitado da regra da empresa e contado após o sinal. Alteração de produto, variação, preço, desconto, prazo ou estoque entre resumo e confirmação bloqueia a transação e pausa a conversa para a equipe. O fluxo default-off continua apenas encaminhando para a equipe. [EVAL](../../../scripts/test-clara-autonomous-order.mjs).

No laboratório opt-in, solicitações de cancelamento, desistência, devolução ou reembolso interrompem a automação antes da checklist e dos interpretadores. A equipe recebe uma nota interna vinculada à mensagem e decide o caso; nenhum pedido, recebível ou pagamento é alterado. [EVAL](../../../scripts/test-clara-autonomous-order.mjs).
