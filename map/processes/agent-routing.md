---
type: process
status: verified
universe: live
revision: 89640d9
verified: 2026-12-13
---
# Seleção do agente

Entrada: texto do turno, agentes ativos e pacotes habilitados. Saída: um perfil usado no prompt, na telemetria e na atribuição da mensagem. [ai:613](../../server/ai.mjs#L613)

## Modo Automatic

1. O modo padrão é `automatic`. O fluxo começa pelo primeiro agente SDR ativo ou pelo primeiro agente ativo retornado pelo banco.
2. Um CNJ com o pacote advogado ativo seleciona o nicho advogado e consulta o DataJud.
3. Uma URL com o pacote agência ativo executa a auditoria do site e mantém o agente escolhido.
4. Intenção de preço, proposta ou orçamento seleciona o primeiro closer ativo.
5. O perfil escolhido fornece `system_prompt`, skills e nome para o prompt e a telemetria. [ai:621](../../server/ai.mjs#L621) · [ai:692](../../server/ai.mjs#L692) · [ai:728](../../server/ai.mjs#L728)

## Modo Single-agent

`agent-routing.mjs` persiste `mode` e `primaryAgentId` em `settings`. O painel expõe o seletor do agente principal somente quando o modo é `single`; a rota rejeita agente ausente ou inativo. [agent-routing](../../server/agent-routing.mjs#L3) · [index:447](../../server/index.mjs#L447) · [App:1040](../../src/App.tsx#L1040)

No modo `single`, `initialAgent` resolve o agente principal antes das heurísticas. Nicho, preço e orçamento podem produzir contexto de pacote, mas não substituem o agente escolhido. O mesmo agente alimenta prompt, skills, nome da mensagem e telemetria. [ai:619](../../server/ai.mjs#L619) · [ai:695](../../server/ai.mjs#L695) · [ai:730](../../server/ai.mjs#L730)

Se o agente principal ficar ausente ou inativo, o fluxo não chama o LLM e grava um aviso explícito de indisponibilidade. A configuração persistida permanece intacta para recuperação após o agente voltar.

**Impacto previsto.** Fixar o agente altera prompt, skills, atribuição e nome gravado na mensagem. Deve preservar a entrada única em [inbound](../../server/inbound.mjs#L265) e o transporte em [whatsapp-dispatcher](../../server/whatsapp-dispatcher.mjs#L93). O comportamento Automatic permanece coberto por [teste de roteamento](../../scripts/test-agent-routing.mjs).
