---
type: object
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Perfil e skills do agente

O cadastro persiste papel, nicho, prompt, skills e atividade. O perfil SDR recebe uma regra idempotente de linguagem natural sem sobrescrever o prompt personalizado. Skills só entram quando vinculadas. O prompt monta o conteúdo configurado com o perfil da empresa, proteções de dados, catálogo, dossiê e informação do pacote. Sem texto válido do modelo, o atendimento registra falha interna e não envia uma resposta comercial improvisada. Quando uma resposta curta depende de uma pergunta anterior, o contexto recupera apenas a fala do cliente que originou a pergunta e a pergunta de esclarecimento, sem reutilizar afirmações da IA. [db:226](../../../server/db.mjs) · [agent-update:2](../../../server/agent-update.mjs) · [agent-skills:3](../../../server/agent-skills.mjs) · [ai:692](../../../server/ai.mjs) · [ai:706](../../../server/ai.mjs)

**Impacto previsto.** Trocar o perfil altera instruções, atribuição na telemetria e nome gravado na mensagem. O modo Single-agent implementado preserva o mesmo contrato de perfil e skills. [seleção](../../processes/agent-routing.md) · [resposta LLM](../../../server/ai.mjs)
