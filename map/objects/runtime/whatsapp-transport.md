---
type: object
status: verified
universe: live
revision: 3b4d158577c87b52371826a3caa7e0142580fc57
verified: 2026-12-15
---
# Transporte WhatsApp

Baileys recebe eventos de socket e injeta um callback que responde ao mesmo JID. Webhooks são normalizados e recebem um callback do dispatcher unificado, que consulta o provedor ativo. Ambos entregam a mesma entrada ao processamento. [baileys:30](../../../server/baileys.mjs) · [index:533](../../../server/index.mjs) · [whatsapp-dispatcher:93](../../../server/whatsapp-dispatcher.mjs)

**Impacto previsto.** Alterar o contrato do callback afeta o registro do resultado de envio. A escolha automática do agente ocorre depois da entrada. A integração oficial Meta já possui rota normalizada, mas a conexão oficial não será ativada nesta etapa.
