---
type: object
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Perfil e skills do agente

O cadastro persiste papel, nicho, prompt, skills e atividade. A edição atualiza o perfil e os IDs das skills. Para cada ID selecionado, o servidor procura primeiro a instrução local e depois a importada. O prompt combina essas instruções com perfil da empresa, regras de segurança, catálogo, dossiê e informação do pacote. [db:226](../../../server/db.mjs) · [agent-update:2](../../../server/agent-update.mjs) · [agent-skills:3](../../../server/agent-skills.mjs) · [ai:692](../../../server/ai.mjs) · [ai:706](../../../server/ai.mjs)

**Impacto previsto.** Trocar o perfil altera instruções, atribuição na telemetria e nome gravado na mensagem. O modo Single-agent implementado preserva o mesmo contrato de perfil e skills. [seleção](../../processes/agent-routing.md) · [resposta LLM](../../../server/ai.mjs)
