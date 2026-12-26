---
type: object
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Provedor LLM e término da resposta

`callBYOK` resolve o provedor configurado, converte a conversa para o formato esperado e registra o consumo. O atendimento pode solicitar até três tentativas totais; cada tentativa tem limite de 20 s e o orçamento total é de 70 s, com classificação de falhas, backoff/jitter, `Retry-After` e telemetria técnica separada. No Gemini, o orçamento de saída respeita `Math.max(maxTokens, 2048)`, o consumo de raciocínio é registrado e `MAX_TOKENS` retorna falha truncada sem expor texto incompleto. [ai:408](../../../server/ai.mjs) · [ai:574](../../../server/ai.mjs) · [ai:679](../../../server/ai.mjs) · [metering:118](../../../server/ai-metering.mjs)

## Limites da base limpa

Retries não fazem fallback automático entre provedores: reutilizam o mesmo provedor, modelo, prompt e contexto. Falhas de autenticação, configuração, modelo inexistente, cobrança e quota esgotada não são repetidas. `ai_attempt_events` não armazena prompt, mensagens, contato ou credencial; a medição agregada continua sendo responsabilidade de [ai-metering](../../../server/ai-metering.mjs). O truncamento específico de Gemini está coberto por `scripts/test-gemini-truncation.mjs` e a resiliência por `scripts/test-ai-resilience.mjs`.

## Transporte e concorrência

Quando o transporte WhatsApp falha depois de possivelmente entregar a mensagem, o registro fica com `sent: false` e `ambiguous: true`; o retry manual é bloqueado até a equipe conferir a conversa, evitando duplicação. Os locks por contato/unidade e a fila do turno são processuais (`Map`/`Set` em memória): a garantia vale para uma única instância do servidor. Após reinicialização, o estado do lock não é recuperado; uma nova execução parte dos registros persistidos e não reutiliza uma geração interrompida.

## Falha

Quando a chamada não produz texto, o fluxo ao vivo grava um aviso interno e não envia resposta comercial. Respostas determinísticas de catálogo e regras registradas podem responder sem chamada ao modelo; sem resposta determinística aplicável nem texto do modelo, o sistema registra aviso não enviado em vez de improvisar oferta comercial. [ai:748](../../../server/ai.mjs) · [inbound:202](../../../server/inbound.mjs)

**Impacto previsto.** Alterar o retorno de `callBYOK` afeta o atendimento, a telemetria e qualquer consumidor administrativo. O atendimento usa `maxRetries: 2`; chamadas administrativas permanecem sem retry implícito. O Single-agent e o Gemini Truncation Fix recebem a mesma resposta do provedor sem duplicar a política de falha.
