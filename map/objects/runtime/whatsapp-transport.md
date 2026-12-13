---
type: object
status: verified
universe: live
revision: 89640d9
verified: 2026-12-13
---
# Transporte WhatsApp

Baileys recebe eventos de socket e injeta um callback que responde ao mesmo JID. Webhooks são normalizados e recebem um callback do dispatcher unificado, que consulta o provedor ativo. Ambos entregam a mesma entrada ao processamento. [baileys:30](../../../server/baileys.mjs#L30) · [index:533](../../../server/index.mjs#L533) · [whatsapp-dispatcher:93](../../../server/whatsapp-dispatcher.mjs#L93)

**Impacto previsto.** Alterar o contrato do callback afeta o registro do resultado de envio. A escolha automática do agente ocorre depois da entrada. A integração oficial Meta já possui rota normalizada, mas a conexão oficial não será ativada nesta etapa.
