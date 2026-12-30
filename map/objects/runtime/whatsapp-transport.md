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

O worker Baileys 6.7.24 diferencia o JID remoto observado (remoteJid) da identidade PN (senderPn); senderLid conflitante não autoriza associação. A rota privada fica vinculada à mensagem inbound real, identidade, unidade, número, conta conectada e geração local da sessão. Texto, áudio/voz, retomada e retry consultam o mesmo destino; o worker conserva o socket/conta autorizados durante fila e presença, revalidando imediatamente antes de sendMessage; nunca usam o cache legado sem origem comprovada. Número explícito indisponível, conta/geração divergente, rota ambígua ou ausente em conversa legada bloqueiam envio. Um contato manual PN sem histórico comprovado nem conflito mantém o caminho normal. Reconexão/restart com mesma sessão preserva geração; logout, reparo explícito de sessão e troca de provedor invalidam o vínculo. A geração não é portátil por backup.

fromMe só registra conversa quando a origem é coerente. Entrada de mídia revalida conta, worker, geração e número após transcrição, antes de associar a conversa. Colisões PN/LID e mudanças de sessão geram aviso apenas interno, sem conteúdo/JID, sem associação ou envio; a mensagem ambígua não fica gravada no CRM e deve ser conferida manualmente no WhatsApp original. O marcador opaco bloqueador acompanha transferência e backup, mas JID/conta/geração não são exportados, nem exibidos via API da conversa/MCP; importação de backup de mensagens exige nova observação. A configuração não criada nem mensagem rejeitada não dispara reenvio. Testes: [EVAL de regressão](../../scripts/test-wa-lid-manual-remote.mjs), [escopo/identidade](../../scripts/test-wa-observed-route-scope.mjs). O modo --disk deste último só é executado em runner descartável sem rede, com ZAPFLOW_WA_ROUTE_DISK_ISOLATED=1, dados temporários e worker falso. São provas do contrato de aplicação, não diagnóstico definitivo de erro do WhatsApp real nem homologação de sessão.

Entrar em recepção isolada exige não haver envio anterior pendente ou incerto no worker. Em recepção isolada, o callback exige o contato e a origem QR específicos da sessão ativa; após a espera na fila, o worker solicita permissão ao pai e revalida socket/conta antes do envio. Permissão indisponível ou antiga bloqueia o transporte; não há retry. Revogação não desfaz um `sendMessage` já invocado. [EVAL](../../../scripts/test-clara-reception-session.mjs): worker Baileys com SDK falso, sem rede; `--disk` requer runner descartável sem rede e `ZAPFLOW_RECEPTION_DISK_ISOLATED=1`.
