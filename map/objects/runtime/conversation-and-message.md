---
type: object
status: verified
universe: live
revision: 89640d9
verified: 2026-12-13
---
# Conversa, mensagem e persistência

A conversa é identificada pelo contato. SQLite guarda mensagens ligadas por contact_id, remetente, nome do agente, corpo e metadados. O atendimento lê as últimas 12 em ordem cronológica. O agrupamento de entradas consecutivas lê até 20 e para no primeiro remetente diferente de cliente. O temporizador existe em memória. [db:202](../../../server/db.mjs#L202) · [ai:613](../../../server/ai.mjs#L613) · [inbound:214](../../../server/inbound.mjs#L214) · [inbound:265](../../../server/inbound.mjs#L265)

**Impacto previsto.** Mudar a identidade da conversa afeta histórico, agrupamento e pausa. Fixar um agente no futuro deve preservar o histórico e o agrupamento existentes.
