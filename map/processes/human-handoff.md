---
type: process
status: verified
universe: live
revision: 89640d9
verified: 2026-12-13
---
# Pausa e retomada pelo atendente

O envio humano pelo painel ou pelo celular pausa a automação do contato por um período configurável. A retomada limpa a pausa e devolve o contato ao fluxo de regras e IA.

1. A mensagem humana é registrada no histórico. Uma mensagem enviada pelo celular só é aceita para contato conhecido e também aciona a pausa. [inbound:159](../../server/inbound.mjs#L159)
2. A pausa persiste em `contacts.ai_paused_until`. A retomada limpa o campo. Enquanto a pausa vigora, novas entradas são salvas, e o turno agendado verifica a pausa antes de chamar a IA. [inbound:179](../../server/inbound.mjs#L179) · [inbound:192](../../server/inbound.mjs#L192) · [inbound:202](../../server/inbound.mjs#L202)

**Impacto previsto.** O Single-agent deve respeitar essa decisão anterior ao turno. A verificação antes da geração não cancela uma chamada de provedor que já tenha começado.
