---
type: object
status: verified
universe: live
revision: 87daad1
verified: 2026-12-13
---
# Provedor LLM e término da resposta

`callBYOK` resolve o provedor configurado, converte a conversa para o formato esperado e registra o consumo. No Gemini, o orçamento de saída respeita `Math.max(maxTokens, 2048)`, o consumo de raciocínio é registrado e `MAX_TOKENS` retorna falha truncada sem expor texto incompleto. [ai:310](../../../server/ai.mjs#L310) · [ai:353](../../../server/ai.mjs#L353) · [ai:519](../../../server/ai.mjs#L519)

## Limites da base limpa

A árvore de integração ainda não contém o contrato de retry resiliente nem eventos por tentativa da instalação operacional; retries e backoff permanecem fora deste porte. O truncamento específico de Gemini está coberto por `scripts/test-gemini-truncation.mjs`. A medição comum continua sendo responsabilidade de [ai-metering](../../../server/ai-metering.mjs#L118).

## Falha

Quando a chamada não produz texto, o fluxo ao vivo grava um aviso interno e não envia resposta comercial. O fallback determinístico só é usado fora do atendimento ao vivo. [ai:748](../../../server/ai.mjs#L748) · [inbound:202](../../../server/inbound.mjs#L202)

**Impacto previsto.** Alterar o retorno de `callBYOK` afeta o atendimento, a telemetria e qualquer consumidor administrativo. O Single-agent futuro deve receber a mesma resposta do provedor sem duplicar a política de falha.
