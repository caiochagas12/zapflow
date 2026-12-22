---
type: process
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Da entrada até a resposta

1. Baileys ou o webhook normalizado chama o dispatcher e entrega telefone/JID, texto e callback de envio ao mesmo receptor. [`handleInboundMessage`](../../server/inbound.mjs#L403) normaliza dados, deduplica, encontra/cria contato e persiste a mensagem. [transporte](../objects/runtime/whatsapp-transport.md) · [dispatcher](../../server/whatsapp-dispatcher.mjs#L93).
2. Mídia sem texto útil, mensagem humana, pausa, regra, boas-vindas e horário podem encerrar ou responder antes da IA. Antes de interpretadores, regras rápidas ou LLM, a barreira compartilhada `pauseForScopeReview` identifica perguntas de conhecimento geral e tentativas de prompt injection, grava nota interna e pausa o contato até retomada humana. A simulação da caixa usa a mesma barreira antes de chamar o modelo. Com IA habilitada, entrada imediata ou debounce converge ao turno por contato/unidade; turno novo invalida o anterior. Pausa é checada antes da chamada; locks e fila são locais ao processo. [`handleInboundMessage`](../../server/inbound.mjs#L403) · [`pauseForScopeReview`](../../server/scope-review.mjs) · [pausa](human-handoff.md).
3. [`processIncomingMessage`](../../server/ai.mjs#L793) carrega contato, histórico, produtos e agente. [`initialAgent`](../../server/agent-routing.mjs#L20) aplica modo `single` ou `automatic`; skills, perfil, empresa e contexto do catálogo montam o prompt. Contrato de aprovação só entra para pendência/continuação. [roteamento](agent-routing.md) · [agente](../objects/runtime/agent-and-skills.md) · [catálogo](../objects/runtime/product-catalog.md) · [`approvalPromptContext`](../../server/human-approval.mjs#L125).
4. Saída passa pela barreira de vazamento interno e validação. Solicitação comercial é persistida sem compromisso; resposta de decisão autorizada é determinística. Falha do provedor em atendimento ao vivo vira aviso interno, sem resposta comercial. [aprovação](human-approval.md) · [LLM](../objects/runtime/llm-provider.md) · [`processIncomingMessage`](../../server/ai.mjs#L793).
5. Callback de transporte grava resultado e identificador da mensagem. Continuação aprovada é consumida uma vez após envio confirmado; falha ou entrega ambígua exige recuperação e bloqueia reenvio inseguro. [aprovação](human-approval.md) · [`continueAfterHumanApproval`](../../server/inbound.mjs#L336) · [`consumeApproval`](../../server/human-approval.mjs#L372).

## Impacto previsto

Simulação e WhatsApp usam o mesmo contexto em `processIncomingMessage`. O perfil da empresa e as instruções de agente entram apenas quando configurados. O modelo recebe as mensagens do cliente/equipe desde a resposta anterior e a mensagem atual uma vez. Para uma resposta curta, pode receber a pergunta de esclarecimento anterior e o pedido do cliente que a originou; afirmações anteriores da IA e pedidos mais antigos não entram como fatos. O catálogo e o contexto determinístico do pedido continuam sendo as fontes dos fatos comerciais. Se o provedor não produzir texto válido, o sistema registra o aviso para a equipe e não improvisa uma resposta ao cliente.

Consultas confirmáveis sobre pedido e aprovações mantêm seus fluxos determinísticos. Mensagem sinalizada para revisão não é respondida pelo cliente WhatsApp nem pelo simulador. A nota é interna; a conversa permanece pausada até a equipe usar **Retomar IA**.

Na alteração local, [contexto do pedido para WhatsApp](../../server/customer-order-context.mjs) separa perguntas sobre produção, entrega e pagamento. Em consulta sobre o próprio pedido, usa apenas fatos selecionados de um pedido inequivocamente vinculado ao contato no banco da unidade. Se não houver um único pedido vinculado ou nenhum fato puder ser confirmado, a resposta orienta o cliente a conferir com a equipe, sem chamar o modelo. O modelo não recebe os cards técnicos, identificadores de pedidos, notas, custos, destinatários ou endereços desse contexto. [Verificação isolada](../../scripts/test-customer-order-context.mjs).

Alterar ordem de deduplicação, persistência, debounce, roteamento, aprovação ou envio afeta histórico, pausa, atribuição e risco de mensagens duplicadas. `POST /api/contacts/:id/ai-retry` reusa apenas falha não resolvida e requer autorização. O Single-agent deve seguir no seletor único do turno. Produtos reais e transporte Meta conectado seguem pendentes de produto.
