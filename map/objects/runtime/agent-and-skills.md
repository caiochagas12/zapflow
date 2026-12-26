---
type: object
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Perfil e skills do agente

O cadastro persiste papel, nicho, prompt, skills e atividade. O perfil SDR recebe regras idempotentes de linguagem natural e resposta objetiva; alterações posteriores substituem a regra gerenciada sem sobrescrever o prompt personalizado. O fluxo de preço informa somente o total e pergunta se a arte está pronta. Confirmação curta de arte pronta ou pendente recebe resposta determinística, sem repetir o preço; pagamento e prazo são mencionados apenas como confirmados ou pendentes de confirmação. Se uma resposta curta depende de pergunta anterior, o contexto recupera a fala do cliente que a originou e a pergunta de esclarecimento, sem reutilizar afirmações da IA. Skills só entram quando vinculadas. O prompt monta o conteúdo configurado com perfil da empresa, proteções, catálogo, dossiê e informação do pacote. Sem texto válido do modelo, o atendimento registra falha interna e não improvisa resposta comercial. [db:226](../../../server/db.mjs) · [agent-update:2](../../../server/agent-update.mjs) · [agent-skills:3](../../../server/agent-skills.mjs) · [ai:692](../../../server/ai.mjs) · [ai:706](../../../server/ai.mjs)

**Impacto previsto.** Trocar o perfil altera instruções, atribuição na telemetria e nome gravado na mensagem. O modo Single-agent implementado preserva o mesmo contrato de perfil e skills. [seleção](../../processes/agent-routing.md) · [resposta LLM](../../../server/ai.mjs)


O perfil gerenciado do SDR substitui versões anteriores da instrução de linguagem, preserva as instruções personalizadas da equipe e trata pagamento e prazos já cadastrados como fatos confirmados. Repetir o seed não duplica a regra. [EVAL de fatos comerciais e idempotência](../../../scripts/test-clara-confirmed-service-facts.mjs).
