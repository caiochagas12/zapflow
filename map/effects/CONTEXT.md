# Impacto de mudar a seleção do agente

**Verificado.** [Seleção automática](../processes/agent-routing.md) identifica o ponto de decisão em `processIncomingMessage`. [Perfil e skills](../objects/runtime/agent-and-skills.md) identifica os consumidores da escolha.

**Implementado na base limpa.** O agente escolhido alimenta `system_prompt`, skills, telemetria, nome da mensagem e fallback em [ai.mjs](../../server/ai.mjs#L621).

**Implementado.** O Single-agent persiste a preferência e resolve o agente antes das heurísticas de nicho e preço. A mudança preserva histórico, catálogo, pausa humana, provedor e transporte. O catálogo real, aprovação humana e WhatsApp oficial permanecem fora desta etapa.

**Risco.** Consumidores externos ao mapa não foram inventariados. Antes do próximo port, atualizar este índice e executar os testes de agentes, entrada, catálogo e WhatsApp.
