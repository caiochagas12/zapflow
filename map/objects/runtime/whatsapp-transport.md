---
type: object
status: verified
universe: live
revision: 134e5a3f5cc04aefab181c13942179ee6aa9e66d
verified: 2026-12-23
---
# Transporte WhatsApp

Baileys recebe eventos de socket e injeta um callback que responde ao mesmo JID. Webhooks são normalizados e recebem um callback do dispatcher unificado, que consulta o provedor ativo. Ambos entregam a mesma entrada ao processamento. [baileys:30](../../../server/baileys.mjs) · [index:533](../../../server/index.mjs) · [whatsapp-dispatcher:93](../../../server/whatsapp-dispatcher.mjs)

**Impacto previsto.** Alterar o contrato do callback afeta o registro do resultado de envio. A escolha automática do agente ocorre depois da entrada. A integração oficial Meta já possui rota normalizada, mas a conexão oficial não será ativada nesta etapa.

Imagem recebida pelo Baileys é validada e salva por unidade. JPEG, PNG e WebP reais não são tratados como mídia sem texto: `receberDoQr` passa o arquivo ao `handleInboundMessage` para a IA. Uma imagem inválida, acima do limite ou não confirmada continua apenas disponível para revisão humana. [worker](../../../server/wa-worker.mjs) · [media](../../../server/midia-recebida.mjs) · [entrada](../../../server/wa-numeros.mjs)

Envio automático reserva a cota em SQLite antes do callback para impedir corridas entre turnos; o resultado confirmado é registrado na mensagem e libera a reserva. Falha/bloqueio nunca fica marcado como enviado. A equipe vê o motivo da trava como nota interna. [travas](../../../server/operational-guardrails.mjs)

Antes da manutenção, pause a automação e desconecte números QR. O encerramento fecha o HTTP e usa a parada existente dos workers sem apagar a sessão; se havia worker ativo, retorna erro por falta de homologação do seu fluxo externo. Não equivale a garantir entrega exatamente uma vez no WhatsApp. [Parada de números](../../../server/wa-numeros.mjs).
