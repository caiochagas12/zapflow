---
type: object
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Conversa, mensagem e persistência

A conversa é identificada pelo contato. SQLite guarda mensagens ligadas por contact_id, remetente, nome do agente, corpo e metadados. O atendimento lê as últimas 12 em ordem cronológica. O agrupamento de entradas consecutivas lê até 20 e para no primeiro remetente diferente de cliente. O temporizador existe em memória. [db:202](../../../server/db.mjs) · [ai:613](../../../server/ai.mjs) · [inbound:214](../../../server/inbound.mjs) · [inbound:265](../../../server/inbound.mjs)

**Impacto previsto.** Mudar a identidade da conversa afeta histórico, agrupamento e pausa. O Single-agent implementado preserva o histórico e o agrupamento atuais.
