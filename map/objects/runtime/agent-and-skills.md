---
type: object
status: verified
universe: live
revision: 89640d9
verified: 2026-12-13
---
# Perfil e skills do agente

O cadastro persiste papel, nicho, prompt, skills e atividade. A edição atualiza o perfil e os IDs das skills. Para cada ID selecionado, o servidor procura primeiro a instrução local e depois a importada. O prompt combina essas instruções com perfil da empresa, regras de segurança, catálogo, dossiê e informação do pacote. [db:226](../../../server/db.mjs#L226) · [agent-update:2](../../../server/agent-update.mjs#L2) · [agent-skills:3](../../../server/agent-skills.mjs#L3) · [ai:692](../../../server/ai.mjs#L692) · [ai:706](../../../server/ai.mjs#L706)

**Impacto previsto.** Trocar o perfil altera instruções, atribuição na telemetria e nome gravado na mensagem. O Single-agent futuro deve preservar este contrato de perfil e skills. [ai:728](../../../server/ai.mjs#L728) · [ai:809](../../../server/ai.mjs#L809)
