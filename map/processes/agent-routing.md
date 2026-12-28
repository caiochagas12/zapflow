---
type: process
status: verified
universe: live
revision: pending
verified: 2026-12-28
---
# Seleção do atendente único

Cada unidade possui um único perfil ativo. Uma unidade nova nasce com Atendimento. Na migração, a escolha explícita válida é preservada; sem escolha, um único perfil ativo é mantido. Havendo mais de um perfil ativo sem escolha válida, todos ficam inativos até o gestor selecionar um perfil. Os registros antigos, os prompts, as skills e as atribuições históricas não são apagados.

[seedDefaults](../../server/db.mjs) inicializa ou migra; [selectUnitAgent](../../server/db.mjs) grava atividade e configuração na mesma transação. A [rota](../../server/index.mjs) aceita somente escolha explícita por gestor; não cria nem exclui perfis. O [painel](../../src/App.tsx) permite escolher e editar o atendente, sem modo automático ou equipe de setores.

[initialAgent](../../server/agent-routing.mjs) exige um único perfil ativo com ID correspondente. [processIncomingMessage](../../server/ai.mjs) usa esse perfil em todos os turnos, inclusive preço e consultas de pacote. Sem perfil válido, não chama o LLM nem envia resposta determinística. A proposta enviada manualmente tem autoria humana.

**Impacto previsto.** Preservar a entrada, pausa, regras comerciais, skills e histórico. [Impactos](../effects/CONTEXT.md) · [EVAL de migração](../../scripts/test-single-agent-invariant.mjs) · [EVAL de atendimento](../../scripts/test-agent-routing.mjs).
