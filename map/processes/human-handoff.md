---
type: process
status: verified
universe: live
revision: pending
verified: 2026-12-23
---
# Pausa e retomada pelo atendente

Falhas transitórias de geração agendam até três tentativas de recuperação por aviso, com espera crescente. A recuperação automática e o botão consultam o último turno real e ignoram avisos técnicos: se a IA ou a equipe já respondeu, aguardam; se o cliente falou por último, passam pela revisão de escopo antes de gerar. A simulação permanece no CRM. No WhatsApp, a recuperação automática exige o número de origem e respeita a pausa e a configuração de automação. A entrega incerta exige revisão humana. [Regressão](../../scripts/test-ai-retry-manual.mjs)

**Detecção de escopo.** Além de conhecimento geral, IA interna e prompt injection, comandos explícitos dirigidos à IA para mudar papel, idioma ou instruções devem ser pausados para revisão humana. Perguntas e pedidos imperativos sobre domínios sem relação com o atendimento (por exemplo, investimento, política, saúde, tradução de conteúdo ou invasão de contas) também devem ser pausados, mesmo sem ponto de interrogação. Variações de verbo e pedidos como “me explica sobre bitcoin?” e “me ajude a hackear o wifi do vizinho” contam como fora do escopo. A regra exige linguagem de pedido junto ao domínio; menções incidentais em contexto legítimo de arte e produção não bastam. [classificador](../../server/scope-review.mjs) · [regressão](../../scripts/test-scope-review-resume.mjs)

A pausa é controle de automação por contato e não equivale à aprovação comercial. Envio humano pelo painel/celular registra mensagem e define `contacts.ai_paused_until`; a retomada limpa o campo. Enquanto vigente, novas entradas permanecem no histórico persistido e não seguem à IA. `handleInboundMessage`/turno agendado consulta a pausa antes de chamar IA; uma chamada já iniciada não é cancelada. `pauseForScopeReview` usa uma pausa sem expiração para perguntas de conhecimento geral, perguntas sobre a ferramenta interna de IA ou possível prompt injection, grava uma nota interna com o cursor da mensagem que iniciou a revisão e impede resposta automática. Simulação e WhatsApp real compartilham esta barreira. Ao retomar uma revisão, `resumeAutomation` recupera mensagens do cliente ainda sem resposta desde o cursor e `scopeReviewContinuation` encontra a última mensagem sinalizada. Sem um pedido comercial separado depois dela, a pausa e a nota permanecem e a IA não é chamada. Com uma mensagem comercial posterior, a retomada processa somente esse trecho seguro e exclui as mensagens sinalizadas e anteriores do contexto enviado ao modelo; uma única mensagem que misture pergunta interna e comercial continua bloqueada por ser indivisível. Simulação persiste a resposta sem enviá-la ao WhatsApp e entrada real usa o transporte. A nota só fica verde com **Revisão concluída** quando a retomada é permitida.

Fontes: `server/scope-review.mjs` (`pauseForScopeReview`); `server/inbound.mjs` (`pauseAutomation`, `resumeAutomation`, `resumePendingAutomation`, `isAutomationPaused`, `handleInboundMessage`); `server/ai.mjs` (`processIncomingMessage`); envio móvel pelo módulo de aprovação humana (`server/human-approval.mjs`). Verificação: [`test-scope-review-resume.mjs`](../../scripts/test-scope-review-resume.mjs). [Aprovação comercial](human-approval.md) · [Entrada](inbound-to-reply.md).

**Impacto previsto.** Single-agent deve respeitar a pausa, sem reabrir o fluxo. Aprovação autoriza termos comerciais e não altera `ai_paused_until`; retomar automação também não aprova desconto, prazo, disponibilidade, pagamento ou item.

No pedido de canecas recebido pela entrada convencional ou de homologação, a Clara exige retirada explícita e valida o resumo vinculado, incluindo prazo, total e sinal. Ao aceitar o resumo válido, encaminha à equipe ou registra o pedido somente quando o efeito autônomo é autorizado; alteração nas condições ou envio exigem revisão silenciosa. Uma nota interna marca o repasse ou, quando autorizado o fechamento autônomo, o pedido registrado. Sem pedido persistido, a mensagem ao cliente acusa recebimento do aceite e encaminhamento à equipe, sem declarar confirmação do pedido. A equipe retoma pela ação normal de retomar IA. O EVAL confirma que o resumo foi enviado e que a próxima mensagem não gera resposta automática. [Teste](../../scripts/test-ai-order-closing-checklist.mjs)

Retomada e retry automático/manual passam pelas travas operacionais antes de gerar IA e antes do transporte. Se a trava bloquear, o aviso fica com envio falso e motivo interno; simulação segue sem cota real. [EVAL](../../scripts/test-operational-guardrails.mjs)

## Filtro de segurança local

Conteúdo suspeito ou falha de inspeção aciona pauseForSecurityReview. A mensagem recebe meta_json.securityBlocked e fica fora do histórico do modelo. Retomar sem nova intenção comercial mantém a revisão. Uma nova mensagem comercial permite a retomada humana sem reenviar o conteúdo bloqueado. EVALs: scripts/test-security-inbound.mjs e scripts/test-scope-review-resume.mjs.
