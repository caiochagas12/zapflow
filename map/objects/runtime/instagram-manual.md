---
type: object
status: pending
universe: live
revision: pending
verified: 2026-12-29
---
# Instagram manual (MVP offline)

O canal Instagram usa [serviço separado](../../../server/instagram-manual.mjs). A conta profissional tem vínculo único na rede (conta, unidade e business ID); o token B.I.S.U. cifrado é vinculado aos três. Conversas/mensagens persistem somente no banco da unidade, identidade pelo ID Instagram escopado da pessoa e conta, sem telefone fictício, união por nome ou criação de cliente CRM. Não invoca WhatsApp, regras ou Clara, nem envia mensagem inicial/marketing. Texto manual apenas, janela estrita de 24 horas desde a última mensagem recebida elegível e limite UTF-8 de 1000 bytes (menos de 1000 caracteres). Eco, remoção, duplicatas e falha incerta são estados persistidos; não há retry automático. UI deve mostrar `uncertain`/`failed` sem confirmação e reutilizar requestId em tentativas duplicadas.

## Interface interna

`GET /api/instagram/status` retorna `{enabled,connection:{accountId,username,status,expiresAt}|null}`. Sessão e alcance de Conversas unidade inteira (`ver_todas_conversas`) são exigidos para listagem e envio; edição exigida no envio. Somente proprietário conecta/desconecta. `POST /api/instagram/connect/start` retorna requestId e URL oficial Meta; `GET /api/instagram/connect/:id` retorna fase; `POST .../:id/exchange` retorna contas verificadas; `POST .../:id/select` recebe accountId verificado e retorna status do vínculo. `POST /api/instagram/disconnect` desliga localmente, mesmo se limpeza remota falhar. Uma conta por unidade; reconnect da mesma conta preserva histórico, migração entre contas/unidades não faz parte deste MVP.

`GET /api/instagram/conversations` retorna `{conversations:[{id,accountId,senderId,lastInboundMs,lastMessageMs,channel,canSend}]}`; `GET .../conversations/:id/messages` retorna `{messages:[{id,direction,body,status,timestampMs,actorId}]}`. Limite de 200 registros por consulta nesta prévia. `POST .../conversations/:id/send` recebe `{text,requestId}` (ID estável por mensagem) e retorna `{ok,message}`; falha/estado incerto não retorna sucesso. Renderizar texto literal, nunca HTML ou links automáticos não verificados. UI não implementada neste PR.

## Limite operacional

Configuração server-side desligada por padrão. Chaves de configuração somente no servidor: `ZAPFLOW_INSTAGRAM_ENABLED`, `ZAPFLOW_INSTAGRAM_APP_ID`, `ZAPFLOW_INSTAGRAM_CONFIG_ID`, `ZAPFLOW_INSTAGRAM_APP_SECRET`, `ZAPFLOW_INSTAGRAM_VERIFY_TOKEN`, `ZAPFLOW_INSTAGRAM_REDIRECT_URI`. Sem valores reais ou opção de enviar segredo pelo painel. A factory `createInstagramPublicApp(service)` **não é montada nem possui listener** nesta etapa. Futuro deployment deve compartilhar a mesma instância retornada de `registerInstagramRoutes` e publicar exclusivamente `/instagram/callback` e `/instagram/webhook` em HTTPS válido, sem expor CRM. Callback só recebe código cifrado/TTL, a troca ocorre depois em sessão local autorizada; sem token na URL ou navegador. Estado pendente reinicia fechado. Assinatura do webhook cobre bytes crus e tamanho delimitado. Sem app/configuração Meta reais nesta etapa.

Fontes oficiais: [Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started), [webhooks](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup). Apenas permissões `instagram_basic` e `instagram_manage_messages`. A homologação exige app Meta de portfolio comercial, conta profissional, tester autorizado, HTTPS, revisão/Advanced Access e Business Verification antes de comercialização. Verificação da política de retenção/remoção de dados, carga e limites de produção ainda pendente; não tratar EVAL offline como aprovação Meta ou inbox ativo. [EVAL offline](../../../scripts/test-instagram-manual.mjs).