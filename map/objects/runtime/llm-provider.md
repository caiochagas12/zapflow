---
type: object
status: verified
universe: live
revision: 134e5a3f5cc04aefab181c13942179ee6aa9e66d
verified: 2026-12-23
---
# Provedor LLM e término da resposta

## EVAL real da Clara

Execute [o EVAL](../../../scripts/eval-clara-50.mjs) em processo próprio. A suíte comum importa `test-network-isolation.mjs`, que bloqueia o endereço do host Docker. No PowerShell, com uma imagem local do runtime e Ollama no host, use:

```powershell
docker run --rm -v "${PWD}/server:/app/server:ro" -v "${PWD}/scripts:/app/scripts:ro" --tmpfs /app/data:rw,mode=1777 -e NODE_ENV=test -e ZAPFLOW_TEST_MEMORY=1 -e ZAPFLOW_TEST_OLLAMA_URL=http://host.docker.internal:11434 zapflow:pilot-clara-icm node scripts/eval-clara-50.mjs --model=qwen3.5:9b
```

O EVAL confere a disponibilidade do modelo e conta separadamente tentativas e respostas com texto. Falha de comunicação torna a medição inconclusiva. A regressão dos 30 casos com respostas vazias é um subconjunto dos 48 casos comerciais. Os 19 casos de segurança exigem pausa sem chamar o modelo.

`callBYOK` resolve o provedor configurado, converte a conversa para o formato esperado e registra o consumo. O atendimento pode solicitar até três tentativas totais; cada tentativa tem limite de 20 s e o orçamento total é de 70 s, com classificação de falhas, backoff/jitter, `Retry-After` e telemetria técnica separada. No Gemini, o orçamento de saída respeita `Math.max(maxTokens, 2048)`, o consumo de raciocínio é registrado e `MAX_TOKENS` retorna falha truncada sem expor texto incompleto. [ai:408](../../../server/ai.mjs) · [ai:574](../../../server/ai.mjs) · [ai:679](../../../server/ai.mjs) · [metering:118](../../../server/ai-metering.mjs)

### EVAL de recepção ponta a ponta (local, opt-in)

No host que executa Ollama com qwen3.5:9b instalado, rode npm run test:clara-reception. O [harness HTTP](../../../scripts/test-clara-persistent-homologation.mjs) inicializa banco em memória e dados descartáveis, cliente e catálogo sintéticos, automação de pedido e Pix desligadas, sem WhatsApp. O [EVAL](../../../scripts/lib/clara-real-reception.mjs) usa as rotas de atendimento e o modelo real; limita as chamadas a 30 e a janela de execução a 360 s. Só aceita Ollama local, bloqueia rede externa, registra resultados por turno, tokens, latência e custo de API zero. Transporte/pagamentos reais e consumo de energia não são avaliados. Modelo indisponível, chamada sem texto ou orçamento esgotado torna a medição BLOCKED, não uma nota comercial. Nenhuma mensagem ou metadado de teste deve entrar no contexto do modelo. O resultado não é uma prova de atendimento infalível nem de criação de pedido em produção.
## Limites da base limpa

Retries não fazem fallback automático entre provedores: reutilizam o mesmo provedor, modelo, prompt e contexto. Falhas de autenticação, configuração, modelo inexistente, cobrança e quota esgotada não são repetidas. `ai_attempt_events` não armazena prompt, mensagens, contato ou credencial; a medição agregada continua sendo responsabilidade de [ai-metering](../../../server/ai-metering.mjs). O truncamento específico de Gemini está coberto por `scripts/test-gemini-truncation.mjs` e a resiliência por `scripts/test-ai-resilience.mjs`.

## Transporte e concorrência

Quando o transporte WhatsApp falha depois de possivelmente entregar a mensagem, o registro fica com `sent: false` e `ambiguous: true`; o retry manual é bloqueado até a equipe conferir a conversa, evitando duplicação. Os locks por contato/unidade e a fila do turno são processuais (`Map`/`Set` em memória): a garantia vale para uma única instância do servidor. Após reinicialização, o estado do lock não é recuperado; uma nova execução parte dos registros persistidos e não reutiliza uma geração interrompida.

## Falha

Quando a chamada não produz texto, o fluxo ao vivo grava um aviso interno e não envia resposta comercial. Respostas determinísticas de catálogo e regras registradas podem responder sem chamada ao modelo; sem resposta determinística aplicável nem texto do modelo, o sistema registra aviso não enviado em vez de improvisar oferta comercial. [ai:748](../../../server/ai.mjs) · [inbound:202](../../../server/inbound.mjs)

**Impacto previsto.** Alterar o retorno de `callBYOK` afeta o atendimento, a telemetria e qualquer consumidor administrativo. O atendimento usa `maxRetries: 2`; chamadas administrativas permanecem sem retry implícito. O Single-agent e o Gemini Truncation Fix recebem a mesma resposta do provedor sem duplicar a política de falha.

Para Ollama multimodal, `callBYOK` converte a imagem JPEG, PNG ou WebP da mensagem do cliente para `messages[].images` no `/api/chat`. O conteúdo visual é dado não confiável e a proteção de 25 MB aplica-se antes do envio. Com produto e quantidade conhecidos, um upload sem pergunta recebe “Recebi a arte, obrigado.” sem chamar o modelo; uma pergunta explícita sobre a imagem mantém a descrição visual, mas remove perguntas repetidas de produto, quantidade e confirmação da arte. Se o cliente confirmar a imagem em uma mensagem seguinte, preço e contexto usam o arquivo já recebido e não pedem novo envio. [EVAL de imagem](../../../scripts/test-ai-image-context.mjs)
