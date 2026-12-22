---
type: process
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Pausa e retomada pelo atendente

A pausa é controle de automação por contato e não equivale à aprovação comercial. Envio humano pelo painel/celular registra mensagem e define `contacts.ai_paused_until`; a retomada limpa o campo. Enquanto vigente, novas entradas permanecem no histórico e não seguem à IA. `handleInboundMessage`/turno agendado consulta a pausa antes de chamar IA; uma chamada já iniciada não é cancelada. `pauseForScopeReview` usa uma pausa sem expiração para perguntas de conhecimento geral ou possível prompt injection, grava uma nota interna para a equipe e impede resposta automática. Simulação e WhatsApp real compartilham esta barreira. A equipe revisa e retoma pelo botão **Retomar IA**.

Fontes: `server/inbound.mjs` (`pauseAutomation`, `resumeAutomation`, `isAutomationPaused`, `handleInboundMessage`); envio móvel pelo módulo de aprovação humana (`server/human-approval.mjs`). [Aprovação comercial](human-approval.md) · [Entrada](inbound-to-reply.md).

**Impacto previsto.** Single-agent deve respeitar a pausa, sem reabrir o fluxo. Aprovação autoriza termos comerciais e não altera `ai_paused_until`; retomar automação também não aprova desconto, prazo, disponibilidade, pagamento ou item.
