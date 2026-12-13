---
type: object
status: verified
universe: live
revision: 89640d9
verified: 2026-12-13
---
# Provedor LLM e término da resposta

`callBYOK` resolve o provedor configurado, converte a conversa para o formato esperado e registra o consumo. O atendimento solicita 320 tokens e recebe texto, erro e telemetria do adaptador. [ai:310](../../../server/ai.mjs#L310) · [ai:353](../../../server/ai.mjs#L353) · [ai:519](../../../server/ai.mjs#L519)

## Limites da base limpa

A árvore de integração não contém o contrato de retry resiliente documentado na instalação operacional. O comportamento de retry, truncamento específico de Gemini e eventos por tentativa deve ser revalidado quando essas customizações forem portadas. A medição comum continua sendo responsabilidade de [ai-metering](../../../server/ai-metering.mjs#L118).

## Falha

Quando a chamada não produz texto, o fluxo ao vivo grava um aviso interno e não envia resposta comercial. O fallback determinístico só é usado fora do atendimento ao vivo. [ai:748](../../../server/ai.mjs#L748) · [inbound:202](../../../server/inbound.mjs#L202)

**Impacto previsto.** Alterar o retorno de `callBYOK` afeta o atendimento, a telemetria e qualquer consumidor administrativo. O Single-agent futuro deve receber a mesma resposta do provedor sem duplicar a política de falha.
