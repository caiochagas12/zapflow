---
type: process
status: verified
universe: live
revision: 89640d9
verified: 2026-12-13
---
# Seleção automática do agente

Entrada: texto do turno, agentes ativos e pacotes habilitados. Saída: um perfil usado no prompt, na telemetria e na atribuição da mensagem. [ai:613](../../server/ai.mjs#L613)

## Comportamento atual

1. O fluxo começa pelo primeiro agente SDR ativo ou pelo primeiro agente ativo retornado pelo banco.
2. Um CNJ com o pacote advogado ativo seleciona o nicho advogado e consulta o DataJud.
3. Uma URL com o pacote agência ativo executa a auditoria do site e mantém o agente escolhido.
4. Intenção de preço, proposta ou orçamento seleciona o primeiro closer ativo.
5. O perfil escolhido fornece `system_prompt`, skills e nome para o prompt e a telemetria. [ai:621](../../server/ai.mjs#L621) · [ai:692](../../server/ai.mjs#L692) · [ai:728](../../server/ai.mjs#L728)

## Ponto de integração do Single-agent

O modo Single-agent ainda não existe na árvore limpa. O futuro seletor deve entrar entre a leitura dos agentes e as heurísticas de nicho/preço, receber a preferência persistida e devolver um único agente ativo. A mudança deve manter o contrato de `chosenAgent`, o catálogo, as skills, a telemetria e o fallback de falha. Nenhuma dessas regras é implementada neste card.

**Impacto previsto.** Fixar o agente altera prompt, skills, atribuição e nome gravado na mensagem. Deve preservar a entrada única em [inbound](../../server/inbound.mjs#L265) e o transporte em [whatsapp-dispatcher](../../server/whatsapp-dispatcher.mjs#L93).
