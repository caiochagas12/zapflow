---
type: process
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Seleção do agente

Entrada: texto do turno, agentes ativos e configuração. Saída: perfil usado no prompt, skills, telemetria e nome da mensagem. A seleção ocorre dentro de `processIncomingMessage`, depois da entrada única de `handleInboundMessage`.

## Modo automatic

`automatic` é o padrão. O fluxo inicia no primeiro SDR ativo ou no primeiro agente ativo; heurísticas de pacote advogado/CNJ, agência/URL e intenção comercial podem compor contexto e escolher closer quando aplicável. O perfil selecionado fornece instruções e identidade de atribuição.

## Modo single

[`saveAgentRouting`](../../server/agent-routing.mjs#L9) persiste modo e agente principal em settings; [`initialAgent`](../../server/agent-routing.mjs#L20) resolve o perfil. A rota de configuração valida agente existente e ativo; o painel mostra seletor no modo single. Dentro de [`processIncomingMessage`](../../server/ai.mjs#L793), `initialAgent` escolhe o perfil antes das heurísticas. Contextos de pacote ainda podem ser adicionados ao prompt, mas não substituem o agente. Se o principal estiver ausente/inativo, não chama o LLM e registra indisponibilidade; configuração permanece para recuperação.

Fontes: [`saveAgentRouting`](../../server/agent-routing.mjs#L9), [`initialAgent`](../../server/agent-routing.mjs#L20), [`processIncomingMessage`](../../server/ai.mjs#L793), [rota e seletor](../../server/index.mjs) e [painel](../../src/App.tsx). Comportamentos presentes apenas após a revisão-base são identificados como overlay local, não atribuídos retroativamente ao HEAD.

**Impacto previsto.** Fixar o perfil altera prompt, skills, nome e telemetria; preservar a entrada única e pausa. [Impactos](../effects/CONTEXT.md) · [teste de roteamento](../../scripts/test-agent-routing.mjs).
