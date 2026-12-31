---
type: object
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Aprovação humana comercial

`server/human-approval.mjs` instala e migra a tabela `human_approvals` por unidade. Cada registro liga contato, turno, agente, categoria, termos originais/solicitados, versão, decisão e estado de continuação. O fingerprint único deduplica solicitações pendentes; `consumed_at`/`consumed_message_id` garantem consumo único. Uma continuação consumida permanece `sent`: uma nova tentativa (inclusive após mudança de catálogo, turno ou pausa) não altera estado/mensagem de entrega nem chama IA ou transporte. A atualização de estado só alcança registros não consumidos; a recuperação tardia de um envio confirmado não cria alerta de entrega incerta. [EVAL de replay](../../../scripts/test-human-approval.mjs).

## Contrato efetivo

As cinco categorias são `discount`, `deadline`, `availability`, `payment` e `out_of_catalog`. O prompt interno lista cada produto comercial com seu `productId` exato e instrui o LLM a copiá-lo sem expô-lo. A validação ocorre no backend com o catálogo da unidade e confirma o ID na base local; texto livre do LLM nunca é uma decisão. `decideApproval` exige sessão, unidade, permissão específica, versão atual e rejeita o próprio solicitante. A resposta autorizada é renderizada deterministicamente por `renderAuthorizedReply`.

O módulo preserva recuperação após reinício e entrega ambígua: estados `generating`/`generated` sem mensagem exigem retomada; envio incerto gera `recovery_required` e aviso interno, bloqueando reenvio inseguro.

**Privacidade e escopo.** IDs são contexto interno: `leaksInternalPrompt` bloqueia sua saída e as mensagens de cliente não os incluem. Não há resolução aproximada por nome; nomes semelhantes exigem que o modelo selecione um ID exato listado. A superfície visual está em `src/App.tsx` e os testes em `scripts/test-human-approval*.mjs`.


O contexto do modelo distingue instruções do contrato e dados selecionados de pendências/decisões. Os dados são transferidos em `serverApprovalData`, no contexto de mensagens, e não concedem autoridade. Sem uma decisão vigente vinculada ao contato, um contrato `authorized_reply` é recusado mesmo que tenha formato válido. A validação determinística e a geração do texto autorizado continuam no servidor. [EVAL de segurança](../../../scripts/test-security-indirect-context.mjs) e [EVAL de aprovação legítima](../../../scripts/test-human-approval.mjs).

A decisão humana de assumir continua registrando decisão, autoria, versão e bloqueio da continuação automática, pausando a Clara por 12 horas. Não transfere a atribuição de atendimento nem altera a autorização histórica do contato. Rotas de decisão e retry da IA passam pelo mesmo porteiro de alcance de conversa que protege mensagens e envio. [EVAL HTTP com ACL legado](../../../scripts/test-multiatendimento.mjs) e [EVAL de aprovação](../../../scripts/test-human-approval.mjs).

Na continuação com decisão vigente, a validação exata do contrato antecede a inspeção textual das referências internas de aprovação e produto. Somente identificadores vinculados pelo servidor e verificados contra a decisão/catálogo são tratados como metadados; os demais campos continuam sujeitos à inspeção, o contrato é validado novamente e toda resposta autorizada renderizada passa por inspeção independente do texto ao cliente antes do envio. [EVAL de privacidade e continuação](../../../scripts/test-human-approval-adversarial.mjs).

No pedido de autorização, IDs canônicos do catálogo ativo são apresentados em mapeamento separado de linhas textuais já inspecionadas. Antes de inspecionar a saída, somente productId no campo tipado de solicitações estruturalmente válidas e verificadas no banco local é separado; o identificador é recolocado após verificar o campo, categoria e vínculo exato. O registro valida o contrato novamente. Qualquer referência não verificada, texto livre ou dado pessoal continua sujeito à inspeção; revisão silenciosa não cria pedido ou envia mensagem. [EVAL](../../../scripts/test-human-approval-adversarial.mjs).

As referencias canonicas incluem o formato legado e o formato emitido pelo cadastro atual. A referencia exige produto ativo da unidade e do catalogo selecionado; a classificacao de insumo vem do banco local. O filtro textual permanece inalterado. [EVAL de paridade](../../../scripts/test-catalog-reference-parity.mjs).
