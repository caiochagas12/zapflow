---
type: object
status: verified
universe: live
revision: 134e5a3f5cc04aefab181c13942179ee6aa9e66d
verified: 2026-12-23
---
# Conversa, mensagem e persistência

A conversa é identificada pelo contato. SQLite guarda mensagens ligadas por contact_id, remetente, nome do agente, corpo e metadados. O atendimento lê as últimas 12 em ordem cronológica. O agrupamento de entradas consecutivas lê até 20 e para no primeiro remetente diferente de cliente. O temporizador existe em memória. [db:202](../../../server/db.mjs) · [ai:613](../../../server/ai.mjs) · [inbound:214](../../../server/inbound.mjs) · [inbound:265](../../../server/inbound.mjs)

**Impacto previsto.** Mudar a identidade da conversa afeta histórico, agrupamento e pausa. O Single-agent implementado preserva o histórico e o agrupamento atuais.

Mensagem com imagem guarda só `imageUrl` e os metadados da legenda; o conteúdo binário permanece na pasta privada da unidade. No turno multimodal, Ollama recebe a imagem em base64 no campo `images`. Uma nova tentativa recupera o arquivo salvo pelo URL interno, sem depender de payload em memória ou enviar base64 ao banco. [mídia](../../../server/media-storage.mjs) · [entrada](../../../server/inbound.mjs) · [EVAL](../../../scripts/test-ai-image-context.mjs)

O follow-up da checklist de orçamento usa um temporizador de 12 segundos ancorado na última mensagem persistida após a confirmação da foto. Antes de enviar, verifica a âncora e a pausa do contato; mensagem nova, resposta de equipe ou pausa tornam o temporizador obsoleto. Um temporizador por contato/unidade evita duplicação. Em simulação, persiste `checklistFollowup` com `simulated: true` e não chama transporte. [EVAL](../../../scripts/test-clara-checklist-followup.mjs)

No SIGTERM/SIGINT, a entrada HTTP é fechada, rodadas periódicas são canceladas e tarefas de resposta já agendadas permanecem no event loop até drenar. Tarefa pendente sem progresso ou prazo de 30 s excedido não recebe exit 0. [Ciclo de vida](../../../server/shutdown.mjs) · [EVAL HTTP](../../../scripts/test-shutdown-http.mjs) · [EVAL de tarefas](../../../scripts/test-shutdown-lifecycle.mjs).

Mídia da conversa respeita o alcance do cargo; referências de mensagens legadas permanecem válidas. O áudio compartilhado em disco exige vínculo com mensagem da unidade. [Política](../../../server/alcance.mjs) · [EVAL](../../../scripts/test-media-authorization.mjs)

A aba Conversas apresenta uma lista única de contatos autorizados da unidade, sem filtros por setor, número ou atribuição. A busca por nome/telefone continua; quando há mais de um número, a origem pode ser identificada sem segmentar a lista. As verificações de alcance legado por setor/atendente permanecem enquanto o backend as exigir; a UI deixa de exibir atribuição e configuração de distribuição. [Lista e acesso](../../../src/App.tsx) · [Regressão de navegador](../../../scripts/test-conversation-flat.mjs)

Na ficha do cliente, a confirmação visual identifica o contato e exige ação explícita. Cancelar ou Escape não envia exclusão; a ação fica bloqueada durante a requisição, e um erro da API permanece visível. O servidor continua exigindo autorização e preservando contatos com vínculos comerciais/financeiros. [Ficha](../../../src/components/CustomerSheet360.tsx) · [EVAL de interface](../../../scripts/test-customer-delete-modal.mjs) · [EVAL de persistência](../../../scripts/test-contact-deletion.mjs)

O cabeçalho de Mensagens mantém status e pausa/retomada da IA, retorno à lista no celular e acesso à ficha. Etapa, Pix, proposta e rascunho de follow-up são acessíveis pela ficha. No celular, a ficha abre em uma tela com retorno à conversa; Pix e follow-up retornam ao fluxo original do chat. [Interface](../../../src/App.tsx) · [EVAL](../../../scripts/test-inbox-header.mjs)

Por decisão posterior de produto, o inbox não oferece configuração de setores/distribuição, presença, atribuição, transferência, retorno à fila, finalização ou reabertura de atendimento, nem inicia consultas da central de distribuição. A identificação do número de origem, o alcance legado de acesso, a ficha, o histórico, o compositor, a IA e as ações comerciais permanecem. O modal e seus handlers/estilos exclusivos foram removidos. O backend não registra mais distribuição em entrada de mensagem, presença ou consultas de painel, não atribui automaticamente após resposta humana e recusa as mutações legadas de setor, distribuição, presença, atribuição, transferência, fila e encerramento com 410 após as verificações de autorização. Configuração antiga habilitada não reativa o recurso e não dispara mensagem de encerramento. Registros, tabelas, autorização por setor/atendente e autoria permanecem; o desligamento explícito de usuário mantém a transferência de registros legados para recuperação segura de acesso (fora do inbox). A visão de rede/mesa ainda pode ler os agregados históricos com distribuição e presença desativadas; não cria atribuição. [Backend](../../../server/setores.mjs) · [ACL](../../../server/atendimento.mjs) · [EVAL](../../../scripts/test-distribuicao.mjs) · [ACL legado](../../../scripts/test-multiatendimento.mjs). [EVAL](../../../scripts/test-inbox-no-distribution.mjs)

Na Central de múltiplas unidades, WhatsApp mantém estado e identificação dos números, acesso à unidade e contagem/tempo das conversas aguardando resposta conforme o contrato autorizado da rede. O painel Aguardando resposta mantém busca e botão Responder em lista e cartões, inclusive no celular; não apresenta atribuição, presença, setores, distribuição, finalização ou o alerta legado de conversa sem atendente. A remoção visual não altera permissões, dados nem rotas; métricas de espera não são inferências de revisão humana. [WhatsApp](../../../src/components/WhatsAppRede.tsx) · [Pendências](../../../src/components/OperacaoRede.tsx) · [EVAL](../../../scripts/test-rede-no-distribution-ui.mjs)
