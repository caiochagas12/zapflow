---
type: object
status: pending
universe: live
revision: pending
verified: 2026-12-24
---
# Runtime persistente do pedido da Clara

**Estado da reconciliacao:** candidata local, sem liberacao. A politica comercial de preco de cotacao, validade e reserva aguarda decisao; EVAL de pedido autonomo ainda nao confirmado. Nenhum efeito em producao.

A criacao autonoma permanece bloqueada fora de testes em memoria e desativada por padrao mesmo nesses testes; somente o opt-in booleano da unidade no laboratorio permite testar a persistencia. A confirmacao padrao repassa a equipe sem criar pedido, estoque, recebivel ou anexo operacional. Nenhuma configuracao do piloto deve ser modificada.

## Registro operacional após confirmação

Somente no laboratorio isolado em memoria, com a configuracao de teste explicitamente habilitada, [entrada](../../../server/inbound.mjs) habilita a criação para um único item de canecas. [A checklist](../../../server/ai-order-checklist.mjs) calcula os itens e o texto juntos. A mensagem da Clara guarda a cotação, o briefing e as referências de mídia. Uma confirmação explícita imediatamente depois do resumo enviado, sem entrega ambígua, usa os preços daquela mensagem. Alterações exigem nova confirmação. A simulação não cria pedido.

[Registro da Clara](../../../server/clara-operational-order.mjs) usa a [persistência compartilhada](../../../server/persist-order.mjs) com o cadastro manual. O identificador do resumo evita duplicidade. Pedido, linhas, checklist de produção, reserva, recebível pendente, anexos, pausa e nota ficam na mesma transação SQLite. O pedido guarda o resumo e as mensagens originais do briefing, inclusive correções em sequência. Não há baixa automática do sinal. Falhas geram nota interna e cancelam a gravação. [EVAL de criação autônoma](../../../scripts/test-clara-autonomous-order.mjs).

`clara_order_runtime` guarda o estado de trabalho do pedido ativo de canecas por contato e unidade: produto do catálogo, referências às mensagens de entrada, quantidade, forma de pagamento, arquivo de arte recebido e fase da confirmação. A tabela SQLite é a persistência do runtime entre turnos e reinícios; não substitui o histórico de mensagens nem guarda regras comerciais.

O catálogo continua sendo a fonte do preço e das variações. `company_profile.serviceRules` continua sendo a fonte do checklist e das regras de sinal/PIX. A execução passa pela revisão de segurança antes de atualizar o runtime. O fechamento exige anexo real, quantidade e forma de pagamento antes do resumo; confirmação explícita gera repasse humano. [Runtime](../../../server/clara-order-runtime.mjs) · [Checklist](../../../server/ai-order-checklist.mjs) · [EVAL](../../../scripts/test-clara-order-runtime.mjs)

Consulta isolada sobre aceitar cartão (com ou sem pontuação) não seleciona pagamento nem volta a perguntar o checklist. A resposta usa somente declarações explícitas e inequívocas cadastradas nas regras da unidade, inclusive a lista não condicional PIX e cartões de crédito/débito; ausência, conflito ou restrição textual não reconhecida resulta em ausência de informação confirmada. A consulta de preço PIX também não grava a escolha. A escolha explícita posterior conserva arte e quantidade. Perguntas compostas permanecem no fluxo contextual normal sem transformar a consulta em escolha. [EVAL de consulta de pagamento](../../../scripts/test-clara-payment-question.mjs).

## Contrato

- **Lê:** mensagem já validada, histórico persistido elegível, produto escopado do catálogo e regras estáveis da empresa.
- **Faz:** atualiza somente fatos de entrada do pedido ativo de canecas; associa IDs de mensagens; retoma o estado salvo em cada turno.
- **Escreve:** uma linha por contato/unidade em `clara_order_runtime`; o histórico conserva anexos e IDs originais.
- **Check:** `node scripts/test-clara-order-runtime.mjs` e `node scripts/test-ai-order-closing-checklist.mjs`.
