import { comprimirMiddleware } from './comprimir.mjs';
import { installShutdown, shutdownGate, schedulePeriodic, runBackground } from './shutdown.mjs';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, getSetting, localDate, setSetting, uid, fecharBoot, naUnidade, comUnidade, unidadeAtualId, versaoDosContatos } from './db.mjs';
import { escolherUnidadeMiddleware, manterUnidade, conferirAcessoAUnidade, ID_UNIDADE_PRINCIPAL, idsDasUnidadesAtivas, ehDono, podeAbrirUnidade, redeDb, fecharBancosParaShutdown } from './rede.mjs';
import { registerRedeRoutes } from './rede-routes.mjs';
import { registerEquipeRoutes } from './equipe-routes.mjs';
import { exigirPermissaoMiddleware, filtrarBootstrap, filtrarMetricas, pode } from './permissoes.mjs';
import { alcanceMiddleware, clienteNoAlcanceDoModulo, atendeFila, consultaLiberada, filtroClienteDasMetricas, motivoContraAcaoDaConsulta, midiaNoAlcance, semReais, veValores } from './alcance.mjs';
import { registerPerfilRoutes } from './perfil.mjs';
import { registerVerComoRoutes, verComoMiddleware } from './ver-como.mjs';
import { nivelEmpresaMiddleware, registerPadroesRoutes } from './padroes.mjs';
import { auditoriaMiddleware, registrarAuditoria } from './auditoria.mjs';
import { handleInboundMessage, handleClaraHomologationTurn, getAutoReplyConfig, saveAutoReplyConfig, pickRuleReply, pauseAutomation, resumeAutomation, resumePendingAutomation, retryFailedAiTurn, recoverDueAiTurns, continueAfterHumanApproval, scheduleChecklistFollowup, resumeReceptionSession } from './inbound.mjs';
import { reviewInbound } from './scope-review.mjs';
import { simulatedArtworkDelivery } from './clara-artwork-feedback.mjs';
import { artworkDeliveryStatus, deliverArtworkForReview } from './clara-artwork-delivery.mjs';
import { pollClaraAsaasSandbox } from './clara-pix-homologation.mjs';
import { claraHomologationAllowed, claraHomologationUnitSelected, pauseClaraCancellationForReview } from './clara-order-runtime.mjs';
import { inspectSecurity } from './security-guard.mjs';
import {
  securityHeadersMiddleware,
  strictCorsMiddleware,
  requireAuthMiddleware,
  registerAuthRoutes,
  mcpRateLimiter,
} from './auth-security.mjs';
import {
  callBYOK,
  getConsultAiStatus,
  setConsultAiPreference,
  testConsultAiConnection,
  processIncomingMessage,
  upgradeModel,
  generateProposalForContact,
} from './ai.mjs';
import { NICHE_PACKS, queryDataJudProcess, auditLeadWebsite, runNutriAssessment } from './packs.mjs';
import { connectWhatsApp, disconnectWhatsApp, sendWhatsAppAudio } from './baileys.mjs';
import { numeroDoTelefone, pastaDeMidia, retomarNumerosDaUnidade, pararNumerosParaShutdown, verifiedReceptionBinding, verifiedOrderPaymentBinding, lerNumero, enviarTexto } from './wa-numeros.mjs';
import { registerNumerosRoutes } from './wa-numeros-routes.mjs';
import { receptionStatus, changeReceptionSession } from './clara-pilot.mjs';
import { receptionAuthority } from './clara-pilot-authority.mjs';
import { registerClaraPilotReadinessRoute } from './clara-pilot-readiness.mjs';
import { registerMapaRoutes } from './mapa.mjs';
import { registerOperacaoRoutes } from './operacao.mjs';
import { registerChatInternoRoutes } from './chat-interno.mjs';
import { registerFinanceiroRedeRoutes } from './financeiro-rede.mjs';
import { registerRelatoriosRedeRoutes } from './relatorios-rede.mjs';
import { registerAtendimentoRoutes, autorDaMensagem } from './atendimento.mjs';
import { registerSetoresRoutes } from './setores.mjs';
import { registerNotasInternasRoutes, notasComoMensagens } from './notas-internas.mjs';
import { approvalsAsMessages, recoverInterruptedApprovals, registerHumanApprovalRoutes } from './human-approval.mjs';
import { registerRastroRoutes, autorDaRequisicao } from './rastro.mjs';
import { registerProcessosRoutes } from './processos.mjs';
import { registerAjustesRoutes } from './ajustes.mjs';
import { registerAvisosRoutes, iniciarRodadaDeAvisos } from './avisos.mjs';
import { registerTransferenciaRoutes } from './transferencia.mjs';
import { registerCalendarioRoutes } from './calendario-empresa.mjs';
import { registerCamposRoutes } from './campos.mjs';
import { registerFunisRoutes } from './funis-rotas.mjs';
import { registerCombinadosRoutes } from './combinados.mjs';
import { listarFunis } from './funis.mjs';
import { registerNegociacoesRoutes } from './negociacoes.mjs';
import { registerClienteNoLoopRoutes, iniciarRodadaDoClienteNoLoop } from './cliente-no-loop.mjs';
import { registerClientePaginaRoutes } from './cliente-pagina.mjs';
import { registerRecursosRoutes, iniciarRodadaDeRecursos } from './recursos.mjs';
import { registerCarteiraRoutes, iniciarRodadaDaCarteira, customerPurchaseView } from './carteira.mjs';
import { registerInstagramRoutes } from './instagram-manual.mjs';
import { registerDesligamentoRoutes } from './desligamento.mjs';
import { registerRateiosRoutes } from './rateios.mjs';
import { registerCatalogoEmpresaRoutes, guardaDoCatalogo } from './catalogo-empresa.mjs';
import { agentesDonoMiddleware, gereAgentes, marcarCriador, podeMexerNoDele } from './agentes-dono.mjs';
import { registerBackupRoutes } from './backup-unidade.mjs';
import { registerCentralGestaoRoutes } from './central-gestao.mjs';
import { registerHorasRoutes } from './horas.mjs';
import { registerComissoesRoutes } from './comissoes.mjs';
import { registerOperacaoEquipeRoutes } from './equipe.mjs';
import { registerMesaRoutes } from './mesa.mjs';
import { registerPacotesRoutes } from './pacotes.mjs';
import { registerDependenciasRoutes } from './dependencias.mjs';
import { registerContratosRoutes, aceitarProposta, recusarProposta, aoCriarProposta, aoEnviarProposta, copiarDetalhes } from './contratos.mjs';
import {
  sendWhatsAppTextUnified as sendWhatsAppText,
  getWhatsAppStatusUnified as getWhatsAppStatus,
  registerWhatsAppWebhookRoutes,
  getActiveWhatsAppProvider,
} from './whatsapp-dispatcher.mjs';
import { handleMcpRequest, MCP_TOOLS } from './mcp.mjs';
import { generatePixCharge } from './pix.mjs';
import { AUDIO_DIR, getVoiceConfig, getVoiceStudioStatus, synthesizeSpeech } from './voice.mjs';
import { PUBLIC_API_CATALOG, enrichApiCatalog, getPublicApiAuditSummary } from './api-catalog.mjs';
import { validateCatalogPayload } from './intel/catalog-runtime.mjs';
import { playbooksForBootstrap, CRM_MODULES } from './niche-playbooks.mjs';
import { consultQuery, CONSULT_SUGGESTIONS, getMindMap, applyConsultAction } from './consult.mjs';
import { registerTrackingRoutes } from './tracking.mjs';
import { registerSystemRoutes, readSystemConfig, detectImageTypeFromMagic } from './garimpo-system.mjs';
import { registerDocTemplateRoutes } from './doc-templates.mjs';
import { registerFinanceV3Routes } from './finance-routes-v3.mjs';
import { computeFinancialOverview, registerEntryPayment, syncLegacyExpenseToFinance, syncOrderToFinance } from './finance-v3.mjs';
import { registerCatalogV3Routes } from './catalog-routes-v3.mjs';
import { applyOrderStockLifecycle, createCatalogProduct } from './catalog-v3.mjs';
import { insertOrderLines, listOrderLines, normalizeOrderItems, ordersWithLines, syncLegacyOrderAggregate } from './order-lines.mjs';
import { instantiateProductionChecklists, productionSummary, registerProductionRoutes, validateProductionCompletion } from './production-workflow.mjs';
import { assertProductionAuthorized, initializeOrderPaymentTerms, refreshOrderPaymentTerms, orderWithFinancialAccess, registerOrderFinancialRoutes } from './order-financial-workflow.mjs';
import { recheckClaraProductionNotices } from './clara-production-notice.mjs';
import { computeUnifiedMetrics } from './metrics-unified.mjs';
import { persistOrder } from './persist-order.mjs';
import { decideClaraOrderReview } from './clara-operational-order.mjs';
import { deliverPrivatePixRequest } from './clara-private-pix-delivery.mjs';
import {claraArtworkSignalStatus, sendApprovedClaraSignal} from './clara-artwork-signal.mjs';
import { listKanbanHistory, moveKanbanCard, recordKanbanHistory, updateBoardStages } from './kanban.mjs';
import { fetchGitHubSkill } from './agent-skills.mjs';
import { createAgentUpdateHandler } from './agent-update.mjs';
import { registerCommercialWorkflowRoutes, COMMERCIAL_STAGES, changeCommercialStage, isLostProposal } from './commercial-workflow.mjs';
import { getAgentRouting, saveAgentRouting } from './agent-routing.mjs';
import { getGoogleCalendarStatus, listMeetingsDetailed, registerGoogleCalendarRoutes } from './google-calendar.mjs';
import { assertProductionAssetsReady, registerOrderAssetRoutes } from './order-assets.mjs';
import { registerOrderTechnicalRoutes } from './order-technical.mjs';
import { registerOrderLifecycleRoutes } from './order-lifecycle.mjs';
import { registerOrderExchangeRoutes } from './order-exchanges.mjs';
import { registerOperationsWorkspaceRoutes } from './operations-workspace.mjs';
// Por último: os índices precisam de todas as tabelas já criadas pelos módulos acima.
import { registerInboxOrganizationRoutes } from './inbox-organization.mjs';
import './indices.mjs';
import { contatoPorTelefone, telefoneIncompleto, telefoneParaGuardar, semVinculoWhatsApp } from './telefone.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT || 4180);

const app = express();
app.disable('x-powered-by');
// Rota casa só com o caminho exato: /api/Contacts ou /api/contacts/ não chegam no mesmo handler
// de /api/contacts. As travas de alcance, valores, agentes e catálogo olham o caminho; se o
// roteador aceitasse variações, bastava trocar uma letra para passar por fora delas.
app.set('case sensitive routing', true);
app.set('strict routing', true);
// Confia no X-Forwarded-* só quando quem conecta é um proxy da rede local ou
// privada (Traefik do Dokploy, Nginx na mesma máquina, rede do Docker). Quem
// acessa direto por http://IP:4180 não consegue forjar IP nem protocolo.
// Proxy em outro endereço: TRUST_PROXY=<ip ou número de saltos>.
const TRUST_PROXY = process.env.TRUST_PROXY || 'loopback, linklocal, uniquelocal';
app.set('trust proxy', /^\d+$/.test(TRUST_PROXY) ? Number(TRUST_PROXY) : TRUST_PROXY === 'true' ? true : TRUST_PROXY);
// Primeiro filtro: em qual unidade esta requisição roda (banco, configurações, tudo).
app.use(shutdownGate);
app.use(escolherUnidadeMiddleware);
app.use(securityHeadersMiddleware);
app.use(strictCorsMiddleware);
// Corpo de requisição comprimido em Brotli (Content-Encoding: br) é recusado antes de ser lido:
// o decodificador Brotli do Node (1.0.3 a 1.2.0) tem falha crítica (CVE-2026-111497, "node2shell").
// Navegador, WhatsApp, Meta e Pix não mandam corpo comprimido; só gzip/deflate continuam aceitos.
app.use((req, res, next) => {
  const enc = String(req.headers['content-encoding'] || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
  if (enc.some((e) => !['identity', 'gzip', 'x-gzip', 'deflate'].includes(e))) {
    res.setHeader('Connection', 'close');
    return res.status(415).json({ ok: false, error: 'Codificação de corpo não aceita.' });
  }
  next();
});
app.use(comprimirMiddleware);
const captureTrackingBody = (req, _res, buffer) => {
  if (req.path === '/t/collect') req.trackingRawBody = buffer;
  if (req.path === '/api/whatsapp/webhook') req.rawBody = buffer; // assinatura da Meta é sobre os bytes crus
};
app.use(manterUnidade(express.json({ limit: '10mb', verify: captureTrackingBody })));
registerAuthRoutes(app);
app.use(requireAuthMiddleware);
// "Ver como": a requisição passa a ser da pessoa vista (só leitura). Antes da escolha da unidade.
app.use(verComoMiddleware);
// Depois do login: a pessoa só fica numa unidade que ela pode abrir.
app.use(conferirAcessoAUnidade);

// Auditoria (registra ao terminar a resposta) e permissões do cargo.
app.use(auditoriaMiddleware);
app.use(exigirPermissaoMiddleware);
// Alcance do cargo (meus / equipe / unidade) e valores em R$, aplicados na saída da API.
app.use(alcanceMiddleware);
// Padrões da empresa: ?nivel=empresa nas Conexões lê e grava o padrão (não a unidade).
app.use(nivelEmpresaMiddleware);

// Empresas, unidades, cargos, pessoas e auditoria da rede.
registerVerComoRoutes(app);
registerPadroesRoutes(app);
registerRedeRoutes(app);
registerEquipeRoutes(app);
// Meu perfil (foto, nome, telefone, assinatura, avisos): cada um o seu.
registerPerfilRoutes(app);
registerBackupRoutes(app, express);

const MEDIA_DIR = path.resolve(__dirname, '..', 'data', 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });

// --- MCP Endpoint (JSON-RPC 2.0 + Bearer token) ---
app.post('/mcp', mcpRateLimiter, handleMcpRequest);
app.get('/api/mcp/info', (_req, res) => {
  res.json({
    endpoint: comUnidade(`http://127.0.0.1:${PORT}/mcp`),
    token: getSetting('mcp_token', ''),
    tools: MCP_TOOLS,
  });
});
app.post('/api/mcp/rotate-token', (_req, res) => {
  const next = 'zfw_' + crypto.randomBytes(20).toString('hex');
  setSetting('mcp_token', next);
  res.json({ token: next });
});

// --- Static audio & media files (TTS / mic recordings / photos) ---
// Arquivos que chegaram de fora: abertos numa "caixa de areia" (sem script, sem formulário, sem página),
// e o que não é foto ou áudio é sempre baixado, nunca aberto no navegador com a sessão do atendente.
const INLINE_MEDIA = /\.(jpe?g|png|webp|ogg|mp3|m4a|wav|webm)$/i;
const mediaStaticOptions = {
  dotfiles: 'deny',
  index: false,
  redirect: false,
  setHeaders(res, filePath) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; sandbox");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'private, no-store');
    if (!INLINE_MEDIA.test(filePath)) res.setHeader('Content-Disposition', 'attachment');
  },
};
const autorizarMidia = prefixo => (req, res, next) => midiaNoAlcance(req, prefixo) ? next() : res.sendStatus(404);
app.use('/api/audio', manterUnidade(autorizarMidia('/api/audio')), manterUnidade(express.static(AUDIO_DIR, mediaStaticOptions)));
// Mídia recebida e enviada: cada unidade lê só a própria pasta.
const estaticosDeMidia = new Map();
app.use(
  '/api/media',
  manterUnidade(autorizarMidia('/api/media')),
  manterUnidade((req, res, next) => {
    const dir = pastaDeMidia(unidadeAtualId());
    if (!estaticosDeMidia.has(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      estaticosDeMidia.set(dir, express.static(dir, mediaStaticOptions));
    }
    return estaticosDeMidia.get(dir)(req, res, next);
  })
);

// --- Rastreamento de origem (UTM / gclid) + Base de clientes ---
registerTrackingRoutes(app, {
  getConnectedNumber: () => String(getWhatsAppStatus()?.connectedUser?.id || '').split(/[:@]/)[0],
});

// --- Conexões, API e chaves, Conta/Sistema, Travas e Onboarding (Garimpo -> ZapFlow) ---
registerSystemRoutes(app, {
  getWhatsAppStatus,
  getVoiceConfig,
  getVoiceStudioStatus,
  callBYOK,
  mcpToolsCount: MCP_TOOLS.length,
});

// --- Modelos (Guias) de Propostas, Contratos e Avisos + Geração IA com dados do CRM ---
registerDocTemplateRoutes(app, { callBYOK });

// --- Financeiro 3.0 (Núcleo Unificado, Contratos, Projetos, Telemetria IA & Conciliação) ---
registerFinanceV3Routes(app);

// --- Catálogo 3.0 (Produtos/Serviços, Composição, Estoque, Fornecedores & Reposição) ---
// Itens do catálogo da empresa: nome e descrição só mudam na Central; preço, se a empresa liberar.
app.use(guardaDoCatalogo);
app.use(agentesDonoMiddleware);
registerCatalogV3Routes(app);

// --- Google Calendar & Google Meet + Agenda Completa ---
registerGoogleCalendarRoutes(app);

// --- Indicadores Unificados (Single Source of Truth) ---
app.get('/api/metrics/unified', async (req, res) => {
  const days = Math.max(1, Math.min(365, Number(req.query?.days) || 30));
  const origin = `${req.protocol}://${req.get('host')}`;
  const voiceStatus = await getVoiceStudioStatus();
  const unified = computeUnifiedMetrics({
    filtroCliente: filtroClienteDasMetricas(req),
    days,
    whatsappStatus: getWhatsAppStatus(),
    voiceStatus,
    publicApisCount: PUBLIC_API_CATALOG.length,
    googleCalendarStatus: getGoogleCalendarStatus(origin),
  });
  res.json({ ok: true, ...filtrarMetricas(unified, req.permissoes) });
});

// --- Kanban Transacional (Comercial & Operacional) ---
app.post('/api/kanban/move', (req, res) => {
  try {
    const out = moveKanbanCard({
      board: String(req.body?.board || ''),
      entityId: String(req.body?.entityId || ''),
      toStage: String(req.body?.toStage || ''),
      toIndex: req.body?.toIndex !== undefined ? req.body.toIndex : null,
      actor: String(req.authUser?.role || req.authUser?.cargo || (req.authType === 'session' ? 'user' : 'owner')),
      note: String(req.body?.note || ''),
      override: Boolean(req.body?.override),
      overrideReason: String(req.body?.overrideReason || ''),
      expectedVersion: req.body?.expectedVersion ?? req.body?.aggregate_version,
      reopenCompleted: req.body?.reopenCompleted === true,
    });
    res.json(out);
  } catch (err) {
    res.status(err.statusCode || 400).json({ ok: false, error: err.message, code: err.code, currentVersion: err.currentVersion });
  }
});

app.get('/api/kanban/history', (req, res) => {
  const items = listKanbanHistory({
    board: req.query?.board ? String(req.query.board) : null,
    entityId: req.query?.entityId ? String(req.query.entityId) : null,
    limit: Number(req.query?.limit) || 60,
  });
  res.json({ ok: true, history: items });
});
registerProductionRoutes(app);
registerOrderFinancialRoutes(app);
registerOrderAssetRoutes(app);
function canSendArtworkForReview(req,orderId){
  const order=db.prepare('SELECT contact_id FROM orders WHERE id=?').get(orderId);
  const contact=order&&db.prepare('SELECT * FROM contacts WHERE id=?').get(order.contact_id);
  return Boolean(req.authType==='session'&&ehDono(req.authUser)&&req.contextoUnidade?.origem==='explicita'&&receptionAuthority(req.authUser.id,req.authUser.sessionId,unidadeAtualId())&&contact&&clienteNoAlcanceDoModulo(req,'conversas',contact)&&clienteNoAlcanceDoModulo(req,'funil',contact));
}
app.get('/api/orders/:id/artwork/:versionId/send-for-review',(req,res)=>{
  if(!canSendArtworkForReview(req,req.params.id))return res.status(403).json({ok:false,error:'Operador autorizado necessário.'});
  res.json({ok:true,status:artworkDeliveryStatus(req.params.id,req.params.versionId),simulated:claraHomologationUnitSelected()});
});
app.post('/api/orders/:id/artwork/:versionId/send-for-review',async(req,res)=>{
  if(!canSendArtworkForReview(req,req.params.id))return res.status(403).json({ok:false,error:'Operador autorizado necessário.'});
  try{
    const result=await deliverArtworkForReview(req.params.id,req.params.versionId,{actorId:req.authUser.id,actorSessionId:req.authUser.sessionId,verifiedBinding:verifiedOrderPaymentBinding,
      send:({phone,numeroId,text,image,receptionCheck})=>enviarTexto(lerNumero(numeroId),phone,text,{typing:false,artworkImage:image,receptionCheck})});
    res.json({ok:true,...result,simulated:claraHomologationUnitSelected()});
  }catch{res.status(409).json({ok:false,error:'Envio não confirmado. Confira a conversa antes de prosseguir.'});}
});
function canRequestClaraSignal(req,orderId) {
  const order=db.prepare('SELECT contact_id FROM orders WHERE id=?').get(orderId);
  const contact=order&&db.prepare('SELECT * FROM contacts WHERE id=?').get(order.contact_id);
  return Boolean(req.authType==='session'&&req.authUser?.id&&receptionAuthority(req.authUser.id,req.authUser.sessionId,unidadeAtualId())&&contact&&
    (ehDono(req.authUser)||(pode(req.permissoes,'conversas','editar')&&pode(req.permissoes,'financeiro','criar')&&pode(req.permissoes,'funil','editar')&&req.permissoes?.verValores!==false))&&
    clienteNoAlcanceDoModulo(req,'conversas',contact)&&clienteNoAlcanceDoModulo(req,'funil',contact));
}
app.get('/api/orders/:id/clara-pix-signal',(req,res)=>{
  if(!canRequestClaraSignal(req,req.params.id))return res.status(403).json({ok:false,error:'Operador autorizado necessário.'});
  res.json({ok:true,status:claraArtworkSignalStatus(req.params.id)});
});
app.post('/api/orders/:id/clara-pix-signal',async(req,res)=>{
  if(!canRequestClaraSignal(req,req.params.id))return res.status(403).json({ok:false,error:'Operador autorizado necessário.'});
  try{
    const outcome=await sendApprovedClaraSignal(req.params.id,{actorId:req.authUser.id,actorSessionId:req.authUser.sessionId,verifiedBinding:verifiedOrderPaymentBinding,
      send:({phone,numeroId,text,image,receptionCheck})=>enviarTexto(lerNumero(numeroId),phone,text,{typing:false,pixImage:image,receptionCheck})});
    res.json({ok:true,...outcome});
  }catch{res.status(409).json({ok:false,error:'Envio não confirmado; confira o estado do sinal antes de prosseguir.'});}
});
registerOrderTechnicalRoutes(app);
registerOrderLifecycleRoutes(app);
registerOrderExchangeRoutes(app);
registerOperationsWorkspaceRoutes(app);

function lerEstoqueBaixo() {
  return db
    .prepare(
      `SELECT p.*, s.name as supplier_name, s.phone as supplier_phone
       FROM products p
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       WHERE p.active = 1 AND p.track_stock = 1 AND p.stock >= 0 AND p.stock <= p.min_stock
       ORDER BY p.stock ASC`
    )
    .all();
}

function estoqueBaixoDoDia() {
  return { date: localDate(), ordersCount: 0, totalSales: 0, totalReceivedToday: 0, totalExpenses: 0, netProfit: 0, operatingResultToday: 0, lowStock: lerEstoqueBaixo(), summaryText: '', parcial: true };
}

function computeDailyClose() {
  const today = localDate();
  const fin1d = computeFinancialOverview({ days: 1 });
  const fin30d = computeFinancialOverview({ days: 30 });
  const allOrders = db.prepare("SELECT * FROM orders WHERE op_stage != 'cancelado' ORDER BY created_at DESC").all();
  const todayOrders = allOrders.filter((o) => o.created_at && localDate(o.created_at) === today);
  const allExpenses = db.prepare('SELECT * FROM expenses ORDER BY created_at DESC').all();
  const todayExpenses = allExpenses.filter((e) => e.created_at && localDate(e.created_at) === today);

  // Alinhado com Financeiro 3.0: diferencia caixa efetivo de competência/faturamento
  const totalSales = Number(fin1d.summary?.billedBrl ?? 0);
  const totalReceivedToday = Number(fin1d.summary?.receivedBrl ?? 0);
  const totalExpenses = Number(fin1d.summary?.paidExpensesBrl ?? 0);
  const netProfit = Number((totalReceivedToday - totalExpenses).toFixed(2));
  const operatingResultToday = Number(fin1d.summary?.operatingResultBrl ?? 0);

  const lowStock = db
    .prepare(
      `SELECT p.*, s.name as supplier_name, s.phone as supplier_phone
       FROM products p
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       WHERE p.active = 1 AND p.track_stock = 1 AND p.stock >= 0 AND p.stock <= p.min_stock
       ORDER BY p.stock ASC`
    )
    .all();

  const lines = [
    `FECHAMENTO DO DIA (${today})`,
    `• Pedidos hoje: ${todayOrders.length}`,
    `• Receita recebida (caixa): R$ ${totalReceivedToday.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
    `• Faturado (competência): R$ ${totalSales.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
    `• Despesas pagas: R$ ${totalExpenses.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
    `• Fluxo líquido hoje (caixa): R$ ${netProfit.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
    `• Saldo em contas (30d): R$ ${Number(fin30d.summary?.accountsBalanceBrl ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
    `• A receber em aberto: R$ ${Number(fin30d.summary?.arOpenBrl ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
  ];
  if (todayExpenses.length > 0) {
    lines.push('', 'Custos lançados:');
    for (const e of todayExpenses) {
      lines.push(`- ${e.title} (${e.category}): R$ ${Number(e.amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
    }
  }
  if (lowStock.length > 0) {
    lines.push('', 'LISTA DE REPOSIÇÃO (estoque baixo):');
    for (const p of lowStock) {
      lines.push(`- ${p.name}: restam ${p.stock} un. (mínimo ${p.min_stock})${p.supplier_name ? ` · Fornecedor: ${p.supplier_name}` : ''}`);
    }
  } else {
    lines.push('', 'Estoque: nenhum item abaixo do mínimo hoje.');
  }

  return {
    date: today,
    ordersCount: todayOrders.length,
    totalSales,
    totalReceivedToday,
    totalExpenses,
    netProfit,
    operatingResultToday,
    lowStock,
    summaryText: lines.join('\n'),
  };
}

// --- Bootstrap (single initial fetch for fast UI) ---
// Lista leve de contatos: a tela de conversas consulta a cada poucos segundos para mostrar mensagens novas.
app.get('/api/contacts', (req, res) => {
  // Com ?versao= igual à de agora, nada mudou: responde 204 sem montar a lista.
  const versao = versaoDosContatos();
  res.set('X-Contatos-Versao', versao);
  if (req.query?.versao && String(req.query.versao) === versao) return res.status(204).end();
  res.json(
    db.prepare('SELECT * FROM contacts ORDER BY sort_order ASC, COALESCE(last_message_at, created_at) DESC').all().map((c) => ({
      ...c,
      dossier: JSON.parse(c.dossier_json || '{}'),
    }))
  );
});

app.get('/api/bootstrap', async (req, res) => {
  const days = Math.max(1, Math.min(365, Number(req.query?.days) || 30));
  const origin = `${req.protocol}://${req.get('host')}`;
  // Lida antes da lista: se algo gravar no meio, a próxima pergunta "mudou?" já pega.
  const versaoContatosAntes = versaoDosContatos();
  const contacts = db.prepare('SELECT * FROM contacts ORDER BY sort_order ASC, COALESCE(last_message_at, created_at) DESC').all().map((c) => ({
    ...c,
    dossier: JSON.parse(c.dossier_json || '{}'),
  }));
  const agents = db.prepare('SELECT * FROM agents ORDER BY created_at ASC').all().map((a) => ({
    ...a,
    tools: JSON.parse(a.tools_json || '[]'),
    skills: JSON.parse(a.skills_json || '[]'),
    podeMexer: podeMexerNoDele(req, a.criado_por),
    meu: Boolean(a.criado_por) && a.criado_por === req.authUser?.id,
  }));
  const importedAgentSkills = (getSetting('agent_skills_imported', []) || []).map((s) => ({ ...s, podeMexer: podeMexerNoDele(req, s.criadoPor), meu: Boolean(s.criadoPor) && s.criadoPor === req.authUser?.id }));
  const companyProfile = getSetting('company_profile', {
    companyName: '',
    segment: '',
    whatWeDo: '',
    whoWeServe: '',
    differentials: '',
    toneOfVoice: '',
    blacklist: [],
    forbiddenJargon: [],
    serviceRules: '',
    businessHours: '',
    pickupAddress: '',
    updatedAt: '',
  });
  const workflows = db.prepare('SELECT * FROM workflows ORDER BY updated_at DESC').all().map((w) => ({
    ...w,
    nodes: JSON.parse(w.nodes_json || '[]'),
    edges: JSON.parse(w.edges_json || '[]'),
  }));
  const products = db
    .prepare('SELECT p.*, s.name as supplier_name FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id ORDER BY p.created_at DESC')
    .all();
  const proposals = db.prepare(`SELECT p.*, c.name AS contact_name,
    (SELECT created_at FROM commercial_history h WHERE h.proposal_id = p.id AND h.to_stage = 'perdido' ORDER BY created_at DESC LIMIT 1) AS lost_at
    FROM proposals p LEFT JOIN contacts c ON c.id = p.contact_id ORDER BY p.created_at DESC`).all();
  const meetings = listMeetingsDetailed();
  const suppliers = db.prepare('SELECT * FROM suppliers ORDER BY created_at DESC').all();
  const orders = ordersWithLines(db.prepare('SELECT * FROM orders ORDER BY sort_order ASC, created_at DESC').all()).map((order) => orderWithFinancialAccess(req, order, productionSummary(order.id)));
  const purchaseAccess = req.authType !== 'session' || ehDono(req.authUser) || (pode(req.permissoes, 'clientes', 'ver') && pode(req.permissoes, 'funil', 'ver'));
  const purchaseContacts = purchaseAccess ? contacts.filter(c => clienteNoAlcanceDoModulo(req, 'clientes', c) && clienteNoAlcanceDoModulo(req, 'funil', c)) : [];
  const customerPurchases = customerPurchaseView(purchaseAccess, purchaseContacts, orders);
  const expenses = db.prepare('SELECT * FROM expenses ORDER BY created_at DESC').all();
  // Cabeçalhos das ferramentas levam chave (Authorization, X-Api-Key): a tela só precisa dos nomes.
  const customTools = db.prepare('SELECT * FROM custom_tools ORDER BY created_at DESC').all().map(({ headers_json, ...t }) => ({
    ...t,
    headers: mascararCabecalhos(headers_json),
  }));
  const aiCfg = getSetting('ai_config', {});
  const pixCfg = getSetting('pix_config', { key: '', merchantName: 'ZAPFLOW', city: 'SAO PAULO' });
  const voiceStatus = await getVoiceStudioStatus();
  const whatsappStatus = getWhatsAppStatus();
  const googleCalendar = getGoogleCalendarStatus(origin);
  const unifiedMetrics = computeUnifiedMetrics({
    filtroCliente: filtroClienteDasMetricas(req),
    days,
    whatsappStatus,
    voiceStatus,
    publicApisCount: PUBLIC_API_CATALOG.length,
    googleCalendarStatus: googleCalendar,
  });

  // O que o cargo não pode ver sai zerado (mesmo formato, sem dados).
  res.set('X-Contatos-Versao', versaoContatosAntes);
  res.json(filtrarBootstrap({
    contacts,
    customerPurchases,
    contatosVersao: versaoContatosAntes,
    agents,
    agentRouting: getAgentRouting(),
    importedAgentSkills,
    gereAgentes: gereAgentes(req),
    companyProfile,
    workflows,
    products,
    proposals,
    meetings,
    suppliers,
    orders,
    expenses,
    customTools,
    apiCatalog: enrichApiCatalog(PUBLIC_API_CATALOG).sort(
      (a, b) => Number(b.stable !== false) - Number(a.stable !== false)
    ),
    nichePlaybooks: playbooksForBootstrap(),
    crmModules: CRM_MODULES,
    commercialStages: getSetting('commercial_stages', []),
    commercialQuoteStages: COMMERCIAL_STAGES,
    funis: listarFunis(),
    operationalStages: getSetting('operational_stages', []),
    kanbanHistory: listKanbanHistory({ limit: 50 }),
    // No bootstrap vai só o estoque baixo (o resto é do PDF, que busca /api/daily-close na hora).
    dailyClose: estoqueBaixoDoDia(),
    unifiedMetrics,
    googleCalendar,
    packs: NICHE_PACKS,
    activePacks: getSetting('active_packs', []),
    whatsapp: whatsappStatus,
    voiceConfig: mascararVoz(getVoiceConfig()),
    voiceStatus,
    pixConfig: pixCfg,
    aiConfig: { ...aiCfg, hasKey: Boolean(aiCfg.apiKey), apiKey: aiCfg.apiKey ? '••••••••' + aiCfg.apiKey.slice(-4) : '' },
    consultAi: getConsultAiStatus(),
    systemConfig: readSystemConfig(),
    workspace: getSetting('workspace_profile', {}),
    mcp: { endpoint: comUnidade(`http://127.0.0.1:${PORT}/mcp`), token: getSetting('mcp_token', ''), toolsCount: MCP_TOOLS.length },
  }, req.permissoes));
});

// Segredos que nunca voltam para o navegador: só o fim, para a pessoa reconhecer qual é.
const mascarar = (v) => (v ? '••••••••' + String(v).slice(-4) : '');
function mascararCabecalhos(json) {
  let h = {};
  try {
    h = JSON.parse(json || '{}') || {};
  } catch {}
  return Object.fromEntries(Object.keys(h).map((k) => [k, h[k] ? '••••••••' : '']));
}
const mascararVoz = (v) => ({ ...v, elevenLabsKey: mascarar(v?.elevenLabsKey) });

// --- Voice & Audio (Built-in Neural PT-BR + ElevenLabs / OpenAI / Optional VoiceStudio) ---
app.get('/api/voice/status', async (_req, res) => res.json(await getVoiceStudioStatus()));
app.post('/api/settings/voice', (req, res) => {
  const cur = getVoiceConfig();
  const incoming = req.body || {};
  const next = {
    engine: String(incoming.engine || cur.engine || 'builtin'),
    defaultVoice: String(incoming.defaultVoice || cur.defaultVoice || 'pt-BR-FranciscaNeural').trim(),
    elevenLabsKey:
      typeof incoming.elevenLabsKey === 'string' && !incoming.elevenLabsKey.startsWith('••••')
        ? incoming.elevenLabsKey.trim()
        : cur.elevenLabsKey || '',
    elevenLabsVoiceId: String(incoming.elevenLabsVoiceId ?? cur.elevenLabsVoiceId ?? '').trim(),
    voiceStudioUrl: String(incoming.voiceStudioUrl || cur.voiceStudioUrl || 'http://127.0.0.1:3900').trim(),
    autoVoiceReply: Boolean(incoming.autoVoiceReply),
  };
  setSetting('voice_config', next);
  res.json({ ok: true, voiceConfig: mascararVoz(next) });
});

// --- Pix Config & Charge ---
app.post('/api/settings/pix', (req, res) => {
  const next = {
    key: String(req.body?.key || '').trim(),
    merchantName: String(req.body?.merchantName || 'ZAPFLOW').trim(),
    city: String(req.body?.city || 'SAO PAULO').trim(),
  };
  setSetting('pix_config', next);
  res.json({ ok: true, pixConfig: next });
});

// --- WhatsApp Baileys ---
app.get('/api/whatsapp/status', (_req, res) => res.json(getWhatsAppStatus()));
app.post('/api/whatsapp/connect', async (_req, res) => res.json(await connectWhatsApp()));
app.post('/api/whatsapp/disconnect', async (req, res) => res.json(await disconnectWhatsApp(Boolean(req.body?.wipe))));

registerWhatsAppWebhookRoutes(app, {
  // A mensagem entra pelo número dono do webhook, e a resposta sai por ele.
  onIncomingMessage: ({ phone, name, text, waId, numero }) =>
    handleInboundMessage({
      phone,
      name,
      text,
      waId,
      numeroId: numero?.id || null,
      respostaAutomatica: numero ? Boolean(numero.resposta_automatica) : true,
      send: (reply) => sendWhatsAppText(phone, reply, { numeroId: numero?.id || null, typing:false }),
    }),
});
registerNumerosRoutes(app);
registerAtendimentoRoutes(app);
registerHumanApprovalRoutes(app, {
  continueApproval: (approval) => continueAfterHumanApproval(approval.id, (text, numeroId, sourceContactId) => {
    const contact = db.prepare('SELECT phone, wa_numero_id FROM contacts WHERE id = ?').get(sourceContactId || approval.contactId);
    if (!contact) return { sent: false, reason: 'Contato não encontrado.' };
    return sendWhatsAppText(contact.phone, text, { typing: false, numeroId:numeroId || contact.wa_numero_id });
  }),
});
registerSetoresRoutes(app);
registerNotasInternasRoutes(app);
registerInboxOrganizationRoutes(app);
registerRastroRoutes(app);
registerContratosRoutes(app);
registerCommercialWorkflowRoutes(app, { autorDaRequisicao });
registerProcessosRoutes(app);
registerAjustesRoutes(app);
registerAvisosRoutes(app);
registerTransferenciaRoutes(app);
registerCalendarioRoutes(app);
registerCamposRoutes(app);
registerFunisRoutes(app);
registerCombinadosRoutes(app);
registerNegociacoesRoutes(app);
registerClienteNoLoopRoutes(app);
registerClientePaginaRoutes(app);
registerRecursosRoutes(app);
iniciarRodadaDeRecursos();
registerCarteiraRoutes(app);
registerInstagramRoutes(app);
registerDesligamentoRoutes(app);
registerRateiosRoutes(app);
registerCatalogoEmpresaRoutes(app);
iniciarRodadaDaCarteira();
registerHorasRoutes(app);
registerComissoesRoutes(app);
registerOperacaoEquipeRoutes(app);
registerMesaRoutes(app);
registerPacotesRoutes(app);
registerDependenciasRoutes(app);
registerCentralGestaoRoutes(app);
iniciarRodadaDoClienteNoLoop();
iniciarRodadaDeAvisos();
registerMapaRoutes(app);
registerOperacaoRoutes(app);
registerChatInternoRoutes(app);
registerFinanceiroRedeRoutes(app);
registerRelatoriosRedeRoutes(app);

// --- Resposta automática por regras ---
app.get('/api/settings/auto-reply', (_req, res) => res.json(getAutoReplyConfig()));
app.post('/api/settings/auto-reply', (req, res) => res.json({ ok: true, config: saveAutoReplyConfig(req.body || {}) }));
app.post('/api/settings/auto-reply/test', (req, res) => {
  const text = String(req.body?.text || '');
  res.json({ reply: pickRuleReply({ text, name: String(req.body?.name || 'Cliente'), isNew: Boolean(req.body?.isNew), lastAutoAt: null }) });
});

// --- Settings / BYOK / Packs ---
app.post('/api/settings/ai', (req, res) => {
  const cur = getSetting('ai_config', {});
  const incoming = req.body || {};
  const next = {
    ...cur,
    provider: incoming.provider ?? cur.provider ?? 'openai',
    model: incoming.model ?? cur.model ?? 'gpt-5-mini',
    baseUrl: incoming.baseUrl ?? cur.baseUrl ?? '',
    autoReply: incoming.autoReply ?? cur.autoReply ?? true,
    autoDossier: incoming.autoDossier ?? cur.autoDossier ?? true,
  };
  const chaveNova = typeof incoming.apiKey === 'string' && incoming.apiKey.trim() && !incoming.apiKey.startsWith('••••');
  if (chaveNova) next.apiKey = incoming.apiKey.trim();
  // A chave foi dada para um endereço. Trocou o endereço sem dar a chave de novo: não leva a
  // chave salva junto (senão quem só mexe nas configurações mandava a chave para outro servidor).
  if (!chaveNova && cur.apiKey && String(next.baseUrl || '').trim() !== String(cur.baseUrl || '').trim()) {
    return res.status(400).json({ ok: false, error: 'Você trocou o endereço da IA: informe a chave de novo.', code: 'CHAVE_DE_NOVO' });
  }
  setSetting('ai_config', next);
  res.json({ ok: true, hasKey: Boolean(next.apiKey) });
});

app.post('/api/settings/ai/test', async (_req, res) => {
  const r = await callBYOK({
    system: 'Responda apenas: OK ZapFlow conectado!',
    messages: [{ role: 'user', content: 'Teste de conexão' }],
    maxTokens: 30,
    telemetry: { module: 'settings', feature: 'connection_test' },
  });
  res.json(r);
});

app.post('/api/settings/packs', (req, res) => {
  const activePacks = Array.isArray(req.body?.activePacks) ? req.body.activePacks : [];
  setSetting('active_packs', activePacks);
  res.json({ ok: true, activePacks });
});

app.post('/api/settings/stages', (req, res) => {
  try {
    const kind = req.body?.kind === 'operational' ? 'operational' : 'commercial';
    const clean = updateBoardStages({ kind, stages: req.body?.stages });
    res.json({ ok: true, kind, stages: clean });
  } catch (err) {
    res.status(err.statusCode || 400).json({ ok: false, error: err.message });
  }
});

// --- Universal Custom HTTP / Webhook Tools for Agents ---
app.post('/api/custom-tools', (req, res) => {
  const {
    name,
    description = '',
    method = 'GET',
    url,
    headers = {},
    body_template = '',
    sample_input = '',
    sampleInput = '',
  } = req.body || {};
  if (!name || !url) return res.status(400).json({ error: 'Nome e URL da API são obrigatórios.' });
  const id = uid('tool');
  const now = new Date().toISOString();
  const sample = String(sample_input || sampleInput || '').trim();
  db.prepare(
    'INSERT INTO custom_tools (id, name, description, method, url, headers_json, body_template, sample_input, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)'
  ).run(
    id,
    name.trim(),
    description.trim(),
    String(method).toUpperCase(),
    url.trim(),
    JSON.stringify(headers || {}),
    body_template,
    sample,
    now
  );
  marcarCriador('custom_tools', id, req);
  res.json({
    id,
    name,
    description,
    method,
    url,
    headers,
    body_template,
    sample_input: sample,
    active: 1,
    created_at: now,
  });
});

app.delete('/api/custom-tools/:id', (req, res) => {
  db.prepare('DELETE FROM custom_tools WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/custom-tools/connect-catalog', (_req, res) => {
  try {
    const catalog = enrichApiCatalog(PUBLIC_API_CATALOG);
    const existingNames = new Set(
      db.prepare('SELECT name FROM custom_tools').all().map((r) => String(r.name || '').trim().toLowerCase())
    );
    const insert = db.prepare(
      'INSERT INTO custom_tools (id, name, description, method, url, headers_json, body_template, sample_input, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)'
    );
    let added = 0;
    const now = new Date().toISOString();
    for (const item of catalog) {
      const url = String(item.url || '').trim();
      const name = String(item.name || '').trim();
      if (!url || !name) continue;
      const key = name.toLowerCase();
      if (existingNames.has(key)) continue;
      insert.run(
        uid('tool'),
        name,
        item.description || '',
        String(item.method || 'GET').toUpperCase(),
        url,
        JSON.stringify(item.headers || {}),
        item.bodyTemplate || '',
        item.sampleInput || '',
        now
      );
      existingNames.add(key);
      added += 1;
    }
    const connected = db.prepare('SELECT COUNT(*) AS c FROM custom_tools').get().c;
    const catalogConnected = catalog.filter((item) =>
      existingNames.has(String(item.name || '').trim().toLowerCase())
    ).length;
    res.json({ ok: true, added, connected, catalog: catalog.length, catalogConnected });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// --- Console de consulta (ChatGPT-style → APIs do CRM) ---
app.get('/api/consult/suggestions', (_req, res) => {
  res.json({ suggestions: CONSULT_SUGGESTIONS });
});

app.get('/api/consult/mindmap', (req, res) => {
  if (req.query.refresh === '1') {
    import('./intel/graph.mjs')
      .then(({ rebuildKnowledgeGraph, getLiveMindMap }) => {
        rebuildKnowledgeGraph();
        res.json(getLiveMindMap({ q: String(req.query.q || ''), limit: Number(req.query.limit) || 140 }));
      })
      .catch((err) => res.status(500).json({ ok: false, error: err.message }));
    return;
  }
  res.json(getMindMap({ q: String(req.query.q || ''), limit: Number(req.query.limit) || 140 }));
});

app.get('/api/consult/ai/status', (_req, res) => {
  res.json({ ok: true, ...getConsultAiStatus() });
});

app.post('/api/consult/ai/select', (req, res) => {
  const out = setConsultAiPreference(req.body || {});
  if (!out.ok) return res.status(400).json(out);
  res.json(out);
});

app.post('/api/consult/ai/test', async (req, res) => {
  try {
    const out = await testConsultAiConnection({
      provider: req.body?.provider || null,
      model: req.body?.model || null,
    });
    res.json(out);
  } catch (err) {
    res.status(500).json({ ok: false, error: err?.message || 'Falha ao testar conexão de IA.' });
  }
});

app.get('/api/system/apis/health', (_req, res) => {
  const audit = getPublicApiAuditSummary();
  const catalog = enrichApiCatalog(PUBLIC_API_CATALOG);
  const verified = catalog.filter((c) => c.healthStatus === 'verified').length;
  const degraded = catalog.filter((c) => c.healthStatus !== 'verified' && c.healthStatus !== 'unverified');
  res.json({
    ok: true,
    total: catalog.length,
    verified,
    attentionCount: degraded.length,
    checkedAt: audit.checkedAt,
    summary: audit.summary,
    attentionItems: degraded.map((c) => ({
      id: c.id,
      name: c.name,
      category: c.category,
      healthStatus: c.healthStatus,
      validationNote: c.validationNote || c.description,
    })),
  });
});

app.get('/api/consult/method', async (_req, res) => {
  try {
    const { CONSULT_METHOD } = await import('./consult-method.mjs');
    res.json(CONSULT_METHOD);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Cada consulta é de quem fez. As antigas sem dono ficam com o dono da rede (e a integração por token).
function quemConsulta(req) {
  // No "ver como", a Consulta da pessoa vista não aparece (é particular): quem olha vê uma lista vazia.
  if (req.verComoPor) return { id: `ver-como:${req.verComoPor.id}`, legado: false };
  if (req.authType === 'session' && req.authUser) return { id: req.authUser.id, legado: ehDono(req.authUser) };
  return { id: 'integracao', legado: true };
}

app.get('/api/consult/chats', async (req, res) => {
  try {
    const { listConsultChats, getConsultChatsCounts } = await import('./consult-history.mjs');
    const rawArch = String(req.query.archived || '0');
    const archived = rawArch === 'all' ? 'all' : rawArch === '1' || rawArch === 'true';
    const limit = Number(req.query.limit) || 20;
    res.json({ ok: true, items: listConsultChats(limit, { archived }, quemConsulta(req)), counts: getConsultChatsCounts(quemConsulta(req)) });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/consult/chats/:id', async (req, res) => {
  try {
    const { getConsultChat } = await import('./consult-history.mjs');
    const chat = getConsultChat(req.params.id, quemConsulta(req));
    if (!chat) return res.status(404).json({ ok: false, error: 'Não achei.' });
    res.json({ ok: true, chat });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/consult/chats', async (req, res) => {
  try {
    const { upsertConsultChat } = await import('./consult-history.mjs');
    const out = upsertConsultChat(req.body || {}, quemConsulta(req));
    res.json(out);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/consult/chats/:id/save', async (req, res) => {
  try {
    const { pinConsultChat } = await import('./consult-history.mjs');
    const out = pinConsultChat(req.params.id, quemConsulta(req));
    if (!out.ok) return res.status(404).json(out);
    res.json(out);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/consult/chats/:id/archive', async (req, res) => {
  try {
    const { archiveConsultChat } = await import('./consult-history.mjs');
    const out = archiveConsultChat(req.params.id, true, quemConsulta(req));
    if (!out.ok) return res.status(404).json(out);
    res.json(out);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/consult/chats/:id/unarchive', async (req, res) => {
  try {
    const { archiveConsultChat } = await import('./consult-history.mjs');
    const out = archiveConsultChat(req.params.id, false, quemConsulta(req));
    if (!out.ok) return res.status(404).json(out);
    res.json(out);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.delete('/api/consult/chats/:id', async (req, res) => {
  try {
    const { deleteConsultChat } = await import('./consult-history.mjs');
    res.json(deleteConsultChat(req.params.id, quemConsulta(req)));
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/consult/knowledge', async (_req, res) => {
  try {
    const { listKnowledge } = await import('./consult-method.mjs');
    res.json({ ok: true, items: listKnowledge() });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/consult/knowledge', async (req, res) => {
  try {
    const { saveKnowledge } = await import('./consult-method.mjs');
    const out = saveKnowledge(req.body || {});
    if (!out.ok) return res.status(400).json(out);
    res.json(out);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.delete('/api/consult/knowledge/:id', async (req, res) => {
  try {
    const { deleteKnowledge } = await import('./consult-method.mjs');
    res.json(deleteKnowledge(req.params.id));
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/consult/learnings', async (req, res) => {
  try {
    const { listLearnings } = await import('./intel/memory.mjs');
    res.json({
      ok: true,
      items: listLearnings({
        limit: Number(req.query.limit) || 40,
        q: String(req.query.q || ''),
        contactId: req.query.contactId || null,
      }),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/consult/learnings', async (req, res) => {
  try {
    const { saveLearning } = await import('./intel/memory.mjs');
    const { rebuildKnowledgeGraph } = await import('./intel/graph.mjs');
    const { reindexConsultFts } = await import('./intel/search.mjs');
    const out = saveLearning(req.body || {});
    if (!out.ok) return res.status(400).json(out);
    try {
      rebuildKnowledgeGraph();
      reindexConsultFts();
    } catch {
      /* ok */
    }
    res.json(out);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.patch('/api/consult/learnings/:id', async (req, res) => {
  try {
    const { updateLearning } = await import('./intel/memory.mjs');
    const { rebuildKnowledgeGraph } = await import('./intel/graph.mjs');
    const out = updateLearning(req.params.id, req.body || {});
    if (!out.ok) return res.status(404).json(out);
    try {
      rebuildKnowledgeGraph();
    } catch {
      /* ok */
    }
    res.json(out);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.delete('/api/consult/learnings/:id', async (req, res) => {
  try {
    const { deleteLearning } = await import('./intel/memory.mjs');
    const { rebuildKnowledgeGraph } = await import('./intel/graph.mjs');
    const out = deleteLearning(req.params.id);
    try {
      rebuildKnowledgeGraph();
    } catch {
      /* ok */
    }
    res.json(out);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/consult/intel/reindex', async (_req, res) => {
  try {
    const { reindexAllSearch } = await import('./intel/search.mjs');
    const { rebuildKnowledgeGraph } = await import('./intel/graph.mjs');
    const search = reindexAllSearch();
    const graph = rebuildKnowledgeGraph();
    res.json({ ok: true, search, graph });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/consult/intel/auto-learn/status', async (_req, res) => {
  try {
    const { getAutoLearnStatus } = await import('./intel/learning-auto.mjs');
    res.json(getAutoLearnStatus());
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.patch('/api/consult/intel/auto-learn/config', async (req, res) => {
  try {
    const { setAutoLearnConfig, getAutoLearnStatus } = await import('./intel/learning-auto.mjs');
    setAutoLearnConfig(req.body || {});
    res.json(getAutoLearnStatus());
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/consult/intel/auto-learn', async (req, res) => {
  try {
    const { runAutoLearningPass } = await import('./intel/learning-auto.mjs');
    const out = runAutoLearningPass({ force: Boolean(req.body?.force) });
    if (out.disabled) return res.status(409).json(out);
    res.json(out);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/consult/tools', async (req, res) => {
  try {
    const { listToolDefs } = await import('./intel/tool-registry.mjs');
    res.json({
      ok: true,
      tools: listToolDefs({ module: req.query.module || null, q: req.query.q || '' }),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/consult', async (req, res) => {
  const question = String(req.body?.question || req.body?.q || '').trim();
  if (!question) return res.status(400).json({ ok: false, error: 'Digite uma pergunta.' });
  if (!consultaLiberada(req)) {
    return res.json({ ok: true, bloqueada: true, answer: 'A Consulta lê os clientes da unidade inteira, e o seu cargo vê só parte deles. Para usar, o gestor libera "Clientes: a unidade toda" no seu cargo.', sources: [] });
  }
  try {
    const out = await consultQuery(question, req.body?.context || null);
    res.json(veValores(req) ? out : semReais(out));
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'Falha na consulta.' });
  }
});

app.post('/api/consult/action', (req, res) => {
  try {
    if (req.body?.confirmed !== true) return res.status(409).json({ok:false,error:'Confirme a ação na Consulta.'});
    const motivo = !consultaLiberada(req) ? 'Seu cargo não usa a Consulta.' : motivoContraAcaoDaConsulta(req, String(req.body?.action || req.body?.id || ''), req.body?.payload || {});
    if (motivo) return res.status(403).json({ ok: false, error: motivo, code: 'SEM_PERMISSAO' });
    const out = applyConsultAction(req.body || {});
    if (!out.ok) return res.status(400).json(out);
    res.json(out);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'Falha na ação.' });
  }
});

app.post('/api/custom-tools/:id/test', async (req, res) => {
  const tool =
    db.prepare('SELECT * FROM custom_tools WHERE id = ?').get(req.params.id) ||
    PUBLIC_API_CATALOG.find((c) => c.id === req.params.id);
  if (!tool) return res.status(404).json({ ok: false, error: 'Ferramenta não encontrada.' });

  const raw = req.body?.input;
  const hasTyped = raw !== undefined && raw !== null && String(raw).trim() !== '';
  const param = String(
    hasTyped ? raw : tool.sample_input ?? tool.sampleInput ?? ''
  ).trim();

  if (String(tool.url).includes('{{input}}') && !param) {
    return res.json({
      ok: false,
      error: 'Informe o parâmetro {{input}} para testar esta API (ex: CNPJ, CEP, domínio).',
    });
  }

  const finalUrl = tool.url.replaceAll('{{input}}', encodeURIComponent(param));
  const headers = tool.headers_json
    ? JSON.parse(tool.headers_json || '{}')
    : { ...(tool.headers || {}) };
  if (!headers['User-Agent']) headers['User-Agent'] = 'ZapFlowOS/1.0 (+https://zapflow.local)';
  const bodyTemplate = tool.body_template || tool.bodyTemplate || '';
  const started = Date.now();
  try {
    const opts = { method: tool.method, headers, signal: AbortSignal.timeout(20000) };
    if (tool.method !== 'GET' && bodyTemplate) {
      opts.body = bodyTemplate.replaceAll('{{input}}', param);
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
    }
    const r = await fetch(finalUrl, opts); // URL configurada pelo admin: pode ser um serviço local (n8n etc.)
    const ms = Date.now() - started;
    const contentType = r.headers.get('content-type') || '';
    if (tool.expectBinary) {
      const buf = Buffer.from(await r.arrayBuffer());
      const valid = r.ok ? validateCatalogPayload(tool, contentType, '', null, buf.byteLength) : { ok: false, error: `HTTP ${r.status}` };
      return res.json({
        ok: Boolean(r.ok && valid.ok),
        status: r.status,
        ms,
        url: finalUrl,
        preview: valid.ok ? `Imagem válida (${contentType.split(';')[0]}, ${buf.byteLength} bytes)` : valid.error,
        error: valid.ok ? undefined : valid.error,
      });
    }
    const txt = await r.text();
    let parsedJson = null;
    try {
      parsedJson = JSON.parse(txt);
    } catch {
      /* texto puro */
    }
    const hint =
      r.status === 429
        ? ' · limite de taxa do provedor (tente de novo em 1 min)'
        : r.status >= 500
          ? ' · falha no servidor externo'
          : '';
    const valid = r.ok
      ? validateCatalogPayload(tool, contentType, txt, parsedJson, txt.length)
      : { ok: false, error: `HTTP ${r.status}${hint}` };
    res.json({
      ok: Boolean(r.ok && valid.ok),
      status: r.status,
      ms,
      url: finalUrl,
      preview: (txt.slice(0, 700) || `(sem corpo)${hint}`),
      error: valid.ok ? undefined : valid.error,
    });
  } catch (err) {
    const msg = String(err.message || err);
    const friendly = /aborted|timeout/i.test(msg)
      ? 'Timeout: o provedor externo não respondeu a tempo (comum no CNJ DataJud).'
      : msg;
    res.json({ ok: false, url: finalUrl, error: friendly });
  }
});

// --- Contacts & Messages ---
app.get('/api/consult/contacts', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80);
  const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const items = db.prepare("SELECT id, name, phone, stage FROM contacts WHERE name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\' ORDER BY COALESCE(last_message_at, created_at) DESC LIMIT 8").all(pattern, pattern);
  res.json({ ok: true, items });
});
app.post('/api/contacts', (req, res) => {
  const { name, phone, niche = 'geral', stage = 'novo', deal_value = 0 } = req.body || {};
  if (!name || !phone || !String(name).trim()) return res.status(400).json({ error: 'Nome e telefone são obrigatórios.' });
  const cleanPhone = telefoneParaGuardar(phone);
  // Mesmo telefone com ou sem 55, com ou sem o 9: é a mesma pessoa. (Esta rota é a das integrações:
  // telefone curto continua aceito aqui; o cadastro da tela, /api/customers, recusa.)
  const jaExiste = contatoPorTelefone(db, cleanPhone, 'id, name');
  if (jaExiste) return res.status(409).json({ error: `Já existe um contato com esse telefone: ${jaExiste.name}.`, contactId: jaExiste.id });
  const id = uid('cnt');
  const now = new Date().toISOString();
  try {
    db.prepare(
      'INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(id, name.trim(), cleanPhone, stage, niche, Number(deal_value) || 0, '{}', now, now);
    // Quem não atende a fila e cadastra um contato fica dono dele (senão o contato some da tela dela).
    if (req.authType === 'session' && req.authUser && !atendeFila(req)) {
      db.prepare('UPDATE contacts SET vendedor_id = ?, vendedor_nome = ? WHERE id = ?').run(req.authUser.id, req.authUser.name, id);
    }
    const created = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
    res.json({ ...created, dossier: {} });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/contacts/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
  if (!cur) return res.status(404).json({ ok: false, error: 'Contato não encontrado' });
  const { stage, deal_value, niche, dossier, recommended_product_id, note = '' } = req.body || {};

  if (stage !== undefined && stage !== cur.stage) {
    try {
      moveKanbanCard({
        board: 'commercial',
        entityId: cur.id,
        toStage: String(stage),
        actor: 'owner',
        note: String(note || ''),
      });
    } catch (err) {
      return res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  }

  db.prepare(
    'UPDATE contacts SET deal_value = ?, niche = ?, dossier_json = ?, recommended_product_id = ?, updated_at = ? WHERE id = ?'
  ).run(
    deal_value !== undefined ? Number(deal_value) : cur.deal_value,
    niche ?? cur.niche,
    dossier ? JSON.stringify(dossier) : cur.dossier_json,
    recommended_product_id !== undefined ? recommended_product_id : cur.recommended_product_id,
    new Date().toISOString(),
    req.params.id
  );
  const updated = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
  res.json({ ok: true, ...updated, dossier: JSON.parse(updated.dossier_json || '{}') });
});

// Exclusão definitiva só é permitida para leads sem compromisso comercial ou financeiro.
// Registros efêmeros são removidos na mesma transação; histórico de negócio fica protegido.
app.delete('/api/contacts/:id', (req, res) => {
  const contactId = String(req.params.id || '');
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);
  if (!contact) return res.status(404).json({ ok: false, error: 'Contato não encontrado.' });

  const businessRefs = [
    ['orders', 'contact_id', 'pedido(s)'],
    ['proposals', 'contact_id', 'proposta(s)'],
    ['meetings', 'contact_id', 'reunião(ões)'],
    ['fin_entries', 'contact_id', 'lançamento(s) financeiro(s)'],
    ['fin_contracts', 'contact_id', 'contrato(s)'],
    ['processos', 'cliente_id', 'processo(s)'],
    ['negociacoes', 'cliente_id', 'negociação(ões)'],
    ['human_approvals', 'contact_id', 'aprovação(ões)'],
    ['pos_venda', 'cliente_id', 'registro(s) de pós-venda'],
    ['combinados', 'cliente_id', 'compromisso(s)'],
    ['avaliacoes', 'cliente_id', 'avaliação(ões)'],
    ['comissoes', 'cliente_id', 'comissão(ões)'],
    ['pacotes', 'cliente_id', 'pacote(s)'],
  ];
  const blockers = businessRefs.flatMap(([table, column, label]) => {
    try {
      const count = db.prepare(`SELECT COUNT(*) AS total FROM ${table} WHERE ${column} = ?`).get(contactId)?.total || 0;
      return count ? [`${count} ${label}`] : [];
    } catch {
      return [];
    }
  });
  if (blockers.length) {
    return res.status(409).json({
      ok: false,
      error: `Não é possível excluir este lead porque existem ${blockers.join(', ')}. Resolva esses registros antes da exclusão.`,
      blockers,
    });
  }

  const cleanup = [
    ['messages', 'contact_id'],
    ['tracking_clicks', 'contact_id'],
    ['tracking_events', 'contact_id'],
    ['contact_touchpoints', 'contact_id'],
    ['reconciliation_queue', 'contact_id'],
    ['conversion_queue', 'contact_id'],
    ['ai_usage_events', 'contact_id'],
    ['consult_learnings', 'contact_id'],
    ['avisos', 'cliente_id'],
    ['regras_execucoes', 'cliente_id'],
  ];
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [table, column] of cleanup) {
        try { db.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(contactId); } catch {}
      }
      try { db.prepare("DELETE FROM kanban_history WHERE board = 'commercial' AND entity_id = ?").run(contactId); } catch {}
      db.prepare('DELETE FROM contacts WHERE id = ?').run(contactId);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
    registrarAuditoria({
      tipo: 'exclusao', userId: req.authUser?.id, userNome: req.authUser?.name, unidadeId: req.unidadeId,
      modulo: 'clientes', acao: 'apagar', metodo: req.method, caminho: req.path, status: 200,
      entidade: 'contato', entidadeId: contactId, antes: { id: contact.id, name: contact.name, phone: contact.phone },
      ip: req.ip, agente: req.get?.('user-agent'),
    });
    return res.json({ ok: true, deletedContactId: contactId });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err?.message || 'Não foi possível excluir o lead.' });
  }
});

app.get('/api/contacts/:id/messages', (req, res) => {
  const rows = db.prepare('SELECT * FROM messages WHERE contact_id = ? ORDER BY created_at ASC').all(req.params.id).map((m) => {
    const meta_json=semVinculoWhatsApp(m.meta_json);
    return {...m,meta_json,meta:JSON.parse(meta_json)};
  });
  // ?notas=1: a tela da equipe pede as notas internas junto, na ordem do tempo.
  // Sem o parâmetro (integrações, MCP), a resposta continua só com as mensagens.
  if (req.query.notas === '1') {
    const tudo = [...rows, ...notasComoMensagens(req.params.id), ...approvalsAsMessages(req.params.id, req.authUser?.id)].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    return res.json(tudo);
  }
  res.json(rows);
});

app.post('/api/contacts/:id/send-audio', async (req, res) => {
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
  if (!contact) return res.status(404).json({ error: 'Contato não encontrado' });
  const text = String(req.body?.text || '').trim();
  const voiceId = req.body?.voiceId || undefined;
  if (!text) return res.status(400).json({ error: 'Digite o texto para transformar em áudio.' });

  const synth = await synthesizeSpeech({ text, voiceId });
  if (!synth.ok) return res.status(400).json(synth);

  const wa = await sendWhatsAppAudio(contact.phone, synth.filePath);
  const now = new Date().toISOString();
  const mid = uid('msg');
  db.prepare(
    'INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    mid,
    contact.id,
    'ai',
    `Áudio (${synth.provider} · ${synth.voice})`,
    text,
    JSON.stringify({ audioUrl: synth.audioUrl, transcription: text, voiceProvider: synth.provider, ...wa }),
    now
  );
  db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
  res.json({ ok: true, messageId: mid, audioUrl: synth.audioUrl, provider: synth.provider, ...wa });
});

app.post('/api/contacts/:id/pix', async (req, res) => {
  if(db.prepare(`SELECT 1 FROM orders o WHERE o.contact_id=? AND o.customer_origin='WhatsApp'
    AND substr(o.client_request_id,1,6)='clara_' AND o.op_stage IN ('recebido','preparo','aprovacao','fila_producao')
    AND o.deposit_required_cents>COALESCE((SELECT f.paid_cents FROM fin_entries f WHERE f.order_id=o.id AND f.origin_type='order' AND f.origin_ref_id=o.id),0)`).get(req.params.id))return res.status(409).json({ok:false,error:'Abra a arte do pedido da Clara para solicitar o sinal correto.'});
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
  if (!contact) return res.status(404).json({ error: 'Contato não encontrado' });
  const pixCfg = getSetting('pix_config', { key: '', merchantName: 'ZAPFLOW', city: 'SAO PAULO' });
  const key = String(req.body?.key || pixCfg.key || '').trim();
  const amount = Number(req.body?.amount ?? contact.deal_value ?? 0);
  const description = String(req.body?.description || `Cobrança ${contact.name}`).trim();

  const pix = await generatePixCharge({
    key,
    merchantName: pixCfg.merchantName,
    city: pixCfg.city,
    amount,
    description,
  });
  if (!pix.ok) return res.status(400).json(pix);

  const msgBody = `Cobrança Pix gerada — R$ ${pix.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}\n${pix.description}\n\nCopia e Cola:\n${pix.brCode}`;
  const wa = await sendWhatsAppText(contact.phone, msgBody);
  const now = new Date().toISOString();
  const mid = uid('msg');
  db.prepare(
    'INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(mid, contact.id, 'human', 'Cobrança Pix', msgBody, JSON.stringify({ pix, ...wa }), now);
  db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
  // Cobrança mandada pelo atendente: ele está na conversa, a IA não responde por cima.
  const aiPausedUntil = pauseAutomation(contact.id);
  res.json({ ok: true, messageId: mid, pix, aiPausedUntil, ...wa });
});

function claraHomologationFor(req) {
  return req.authType === 'session' && ehDono(req.authUser) && req.contextoUnidade?.origem === 'explicita' && claraHomologationAllowed();
}

const ENVIOS_RECENTES = new Map();
const JANELA_ENVIO_REPETIDO_MS = 5000;
app.post('/api/contacts/:id/send', async (req, res) => {
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
  if (!contact) return res.status(404).json({ error: 'Contato não encontrado' });
  const text = String(req.body?.text || '').trim();
  const mode = req.body?.mode || 'human'; // 'human' | 'simulate_client'
  if (!text) return res.status(400).json({ error: 'Mensagem vazia' });

  const now = new Date().toISOString();
  if (mode === 'simulate_client') {
    const homologation = claraHomologationFor(req);
    if (homologation) {
      const result = await handleClaraHomologationTurn(contact.id,text);
      return res.json({ok:true,simulated:true,aiReply:result.aiReply || (result.rule?.text ? {replyText:result.rule.text} : null),
        paused:Boolean(result.paused),scopeReview:Boolean(result.scopeReview),cancellationReview:Boolean(result.cancellationReview),scheduled:Boolean(result.aiScheduled)});
    }
    const cid = uid('msg');
    db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, NULL, ?, ?, ?)').run(
      cid, contact.id, 'client', text, JSON.stringify({ simulated: true }), now
    );
    db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
    const scopeReview = await reviewInbound(contact.id, text, cid);
    if (scopeReview?.scopeReview) {
      return res.json({ ok: true, simulated: true, paused: true, scopeReview: true, aiReply: null });
    }
    if (scopeReview?.alreadyPaused) {
      return res.json({ ok: true, simulated: true, paused: true, aiReply: null });
    }
    if (pauseClaraCancellationForReview(contact.id, cid, text)) {
      return res.json({ ok: true, simulated: true, paused: true, cancellationReview: true, aiReply: null });
    }
    if (contact.ai_paused_until && Date.parse(contact.ai_paused_until) > Date.now()) {
      return res.json({ ok: true, simulated: true, paused: true, aiReply: null });
    }
    const aiReply = await processIncomingMessage(contact.id, text);
    if (aiReply?.replyText && !aiReply?.handoffToHuman) scheduleChecklistFollowup(contact.id, async () => ({ sent: false }), { simulated: true });
    const updatedContact = aiReply?.handoffToHuman
      ? db.prepare('SELECT ai_paused_until FROM contacts WHERE id = ?').get(contact.id)
      : null;
    return res.json({ ok: true, simulated: true, aiReply, paused: Boolean(aiReply?.handoffToHuman), aiPausedUntil: updatedContact?.ai_paused_until || null });
  }

  // Quem escreveu fica na mensagem. Número com "assinar" manda o nome do atendente em cima.
  const autor = autorDaMensagem(req);
  // Clique duplo / Enter repetido: a mesma mensagem, do mesmo atendente, para o mesmo cliente,
  // em poucos segundos, sai uma vez só (o cliente não recebe repetido no WhatsApp).
  const chaveRepetida = `${contact.id}|${autor.autorId || 'dono'}|${text}`;
  const ultimaIgual = ENVIOS_RECENTES.get(chaveRepetida);
  if (ultimaIgual && Date.now() - ultimaIgual < JANELA_ENVIO_REPETIDO_MS) {
    return res.json({ ok: true, repetida: true, sentViaWhatsApp: false });
  }
  ENVIOS_RECENTES.set(chaveRepetida, Date.now());
  if (ENVIOS_RECENTES.size > 500) {
    for (const [k, t] of ENVIOS_RECENTES) if (Date.now() - t > JANELA_ENVIO_REPETIDO_MS) ENVIOS_RECENTES.delete(k);
  }
  const numero = numeroDoTelefone(contact.phone);
  const saida = numero?.assinar && autor.autorId ? `*${autor.autorNome}:*\n${text}` : text;
  const wa = await sendWhatsAppText(contact.phone, saida, { typing: false }); // escrita pelo atendente: sai na hora
  const mid = uid('msg');
  db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    mid, contact.id, 'human', autor.autorNome || 'Você', text, JSON.stringify({ ...wa, ...autor }), now
  );
  db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
  // Resposta humana: a IA e as regras param neste contato por um tempo (configurável).
  const aiPausedUntil = pauseAutomation(contact.id);
  res.json({ ok: true, messageId: mid, aiPausedUntil, ...wa });
});

// Pausar ou devolver a conversa para a automação (botão na conversa).
app.post('/api/contacts/:id/automation', async (req, res) => {
  const contact = db.prepare('SELECT id, phone, wa_numero_id, ai_paused_until FROM contacts WHERE id = ?').get(req.params.id);
  if (!contact) return res.status(404).json({ ok: false, error: 'Contato não encontrado' });
  if (req.body?.paused) {
    const until = pauseAutomation(contact.id, req.body?.hours ?? (getAutoReplyConfig().humanPauseHours || 12));
    return res.json({ ok: true, aiPausedUntil: until });
  }
  if (claraHomologationUnitSelected() && !claraHomologationFor(req)) return res.status(403).json({ok:false,error:'Retomada de homologação não autorizada.'});
  const resumed = resumeAutomation(contact.id);
  if (resumed.scopeReviewBlocked) {
    return res.json({ ok: true, aiPausedUntil: db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(contact.id).ai_paused_until, resumedTurn: false, scopeReviewBlocked: true, scopeReviewReason: resumed.reason });
  }
  let continuation = null;
  if (resumed.pendingText) {
    continuation = await resumePendingAutomation(contact.id, resumed, async (text, numeroId) => {
      const result = await sendWhatsAppText(contact.phone, text, { typing: false, numeroId:numeroId || contact.wa_numero_id });
      return { ...result, sent: Boolean(result.sent ?? result.sentViaWhatsApp) };
    });
  }
  const pausedUntil = db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(contact.id).ai_paused_until;
  let productionNoticeError = null;
  if (!pausedUntil && claraHomologationFor(req) && (!resumed.pendingText || (continuation?.resumed && !continuation.scheduled && !continuation.aiFailed))) {
    try { recheckClaraProductionNotices(contact.id); }
    catch { productionNoticeError = 'Não foi possível registrar o aviso interno de produção; a equipe deve conferir o pedido.'; }
  }
  res.json({ ok: true, aiPausedUntil: pausedUntil, resumedTurn: Boolean(continuation?.resumed), simulated: Boolean(continuation?.simulated), aiFailed: continuation?.aiFailed || null, ...(productionNoticeError ? { productionNoticeError } : {}) });
});

registerClaraPilotReadinessRoute(app);

function receptionContact(req,res){
  const contact=db.prepare('SELECT * FROM contacts WHERE id=?').get(req.params.id);
  if(req.authType!=='session'||req.verComoPor||!receptionAuthority(req.authUser?.id,req.authUser?.sessionId,unidadeAtualId())){
    res.status(403).json({ok:false,error:'Somente administrador autorizado pode gerenciar a sessão Clara.'});return null;
  }
  if(!contact||!clienteNoAlcanceDoModulo(req,'conversas',contact)){
    res.status(404).json({ok:false,error:'Contato indisponível.'});return null;
  }
  return contact;
}
app.get('/api/contacts/:id/clara-reception-session',(req,res)=>{
  const contact=receptionContact(req,res);if(!contact)return;
  const numeroId=String(req.query?.numeroId||'');
  if(!numeroId||numeroId.length>160)return res.status(400).json({ok:false,error:'Número de origem necessário.'});
  res.json(receptionStatus(contact.id,numeroId,verifiedReceptionBinding(contact.id,numeroId),{actorId:req.authUser.id,actorSessionId:req.authUser.sessionId}));
});
app.post('/api/contacts/:id/clara-reception-session',async(req,res)=>{
  const contact=receptionContact(req,res);if(!contact)return;
  const {action,sessionId,purpose}=req.body||{};
  const numeroId=String(req.body?.numeroId||'');
  if(!numeroId||numeroId.length>160||!['authorize','start','reset','pause','resume','revoke'].includes(action))return res.status(400).json({ok:false,error:'Ação ou número inválido.'});
  const verify=id=>verifiedReceptionBinding(id,numeroId);
  try{
    const status=changeReceptionSession(contact.id,numeroId,{action,sessionId,binding:verify(contact.id),actorId:req.authUser.id,actorSessionId:req.authUser.sessionId,purpose});
    if(action==='resume'){
      const result=await resumeReceptionSession(contact.id,numeroId,sessionId,verify,(text,options)=>enviarTexto(lerNumero(numeroId),contact.phone,text,{typing:false,receptionCheck:options?.receptionCheck}));
      const next=receptionStatus(contact.id,numeroId,verify(contact.id),{actorId:req.authUser.id,actorSessionId:req.authUser.sessionId});
      return res.status(result.ok?200:409).json({ok:result.ok,...next,...(!result.ok?{error:result.reason}:{})});
    }
    res.json({ok:true,...status});
  }catch(error){res.status(error.statusCode||500).json({ok:false,error:error.statusCode?error.message:'Não foi possível gerenciar a sessão.'});}
});

app.post('/api/contacts/:id/clara-order-review', async (req,res)=>{
  const contact=db.prepare('SELECT * FROM contacts WHERE id=?').get(req.params.id);
  if(!contact)return res.status(404).json({ok:false,error:'Contato nao encontrado.'});
  if(req.authType!=='session' || !req.authUser?.id || (!ehDono(req.authUser) && (!pode(req.permissoes,'conversas','editar') || !pode(req.permissoes,'funil','criar') || req.permissoes?.verValores===false)) || !clienteNoAlcanceDoModulo(req,'conversas',contact) || !clienteNoAlcanceDoModulo(req,'funil',contact))return res.status(403).json({ok:false,error:'Operador sem permissao para registrar este pedido.'});
  try {
    const outcome=decideClaraOrderReview(contact.id,String(req.body?.noteId||''),req.body?.action,req.authUser.id,{actorSessionId:req.authUser.sessionId,binding:verifiedReceptionBinding(contact.id,contact.wa_numero_id),requestPix:req.body?.requestPix===true,homologation:claraHomologationFor(req)});
    if(outcome.paymentRequestPending){
      try {const delivery=await deliverPrivatePixRequest(outcome.orderId,{actorId:req.authUser.id,actorSessionId:req.authUser.sessionId,verifiedBinding:verifiedReceptionBinding,send:({phone,numeroId,text,receptionCheck})=>enviarTexto(lerNumero(numeroId),phone,text,{typing:false,receptionCheck})});outcome.paymentRequestStatus=delivery.status;}
      catch {outcome.paymentRequestStatus='uncertain';}
      outcome.paymentRequestPending=false;
    }
    res.json({ok:true,...outcome});
  }
  catch(error){res.status(error.statusCode||409).json({ok:false,error:error.statusCode?error.message:'Nao foi possivel registrar; revise as condicoes do pedido.'});}
});

app.post('/api/contacts/:id/ai-retry', async (req, res) => {
  const contact = db.prepare('SELECT id, phone FROM contacts WHERE id = ?').get(req.params.id);
  if (!contact) return res.status(404).json({ ok: false, error: 'Contato não encontrado' });
  const result = await retryFailedAiTurn(contact.id, String(req.body?.messageId || ''), async (text, _contact, numeroId) => {
    const wa = await sendWhatsAppText(contact.phone, text, { typing: false, numeroId });
    return { ...wa, sent: Boolean(wa.sent ?? wa.sentViaWhatsApp) };
  });
  if (!result.ok) return res.status(result.busy || result.stale ? 409 : 400).json(result);
  res.json(result);
});

// --- Upload de áudio gravado pelo microfone do usuário ---
app.post('/api/contacts/:id/audio-upload', async (req, res) => {
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
  if (!contact) return res.status(404).json({ error: 'Contato não encontrado' });
  const { dataUrl, mode = 'human' } = req.body || {};
  if (!dataUrl || typeof dataUrl !== 'string') return res.status(400).json({ error: 'Áudio inválido.' });
  const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return res.status(400).json({ error: 'Formato base64 inválido.' });
  const mime = m[1];
  const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';
  const buf = Buffer.from(m[2], 'base64');
  // Áudio de verdade: OggS, WebM/Matroska (1A 45 DF A3) ou MP4 (ftyp no byte 4).
  const ehAudio = buf.length > 12 && (buf.toString('ascii', 0, 4) === 'OggS' || (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) || buf.toString('ascii', 4, 8) === 'ftyp');
  if (!ehAudio) return res.status(400).json({ error: 'O arquivo não é um áudio gravado de verdade.' });
  const file = `${uid('mic')}.${ext}`;
  const full = path.join(AUDIO_DIR, file);
  fs.writeFileSync(full, buf);

  const audioUrl = `/api/audio/${file}`;
  const now = new Date().toISOString();
  const sender = mode === 'simulate_client' ? 'client' : 'human';
  const wa = sender === 'human' ? await sendWhatsAppAudio(contact.phone, full) : { sent: false };
  const mid = uid('msg');
  const autor = sender === 'human' ? autorDaMensagem(req) : {};
  const meta = { audioUrl, provider: 'microfone', voice: 'Sua voz', transcription: 'Áudio gravado no microfone', wa, ...autor };
  db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    mid, contact.id, sender, sender === 'human' ? `${autor.autorNome || 'Sua voz'} (microfone)` : contact.name, 'Áudio gravado no microfone', JSON.stringify(meta), now
  );
  db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
  res.json({ ok: true, messageId: mid, audioUrl, wa });
});

// --- Upload e reconhecimento de FOTO (Visão IA) ---
async function analyzeImageWithVision(dataUrl, caption = '') {
  const screened = await inspectSecurity({ text: caption, imageDataUrl: dataUrl });
  if (screened.blocked) return { ok: false, summary: '', provider: 'security-review' };
  caption = screened.text;
  const aiCfg = getSetting('ai_config', {});
  const prompt = `Analise esta imagem enviada em um atendimento comercial no WhatsApp (pode ser comprovante Pix, produto, documento, print de erro ou orçamento). Responda em português de forma objetiva em 2 a 4 linhas: o que aparece na imagem e qual ação sugerida.${caption ? `\nLegenda do cliente: ${caption}` : ''}`;

  if (aiCfg.provider === 'openai' && aiCfg.apiKey) {
    try {
      const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aiCfg.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: upgradeModel('openai', aiCfg.model || 'gpt-5-mini'),
          max_completion_tokens: 1200,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: dataUrl } },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (r.ok) {
        const j = await r.json();
        const text = j?.choices?.[0]?.message?.content?.trim();
        if (text) return { ok: true, summary: text, provider: 'openai-vision' };
      }
    } catch {}
  }

  if (aiCfg.provider === 'gemini' && aiCfg.apiKey) {
    try {
      const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (match) {
        const r = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(upgradeModel('gemini', aiCfg.model || 'gemini-flash-latest'))}:generateContent`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': aiCfg.apiKey },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: match[1], data: match[2] } }] }],
            }),
            signal: AbortSignal.timeout(25000),
          }
        );
        if (r.ok) {
          const j = await r.json();
          const text = (j?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
          if (text) return { ok: true, summary: text, provider: 'gemini-vision' };
        }
      }
    } catch {}
  }

  return {
    ok: false,
    summary: 'Foto recebida e salva na conversa. Para a IA ler comprovantes, produtos e documentos automaticamente nas fotos, cole sua chave OpenAI ou Gemini em Conexões → Chave IA (BYOK).',
    provider: 'local',
  };
}

app.post('/api/contacts/:id/image-upload', async (req, res) => {
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
  if (!contact) return res.status(404).json({ error: 'Contato não encontrado' });
  const { dataUrl, caption = '', mode = 'simulate_client' } = req.body || {};
  if (!dataUrl || typeof dataUrl !== 'string') return res.status(400).json({ error: 'Imagem inválida.' });
  const m = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!m) return res.status(400).json({ error: 'Envie PNG, JPG ou WEBP.' });
  const buf = Buffer.from(m[2], 'base64');
  // Confere pelo conteúdo (não pelo nome): SVG, HTML ou outra coisa com cara de imagem não entra.
  const tipo = detectImageTypeFromMagic(buf);
  if (!tipo) return res.status(400).json({ error: 'O arquivo não é uma imagem PNG, JPEG ou WebP de verdade.' });
  const ext = tipo.ext;
  const file = `${uid('img')}.${ext}`;
  const pastaMidia = pastaDeMidia(unidadeAtualId());
  fs.mkdirSync(pastaMidia, { recursive: true });
  const full = path.join(pastaMidia, file);
  fs.writeFileSync(full, buf);

  const imageUrl = `/api/media/${file}`;
  const now = new Date().toISOString();
  const sender = mode === 'simulate_client' ? 'client' : 'human';
  const homologation = sender === 'client' && claraHomologationFor(req);
  const useOllamaVision = getSetting('ai_config', {}).provider === 'ollama';
  const mid = uid('msg');
  if (homologation) {
    const result = await handleClaraHomologationTurn(contact.id,caption || 'Foto enviada',{meta:{imageUrl,caption},imageDataUrl:dataUrl});
    return res.json({ok:true,simulated:true,imageUrl,reply:result.aiReply?.replyText || null,paused:Boolean(result.paused),scheduled:Boolean(result.aiScheduled),cancellationReview:Boolean(result.cancellationReview)});
  }
  if (sender === 'client') {
    db.prepare("INSERT INTO messages (id,contact_id,sender,body,meta_json,created_at) VALUES (?,?,'client',?,?,?)")
      .run(mid, contact.id, caption || 'Foto enviada', JSON.stringify({ imageUrl, caption, simulated: true }), now);
    const review = await reviewInbound(contact.id, caption, mid, dataUrl);
    if (!review && pauseClaraCancellationForReview(contact.id, mid, caption)) {
      return res.json({ ok: true, simulated: true, paused: true, cancellationReview: true, messageId: mid, imageUrl });
    }
    if (review || Date.parse(contact.ai_paused_until) > Date.now()) {
      return res.json({ ok: true, simulated: true, paused: true, scopeReview: Boolean(review), messageId: mid, imageUrl });
    }
  }
  const vision = useOllamaVision
    ? { ok: true, summary: '', provider: 'ollama-vision' }
    : await analyzeImageWithVision(dataUrl, caption);

  const meta = { imageUrl, caption, visionSummary: vision.summary, visionProvider: vision.provider, simulated: sender === 'client' };
  const artworkDelivery=sender==='human' && mode==='human' && claraHomologationFor(req) ? simulatedArtworkDelivery(contact.id,buf,req.authUser.id) : null;
  if(artworkDelivery)meta.claraArtworkReviewDelivery=artworkDelivery;
  if (sender === 'client') db.prepare('UPDATE messages SET meta_json=? WHERE id=?').run(JSON.stringify(meta), mid);
  else db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    mid, contact.id, sender, sender === 'human' ? 'Você' : contact.name, caption || 'Foto enviada', JSON.stringify(meta), now
  );

  // Se o cliente mandou a foto, a IA já responde automaticamente com a leitura da imagem
  if (sender === 'client' && useOllamaVision) {
    const reply = await processIncomingMessage(contact.id, caption || 'O cliente enviou uma imagem.', { imageDataUrl: dataUrl });
    if (reply?.replyText && !reply?.handoffToHuman) scheduleChecklistFollowup(contact.id, async () => ({ sent: false }), { simulated: true });
    db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(new Date().toISOString(), contact.id);
    return res.json({ ok: true, messageId: mid, imageUrl, vision, reply: reply?.replyText || null, aiFailed: reply?.aiFailed || null });
  }
  if (sender === 'client') {
    const aiTime = new Date(Date.now() + 300).toISOString();
    db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      uid('msg'), contact.id, 'ai', 'Visão IA · Leitura de Foto', vision.summary, aiTime
    );
  }
  db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
  res.json({ ok: true, messageId: mid, imageUrl, vision });
});

// Texto do follow-up: com chave de IA, a IA escreve usando o modelo do painel como base;
// sem chave, vai o próprio modelo com {nome} e {assunto} preenchidos.
async function buildFollowupText(contact) {
  const dossier = JSON.parse(contact.dossier_json || '{}');
  const primeiro = String(contact.name || '').split(' ')[0] || '';
  const assunto = dossier.pain && dossier.pain !== 'Em levantamento' ? dossier.pain : 'seu projeto';
  const modelo = getAutoReplyConfig().followup.text;
  const aiRes = await callBYOK({
    system: `Escreva um follow-up curto (2-3 linhas) e inteligente para WhatsApp baseado no dossiê do cliente. Nunca diga "oi sumiu". Use este modelo do usuário como base de tom e conteúdo: ${modelo}`,
    messages: [{ role: 'user', content: `Cliente: ${contact.name}\nEstágio: ${contact.stage}\nDossiê: ${JSON.stringify(dossier)}` }],
    maxTokens: 180,
    telemetry: {
      module: 'agents',
      feature: 'followup',
      agentName: 'Lia · Follow-up & Marketing',
      contactId: contact.id,
      contextParts: { crm: JSON.stringify(dossier) },
    },
  });
  if (aiRes.ok && aiRes.text?.trim()) return { text: aiRes.text.trim(), source: 'ia' };
  return { text: modelo.replaceAll('{nome}', primeiro).replaceAll('{assunto}', assunto).trim(), source: 'modelo' };
}

// Rascunho: não envia nada. A tela coloca o texto no campo para o atendente ajustar e enviar.
app.post('/api/contacts/:id/followup/draft', async (req, res) => {
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
  if (!contact) return res.status(404).json({ error: 'Contato não encontrado' });
  res.json({ ok: true, ...(await buildFollowupText(contact)) });
});

// Envio direto (API/integrações). Aceita um texto pronto em body.text.
app.post('/api/contacts/:id/followup', async (req, res) => {
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
  if (!contact) return res.status(404).json({ error: 'Contato não encontrado' });
  const text = String(req.body?.text || '').trim() || (await buildFollowupText(contact)).text;
  const wa = await sendWhatsAppText(contact.phone, text);
  const now = new Date().toISOString();
  db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    uid('msg'), contact.id, 'ai', 'Lia · Follow-up & Marketing', text, JSON.stringify(wa), now
  );
  db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
  res.json({ ok: true, text, ...wa });
});

// --- Workflows (React Flow) ---
app.put('/api/workflows/:id', (req, res) => {
  const { name, description, nodes, edges, active = 1 } = req.body || {};
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE workflows SET name = COALESCE(?, name), description = COALESCE(?, description), nodes_json = ?, edges_json = ?, active = ?, updated_at = ? WHERE id = ?'
  ).run(name ?? null, description ?? null, JSON.stringify(nodes || []), JSON.stringify(edges || []), active ? 1 : 0, now, req.params.id);
  res.json({ ok: true, updated_at: now });
});

// --- Agents ---
app.put('/api/settings/agent-routing', (req, res) => {
  if (!gereAgentes(req)) return res.status(403).json({ error: 'Somente quem gerencia os agentes pode selecionar o atendente.' });
  try {
    const config = saveAgentRouting(req.body || {});
    res.json({ ok: true, agentRouting: config });
  } catch (error) {
    res.status(400).json({ ok: false, error: error.message || 'Configuração de roteamento inválida.' });
  }
});

app.post('/api/agents', (_req, res) => {
  res.status(409).json({ error: 'Cada empresa possui um único atendente. Edite ou selecione um perfil existente.' });
});

app.put('/api/agents/:id', createAgentUpdateHandler(db));

app.post('/api/agent-skills/preview-github', async (req, res) => {
  try { res.json(await fetchGitHubSkill(req.body?.url)); }
  catch (error) { res.status(400).json({ error: error.message || 'Não foi possível importar do GitHub.' }); }
});

app.post('/api/agent-skills/import-github', async (req, res) => {
  try {
    const fetched = await fetchGitHubSkill(req.body?.url);
    const skill = { ...fetched, importedAt: new Date().toISOString(), criadoPor: req.authUser?.id || null, criadoPorNome: req.authUser?.name || '' };
    const stored = getSetting('agent_skills_imported', []);
    const current = Array.isArray(stored) ? stored : [];
    // Reimportar a mesma skill de outra pessoa não troca a dela.
    const ja = current.find((item) => item.id === skill.id);
    if (ja && !podeMexerNoDele(req, ja.criadoPor)) return res.status(409).json({ error: `Essa skill já foi importada por ${ja.criadoPorNome || 'outra pessoa'}. Use a que já está aí.` });
    const next = [skill, ...current.filter((item) => item.id !== skill.id)];
    setSetting('agent_skills_imported', next);
    res.json({ ok: true, skill });
  } catch (error) { res.status(400).json({ error: error.message || 'Não foi possível importar do GitHub.' }); }
});

app.delete('/api/agent-skills/imported/:id', (req, res) => {
  const stored = getSetting('agent_skills_imported', []);
  const current = Array.isArray(stored) ? stored : [];
  setSetting('agent_skills_imported', current.filter((item) => item.id !== req.params.id));
  const agents = db.prepare('SELECT id, skills_json FROM agents').all();
  const update = db.prepare('UPDATE agents SET skills_json = ? WHERE id = ?');
  for (const agent of agents) {
    const skills = JSON.parse(agent.skills_json || '[]').filter((id) => id !== req.params.id);
    update.run(JSON.stringify(skills), agent.id);
  }
  res.json({ ok: true });
});

app.delete('/api/agents/:id', (_req, res) => {
  res.status(409).json({ error: 'Os perfis são preservados para manter o histórico de atendimento.' });
});

// --- Company Profile (Ficha da Empresa) ---
const DEFAULT_COMPANY_PROFILE = {
  companyName: '',
  segment: '',
  whatWeDo: '',
  whoWeServe: '',
  differentials: '',
  toneOfVoice: '',
  blacklist: [],
  forbiddenJargon: [],
  serviceRules: '',
  businessHours: '',
  pickupAddress: '',
  updatedAt: '',
};

app.get('/api/company-profile', (_req, res) => {
  res.json({ ...DEFAULT_COMPANY_PROFILE, ...(getSetting('company_profile', {}) || {}) });
});

app.put('/api/company-profile', (req, res) => {
  const b = req.body || {};
  if (b.pickupAddress !== undefined && typeof b.pickupAddress !== 'string') return res.status(400).json({ok:false,error:'Endereço público de retirada inválido.'});
  const cleanList = (val) => {
    if (Array.isArray(val)) return val.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 80);
    if (typeof val === 'string') return val.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean).slice(0, 80);
    return [];
  };
  const next = {
    companyName: String(b.companyName || '').trim().slice(0, 120),
    segment: String(b.segment || '').trim().slice(0, 120),
    whatWeDo: String(b.whatWeDo || '').trim().slice(0, 1200),
    whoWeServe: String(b.whoWeServe || '').trim().slice(0, 1000),
    differentials: String(b.differentials || '').trim().slice(0, 1000),
    toneOfVoice: String(b.toneOfVoice || '').trim().slice(0, 500),
    blacklist: cleanList(b.blacklist),
    forbiddenJargon: cleanList(b.forbiddenJargon),
    serviceRules: String(b.serviceRules || '').trim().slice(0, 1200),
    businessHours: String(b.businessHours || '').trim().slice(0, 240),
    pickupAddress: String(b.pickupAddress ?? getSetting('company_profile',{})?.pickupAddress ?? '').replace(/\s+/g,' ').trim().slice(0,240),
    updatedAt: new Date().toISOString(),
  };
  setSetting('company_profile', next);
  res.json({ ok: true, companyProfile: next });
});

// --- Products & Proposals ---
app.post('/api/products', (req, res) => {
  try {
    const created = createCatalogProduct(req.body || {});
    res.json(created);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message });
  }
});

// --- Suppliers (Fornecedores & Reposição) ---
app.post('/api/suppliers', (req, res) => {
  const { name, phone, category = 'Insumos', notes = '' } = req.body || {};
  if (!name || !phone) return res.status(400).json({ error: 'Nome e WhatsApp do fornecedor são obrigatórios.' });
  const id = uid('sup');
  const now = new Date().toISOString();
  db.prepare('INSERT INTO suppliers (id, name, phone, category, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id, name.trim(), String(phone).replace(/\D/g, '') || phone, category, notes, now
  );
  res.json(db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id));
});

app.delete('/api/suppliers/:id', (req, res) => {
  db.prepare('DELETE FROM suppliers WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/suppliers/:id/order-restock', async (req, res) => {
  const sup = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
  if (!sup) return res.status(404).json({ error: 'Fornecedor não encontrado.' });
  const items = db
    .prepare('SELECT * FROM products WHERE supplier_id = ? AND track_stock = 1 AND stock >= 0 AND stock <= min_stock')
    .all(sup.id);
  const customNote = String(req.body?.note || '').trim();
  const listText =
    items.length > 0
      ? items.map((p) => `- ${p.name}: estoque atual ${p.stock} un. (repor para ${Math.max(p.min_stock * 3, 15)} un.)`).join('\n')
      : customNote || '- Reposição padrão de insumos';
  const msg = `Olá ${sup.name}! Pedido automático de reposição de estoque:\n\n${listText}\n\nPode confirmar disponibilidade e prazo de entrega?`;
  const wa = await sendWhatsAppText(sup.phone, msg);
  res.json({ ok: true, supplier: sup.name, message: msg, ...wa });
});

// --- Operational Orders (Reserva/Baixa automática de estoque e insumos via Catálogo 3.0!) ---
app.post('/api/orders', (req, res) => {
  const { contact_id = null, customer_name } = req.body || {};
  const newCustomer = req.body?.new_customer;
  if (newCustomer && (typeof newCustomer.name !== 'string' || !newCustomer.name.trim() || typeof newCustomer.phone !== 'string' || telefoneIncompleto(newCustomer.phone))) return res.status(400).json({ ok: false, error: 'Informe nome e WhatsApp válidos para o novo cliente.' });
  if (newCustomer && contact_id) return res.status(400).json({ ok: false, error: 'Selecione um cliente ou cadastre um novo.' });
  if (newCustomer && req.authType === 'session' && !ehDono(req.authUser) && !pode(req.permissoes, 'clientes', 'criar')) return res.status(403).json({ ok: false, error: 'Seu cargo não permite cadastrar clientes.', code: 'SEM_PERMISSAO' });
  let resolvedContactId = contact_id;
  if (newCustomer) resolvedContactId = contatoPorTelefone(db, telefoneParaGuardar(newCustomer.phone), 'id')?.id || null;
  const requestId = req.body?.client_request_id;
  if (requestId !== undefined && (typeof requestId !== 'string' || !/^[\w-]{8,100}$/.test(requestId))) return res.status(400).json({ ok: false, error: 'Identificador da solicitação inválido.' });
  const requestHash = requestId ? crypto.createHash('sha256').update(JSON.stringify(req.body)).digest('hex') : null;
  const existing = requestId ? db.prepare('SELECT * FROM orders WHERE client_request_id = ?').get(requestId) : null;
  if (existing && existing.client_request_hash !== requestHash) return res.status(409).json({ ok: false, error: 'Identificador já usado para outro pedido.' });
  if (existing) return res.json({ ok: true, deduplicated: true, order: ordersWithLines([existing])[0] });
  const initialReceived = req.body?.initial_received_cents ?? 0;
  if (!Number.isSafeInteger(initialReceived) || initialReceived < 0) return res.status(400).json({ ok: false, error: 'Valor recebido inicial inválido, informe centavos inteiros.' });
  if (initialReceived > 0 && req.authType === 'session' && !ehDono(req.authUser) && !pode(req.permissoes, 'financeiro', 'criar')) return res.status(403).json({ ok: false, error: 'Seu cargo não permite registrar recebimentos.', code: 'SEM_PERMISSAO' });
  if (initialReceived > 0 && (typeof req.body?.payment_method !== 'string' || !req.body.payment_method.trim() || req.body.payment_method.length > 40)) return res.status(400).json({ ok: false, error: 'Informe um meio de pagamento válido.' });
  let normalized;
  try {
    if (resolvedContactId && !db.prepare('SELECT id FROM contacts WHERE id = ?').get(resolvedContactId)) throw Object.assign(new Error('Cliente não encontrado nesta unidade.'), { statusCode: 400 });
    const raw = Array.isArray(req.body?.items) && req.body.items.length ? req.body.items : [req.body || {}];
    const enriched = raw.map((item) => {
      const product = item.product_id ? db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id) : null;
      if (item.product_id && !product) throw Object.assign(new Error('Produto não encontrado nesta unidade.'), { statusCode: 400 });
      return { ...item, item_name: item.item_name || product?.name || 'Pedido', unit: item.unit || product?.unit || 'un', product_price: product?.price };
    });
    normalized = normalizeOrderItems({ ...req.body, items: enriched });
  } catch (err) {
    return res.status(err.statusCode || 400).json({ ok: false, error: err.message });
  }
  const discountCents = req.body?.discount_cents ?? 0;
  const freightCents = req.body?.freight_cents ?? 0;
  if (![discountCents, freightCents].every((value) => Number.isSafeInteger(value) && value >= 0) || discountCents > normalized.totalCents) return res.status(400).json({ ok: false, error: 'Desconto ou frete inválido, informe centavos inteiros e desconto até o subtotal.' });
  const agreedTotalCents = normalized.totalCents - discountCents + freightCents;
  if (!Number.isSafeInteger(agreedTotalCents)) return res.status(400).json({ ok: false, error: 'Total do pedido fora do limite permitido.' });
  const validDate = (value) => value == null || value === '' || (/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value);
  if (![req.body?.deadline_at, req.body?.event_date, req.body?.expected_delivery_at].every(validDate)) return res.status(400).json({ ok: false, error: 'Data inválida. Use AAAA-MM-DD.' });
  if (req.body?.production_priority && !['normal', 'alta', 'urgente'].includes(req.body.production_priority)) return res.status(400).json({ ok: false, error: 'Prioridade de produção inválida.' });
  if (req.body?.logistics_state && !['retirada', 'entrega'].includes(req.body.logistics_state)) return res.status(400).json({ ok: false, error: 'Forma de entrega inválida.' });
  if (req.body?.logistics_state === 'entrega' && !String(req.body.delivery_address || '').trim()) return res.status(400).json({ ok: false, error: 'Informe o endereço para entrega.' });
  const responsibleId = req.body?.responsible_id || req.authUser?.id || null;
  if (responsibleId && (!redeDb.prepare('SELECT id FROM auth_users WHERE id=? AND ativo=1').get(responsibleId) || !podeAbrirUnidade({ id: responsibleId }, req.unidadeId || unidadeAtualId()))) return res.status(400).json({ ok: false, error: 'Responsável não pertence a esta unidade.' });
  if (initialReceived > agreedTotalCents) return res.status(400).json({ ok: false, error: 'Recebimento inicial excede o total do pedido.' });
  const finalCustomer = (newCustomer && resolvedContactId ? db.prepare('SELECT name FROM contacts WHERE id = ?').get(resolvedContactId)?.name : '') || newCustomer?.name?.trim() || customer_name || (resolvedContactId ? db.prepare('SELECT name FROM contacts WHERE id = ?').get(resolvedContactId)?.name : '') || 'Cliente avulso';

  const id = uid('ord');
  const now = new Date().toISOString();
  let stockResult, savedOrder;
  try {
    db.exec('BEGIN');
    if (newCustomer && !resolvedContactId) {
      resolvedContactId = uid('cnt');
      db.prepare("INSERT INTO contacts (id,name,phone,stage,niche,deal_value,dossier_json,created_at,address,customer_origin) VALUES (?,?,?,'novo','geral',0,'{}',?,?,?)").run(resolvedContactId, newCustomer.name.trim(), telefoneParaGuardar(newCustomer.phone), now, String(newCustomer.address || '').trim() || null, String(newCustomer.origin || '').trim() || null);
    }
    ({ savedOrder, stockResult } = persistOrder({ id, now, resolvedContactId, finalCustomer, normalized, body: req.body, responsibleId, requestId, requestHash, initialReceived, actor: req.authUser?.id || 'owner' }));
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    return res.status(err.statusCode || 400).json({ ok: false, error: err.message });
  }

  const lowStockAlert = stockResult?.lowStockAlerts?.[0] || null;
  const createdOrder = ordersWithLines([savedOrder])[0];
  const authorizedOrder = orderWithFinancialAccess(req, createdOrder, productionSummary(id));
  res.json({ ok: true, order: authorizedOrder, stockState: stockResult?.stockState || 'none', lowStockAlert, lowStockAlerts: stockResult?.lowStockAlerts || [] });
});

app.patch('/api/orders/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!cur) return res.status(404).json({ ok: false, error: 'Pedido não encontrado' });
  const { op_stage, notes, quantity, total_amount, items, toIndex, override, overrideReason } = req.body || {};
  const expectedVersion = req.body?.expectedVersion ?? req.body?.aggregate_version;
  if (expectedVersion !== undefined && Number(expectedVersion) !== Number(cur.aggregate_version || 1)) {
    return res.status(409).json({ ok: false, code: 'ORDER_VERSION_CONFLICT', error: 'O pedido foi alterado por outra pessoa. Atualize antes de salvar.', currentVersion: Number(cur.aggregate_version || 1) });
  }
  const currentLines = listOrderLines(cur.id);
  if ((quantity !== undefined || total_amount !== undefined) && currentLines.length > 1 && !Array.isArray(items)) {
    return res.status(409).json({ ok: false, error: 'Pedido com múltiplos itens exige edição pelo campo items.' });
  }
  // Valida antes de mexer em etapa/estoque, para não aplicar metade do PATCH.
  if (total_amount !== undefined && !(Number.isFinite(Number(total_amount)) && Number(total_amount) >= 0)) {
    return res.status(400).json({ ok: false, error: 'Valor do pedido inválido: informe um número maior ou igual a zero.' });
  }

  let moveResult = null;
  let normalized = null;
  let reconciled = null;
  if (Array.isArray(items)) {
    if (currentLines.some((line) => ['reserved', 'deducted'].includes(line.stock_state))) {
      return res.status(409).json({ ok: false, error: 'Itens com estoque reservado ou baixado não podem ser substituídos; ajuste a quantidade por item.' });
    }
    try {
      normalized = normalizeOrderItems({ items: items.map((item) => ({ ...item, product_price: item.product_id ? db.prepare('SELECT price FROM products WHERE id = ?').get(item.product_id)?.price : undefined })) });
      const seen = new Set();
      const used = new Set();
      const explicitIds = new Set(normalized.lines.map((line) => line.id == null || line.id === '' ? null : String(line.id)).filter(Boolean));
      reconciled = normalized.lines.map((line) => {
        let id = line.id == null || line.id === '' ? null : String(line.id);
        if (id) {
          if (seen.has(id)) throw Object.assign(new Error('ID de item duplicado.'), { statusCode: 400 });
          seen.add(id);
          if (!currentLines.some((existing) => existing.id === id)) throw Object.assign(new Error('ID de item não pertence a este pedido ou unidade.'), { statusCode: 400 });
          used.add(id);
        } else {
          const matches = currentLines.filter((existing) => !used.has(existing.id) && !explicitIds.has(existing.id) && existing.product_id === (line.product_id || null) && existing.variant_id === (line.variant_id || null) && existing.item_name === (line.item_name || 'Pedido'));
          if (matches.length === 1) { id = matches[0].id; used.add(id); }
          else if (matches.length > 1) throw Object.assign(new Error('Identidade de item ambígua; informe o ID da linha.'), { statusCode: 400 });
        }
        return { ...line, id };
      });
      const removed = currentLines.filter((line) => !used.has(line.id));
      for (const line of removed) {
        const linked = ['order_attachments:order_line_id', 'order_personalizations:order_line_id', 'artwork_versions:order_line_id', 'production_checklists:order_line_id', 'order_item_snapshots:line_id'].some((field) => {
          const [table, column] = field.split(':');
          return db.prepare(`SELECT 1 FROM ${table} WHERE ${column} = ? LIMIT 1`).get(line.id);
        });
        const hasProductionHistory = db.prepare("SELECT 1 FROM kanban_history WHERE entity_id=? AND json_extract(meta_json, '$.lineId')=? LIMIT 1").get(cur.id, line.id);
        if (linked || hasProductionHistory || line.completed_qty || line.cancelled_qty || line.unit_cost_cents !== null) throw Object.assign(new Error('Não é possível remover item com vínculos, histórico produtivo, progresso ou custo histórico.'), { statusCode: 409 });
      }
    }
    catch (err) { return res.status(err.statusCode || 400).json({ ok: false, error: err.message }); }
    const paid = db.prepare('SELECT paid_cents, refunded_cents FROM fin_entries WHERE order_id=?').get(cur.id);
    if (Number(paid?.paid_cents || 0) - Number(paid?.refunded_cents || 0) > normalized.totalCents - Number(cur.discount_cents || 0) + Number(cur.freight_cents || 0)) return res.status(409).json({ ok: false, error: 'Novo total menor que o valor já recebido.' });
  }

  try {
    db.exec('BEGIN');
    if (op_stage !== undefined && op_stage !== cur.op_stage) moveResult = moveKanbanCard({ board: 'operational', entityId: cur.id, toStage: String(op_stage), toIndex: toIndex !== undefined ? toIndex : null, actor: String(req.authUser?.role || req.authUser?.cargo || (req.authType === 'session' ? 'user' : 'owner')), override: Boolean(override), overrideReason: String(overrideReason || ''), skipTransaction: true });
    if (Array.isArray(items)) {
      const now = new Date().toISOString();
      const update = db.prepare(`UPDATE order_lines SET product_id=?,variant_id=?,item_name=?,ordered_qty=?,unit=?,unit_price_cents=?,line_total_cents=?,updated_at=? WHERE id=? AND order_id=?`);
      const retained = new Set();
      for (const line of reconciled) {
        if (line.id) {
          update.run(line.product_id || null, line.variant_id || null, line.item_name || 'Pedido', line.quantity, line.unit || 'un', line.unit_price_cents, line.line_total_cents, now, line.id, cur.id);
          retained.add(line.id);
        } else insertOrderLines(cur.id, [line], now);
      }
      for (const line of currentLines) if (!retained.has(line.id) && !reconciled.some((entry) => entry.id === line.id)) db.prepare('DELETE FROM order_lines WHERE id=? AND order_id=?').run(line.id, cur.id);
      syncLegacyOrderAggregate(cur.id);
      refreshOrderPaymentTerms(cur.id);
      if (!cur.source_contract_id) syncOrderToFinance(db.prepare('SELECT * FROM orders WHERE id=?').get(cur.id));
    }

  if (notes !== undefined || quantity !== undefined || total_amount !== undefined) {
    const nextQty = quantity !== undefined ? Math.max(1, Number(quantity) || 1) : cur.quantity;
    const nextAmount = total_amount !== undefined ? Number(total_amount) : cur.total_amount;
    const paid = db.prepare('SELECT paid_cents, refunded_cents FROM fin_entries WHERE order_id=?').get(cur.id);
    if (Math.round(nextAmount * 100) < Number(paid?.paid_cents || 0) - Number(paid?.refunded_cents || 0)) throw Object.assign(new Error('Novo total menor que o valor já recebido.'), { statusCode: 409 });
    const nextNotes = notes !== undefined ? String(notes) : cur.notes;
    const latest = db.prepare('SELECT * FROM orders WHERE id = ?').get(cur.id);
    const stockTouched = latest.product_id && ['reserved', 'deducted'].includes(latest.stock_state);
    // Quantidade mudou com estoque já reservado/baixado: desfaz o movimento da quantidade
    // antiga e refaz com a nova (o retrato de composição/custo é refeito junto).
    if (stockTouched && nextQty !== Number(latest.quantity)) {
      applyOrderStockLifecycle(latest, 'canceled', { actor: 'owner', skipTransaction: true });
      db.prepare('DELETE FROM order_item_snapshots WHERE order_id = ?').run(cur.id);
      const reopened = { ...db.prepare('SELECT * FROM orders WHERE id = ?').get(cur.id), quantity: nextQty };
      const redo = applyOrderStockLifecycle(reopened, 'created', { actor: 'owner', skipTransaction: true });
      if (latest.stock_state === 'deducted' && redo.stockState !== 'deducted') {
        applyOrderStockLifecycle({ ...reopened, stock_state: redo.stockState }, 'confirmed', { actor: 'owner', skipTransaction: true });
      }
    }
    db.prepare('UPDATE orders SET quantity = ?, total_amount = ?, notes = ?, updated_at = ? WHERE id = ?').run(
      nextQty,
      nextAmount,
      nextNotes,
      new Date().toISOString(),
      cur.id
    );
    const line = db.prepare('SELECT * FROM order_lines WHERE order_id = ? ORDER BY created_at, id LIMIT 1').get(cur.id);
    if (line && (quantity !== undefined || total_amount !== undefined)) {
      const lineSubtotalCents = Math.round(nextAmount * 100) + Number(latest.discount_cents || 0) - Number(latest.freight_cents || 0);
      if (lineSubtotalCents < 0) throw Object.assign(new Error('Total menor que o frete acordado.'), { statusCode: 400 });
      db.prepare('UPDATE order_lines SET ordered_qty=?, line_total_cents=?, unit_price_cents=?, stock_state=?, updated_at=? WHERE id=?').run(
        nextQty,
        lineSubtotalCents,
        nextQty > 0 ? Math.floor(lineSubtotalCents / nextQty) : 0,
        db.prepare('SELECT stock_state FROM orders WHERE id = ?').get(cur.id)?.stock_state || line.stock_state,
        new Date().toISOString(),
        line.id
      );
      syncLegacyOrderAggregate(cur.id);
      refreshOrderPaymentTerms(cur.id);
      if (!cur.source_contract_id) syncOrderToFinance(db.prepare('SELECT * FROM orders WHERE id=?').get(cur.id));
    }
  }

    if (moveResult && (quantity !== undefined || reconciled)) {
      assertProductionAssetsReady(cur.id, String(op_stage));
      validateProductionCompletion(cur.id, String(op_stage));
    }
    if (expectedVersion !== undefined) db.prepare('UPDATE orders SET aggregate_version = aggregate_version + 1, updated_at = ? WHERE id = ?').run(new Date().toISOString(), cur.id);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    return res.status(err.statusCode || 400).json({ ok: false, error: err.message });
  }

  const finalOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(cur.id);
  res.json({ ok: true, ...ordersWithLines([finalOrder])[0], version: Number(finalOrder.aggregate_version || 1), paymentNotice: moveResult?.paymentNotice || null, stockRestored: moveResult?.stockRestored || false });
});

// --- Expenses (Motoboys, Insumos, Custos do Dia) ---
app.post('/api/expenses', (req, res) => {
  const { title, category = 'Motoboy', amount = 0 } = req.body || {};
  if (!title) return res.status(400).json({ error: 'Descrição do custo é obrigatória.' });
  const id = uid('exp');
  const now = new Date().toISOString();
  db.prepare('INSERT INTO expenses (id, title, category, amount, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id, title.trim(), category, Number(amount) || 0, now
  );
  const savedExp = db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
  try { syncLegacyExpenseToFinance(savedExp); } catch {}
  res.json(savedExp);
});

app.delete('/api/expenses/:id', (req, res) => {
  db.prepare('DELETE FROM expenses WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// --- Daily Close (Fechamento de Caixa + Envio pro WhatsApp do Dono) ---
app.get('/api/daily-close', (_req, res) => res.json(computeDailyClose()));
app.post('/api/daily-close/send', async (req, res) => {
  const phone = String(req.body?.phone || '').replace(/\D/g, '');
  if (!phone) return res.status(400).json({ error: 'Informe o seu número de WhatsApp para receber o fechamento.' });
  const close = computeDailyClose();
  const wa = await sendWhatsAppText(phone, close.summaryText);
  res.json({ ok: true, close, ...wa });
});

app.delete('/api/products/:id', (req, res) => {
  db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/proposals/generate', async (req, res) => {
  try {
    const prop = await generateProposalForContact(req.body?.contact_id, req.body?.product_id);
    res.json(prop);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/proposals', (req, res) => {
  const body = req.body || {};
  const contact = db.prepare('SELECT id FROM contacts WHERE id = ?').get(String(body.contact_id || ''));
  if (!contact) return res.status(400).json({ ok: false, error: 'Escolha um cliente válido.' });
  const productId = body.product_id ? String(body.product_id) : null;
  if (productId && !db.prepare('SELECT id FROM products WHERE id = ?').get(productId)) return res.status(400).json({ ok: false, error: 'Produto não encontrado.' });
  const title = String(body.title || '').trim().slice(0, 200);
  const content = String(body.content_md || '').trim().slice(0, 20000);
  const docType = ['proposta', 'contrato', 'aviso'].includes(String(body.doc_type)) ? String(body.doc_type) : 'proposta';
  const amount = body.amount === undefined || body.amount === '' ? 0 : Number(body.amount);
  if (!title || !content || !Number.isFinite(amount) || amount < 0) return res.status(400).json({ ok: false, error: 'Preencha título, texto e valor válido.' });
  const id = uid('prop');
  db.prepare('INSERT INTO proposals (id, contact_id, product_id, doc_type, title, amount, content_md, status, commercial_stage, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, contact.id, productId, docType, title, amount, content, 'draft', docType === 'proposta' ? 'novo_orcamento' : 'em_elaboracao', new Date().toISOString());
  if (docType === 'proposta') {
    db.prepare("UPDATE contacts SET stage = 'proposta', deal_value = ? WHERE id = ? AND stage NOT IN ('fechado','perdido')").run(amount, contact.id);
  }
  aoCriarProposta(id, autorDaRequisicao(req));
  res.status(201).json({ ok: true, proposal: db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) });
});

app.patch('/api/proposals/:id', (req, res) => {
  const current = db.prepare('SELECT * FROM proposals WHERE id = ?').get(req.params.id);
  if (!current) return res.status(404).json({ ok: false, error: 'Proposta não encontrada.' });
  const body = req.body || {};
  const title = body.title === undefined ? current.title : String(body.title).trim().slice(0, 200);
  const content = body.content_md === undefined ? current.content_md : String(body.content_md).trim().slice(0, 20000);
  const docType = body.doc_type === undefined ? (current.doc_type || 'proposta') : (['proposta', 'contrato', 'aviso'].includes(String(body.doc_type)) ? String(body.doc_type) : current.doc_type || 'proposta');
  const amount = body.amount === undefined ? current.amount : Number(body.amount);
  const status = body.status === undefined ? current.status : String(body.status);
  if (current.order_id && (docType !== current.doc_type || title !== current.title || amount !== current.amount || content !== current.content_md || status !== current.status)) {
    return res.status(409).json({ ok: false, error: 'Orçamentos convertidos não podem ser alterados.' });
  }
  if ((current.doc_type || 'proposta') === 'proposta' && isLostProposal(current)) {
    if (body.status !== 'draft' || Object.keys(body).length !== 1) return res.status(409).json({ ok: false, error: 'Reabra o orçamento antes de alterá-lo.' });
    try {
      const proposal = changeCommercialStage(current.id, 'em_elaboracao', { actor: autorDaRequisicao(req).autorNome });
      return res.json({ ok: true, proposal });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ ok: false, error: err.statusCode ? err.message : 'Falha ao reabrir orçamento.' });
    }
  }
  if (!title || !content || !Number.isFinite(amount) || amount < 0) return res.status(400).json({ ok: false, error: 'Preencha título, texto e valor válido.' });
  if (!['draft','sent','accepted','rejected'].includes(status) || (body.status !== undefined && status === 'sent')) return res.status(400).json({ ok: false, error: 'Estado inválido. O envio só pode ser registrado pelo WhatsApp.' });
  if (body.status !== undefined && status !== current.status && !(current.status === 'sent' && ['accepted','rejected'].includes(status)) && !(current.status === 'rejected' && status === 'draft')) return res.status(400).json({ ok: false, error: 'Transição de estado inválida.' });
  if (current.status !== 'draft' && (body.title !== undefined || body.content_md !== undefined || body.amount !== undefined)) return res.status(400).json({ ok: false, error: 'Só rascunhos podem ser editados.' });
  // Aceitar e recusar passam pelo mesmo caminho das rotas da V2: aceite gera o contrato; recusa fica na linha do tempo.
  if (body.status !== undefined && status !== current.status && (status === 'accepted' || status === 'rejected')) {
    try {
      const autor = autorDaRequisicao(req);
      if (status === 'accepted') aceitarProposta(current.id, { canal: 'manual' }, autor);
      else recusarProposta(current.id, { motivo: body.motivo || '' }, autor);
    } catch (err) {
      return res.status(err.statusCode || 500).json({ ok: false, error: err.statusCode ? err.message : 'Erro ao mudar o estado.' });
    }
    if (body.title === undefined && body.content_md === undefined && body.amount === undefined && body.doc_type === undefined) {
      return res.json({ ok: true, proposal: db.prepare('SELECT * FROM proposals WHERE id = ?').get(current.id) });
    }
  }
  db.prepare("UPDATE proposals SET doc_type = ?, title = ?, amount = ?, content_md = ?, status = ?, commercial_stage = CASE WHEN status = 'rejected' AND ? = 'draft' THEN 'em_elaboracao' ELSE commercial_stage END WHERE id = ?").run(docType, title, amount, content, status, status, current.id);
  res.json({ ok: true, proposal: db.prepare('SELECT * FROM proposals WHERE id = ?').get(current.id) });
});

app.post('/api/proposals/:id/send', async (req, res) => {
  const prop = db.prepare('SELECT * FROM proposals WHERE id = ?').get(req.params.id);
  if (!prop) return res.status(404).json({ error: 'Proposta não encontrada' });
  if (prop.status !== 'draft' || isLostProposal(prop)) return res.status(409).json({ ok: false, error: 'Esta proposta já saiu do estado de rascunho.' });
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(prop.contact_id);
  if (!contact) return res.status(404).json({ error: 'Contato não encontrado' });
  const wa = await sendWhatsAppText(contact.phone, prop.content_md);
  if (!wa.sentViaWhatsApp) return res.status(409).json({ ok: false, error: wa.reason || 'WhatsApp não conectado.', ...wa });
  const now = new Date().toISOString();
  const sent = db.prepare("UPDATE proposals SET status = 'sent' WHERE id = ? AND status = 'draft' AND commercial_stage <> 'perdido'").run(prop.id);
  if (sent.changes) aoEnviarProposta(prop.id, autorDaRequisicao(req));
  db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    uid('msg'), contact.id, 'human', autorDaMensagem(req).autorNome, prop.content_md, JSON.stringify({ proposalId: prop.id, ...wa, ...autorDaMensagem(req) }), now
  );
  res.json({ ok: true, ...wa });
});

app.post('/api/proposals/:id/duplicate', (req, res) => {
  const current = db.prepare('SELECT * FROM proposals WHERE id = ?').get(req.params.id);
  if (!current) return res.status(404).json({ ok: false, error: 'Proposta não encontrada.' });
  const id = uid('prop');
  const title = `${current.title} (cópia)`.slice(0, 200);
  db.prepare('INSERT INTO proposals (id, contact_id, product_id, title, amount, content_md, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, current.contact_id, current.product_id || null, title, current.amount, current.content_md, 'draft', new Date().toISOString());
  copiarDetalhes(current.id, id);
  res.status(201).json({ ok: true, proposal: db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) });
});

app.delete('/api/proposals/:id', (req, res) => {
  const current = db.prepare('SELECT * FROM proposals WHERE id = ?').get(req.params.id);
  if (!current) return res.status(404).json({ ok: false, error: 'Proposta não encontrada.' });
  if ((current.doc_type || 'proposta') === 'proposta' && isLostProposal(current)) return res.status(409).json({ ok: false, error: 'Reabra o orçamento antes de excluir.' });
  if (current.status === 'sent' || current.status === 'accepted') {
    return res.status(409).json({ ok: false, error: 'Propostas enviadas ou aceitas não podem ser apagadas.' });
  }
  db.prepare('DELETE FROM proposals WHERE id = ?').run(current.id);
  res.json({ ok: true });
});

// --- Meetings / Google Meet (registrado por registerGoogleCalendarRoutes) ---

// --- Niche Pack Live Tools ---
app.post('/api/packs/datajud', async (req, res) => res.json(await queryDataJudProcess(req.body?.cnj_number)));
app.post('/api/packs/audit-site', async (req, res) => res.json(await auditLeadWebsite(req.body?.url)));
app.post('/api/packs/nutri', (req, res) => res.json(runNutriAssessment(req.body || {})));

// --- Static frontend ---
// Unknown API routes must never fall through to the SPA's HTML document.
// O roteador diferencia maiúscula: /API/... também tem de dar 404 em JSON, não a página.
const ehApi = (req) => /^\/api(\/|$)/i.test(req.path);
app.use((req, res, next) => (ehApi(req) ? res.status(404).json({ error: 'Rota de API não encontrada. Reinicie o servidor do ZapFlow e atualize a página.' }) : next()));
app.use((error, req, res, next) => {
  if (!ehApi(req)) return next(error);
  console.error('[ZapFlow API]', error.message);
  res.status(error.status || 500).json({ error: error.status === 400 ? 'Dados inválidos na solicitação.' : 'Não foi possível salvar. Consulte o terminal do servidor.' });
});
if (fs.existsSync(DIST_DIR)) {
  app.use(manterUnidade(express.static(DIST_DIR)));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}
// Último tratador do app inteiro: erro fora da API (URL malformada, página) nunca devolve a
// pilha do Express com o caminho da instalação, mesmo sem NODE_ENV=production.
app.use((error, _req, res, _next) => {
  const status = Number(error?.status || error?.statusCode) || 500;
  if (status >= 500) console.error('[ZapFlow]', error?.message || error);
  if (res.headersSent) return res.end();
  res.status(status >= 400 && status < 600 ? status : 500).type('text/plain').send(status < 500 ? 'Requisição inválida.' : 'Erro no servidor.');
});

const HOST = process.env.HOST || '0.0.0.0';
fecharBoot();
const mainServer = app.listen(PORT, HOST, () => {
  console.log(`[ZapFlow OS] rodando em http://127.0.0.1:${PORT} (bind ${HOST})`);
  console.log(`[ZapFlow OS] MCP server em http://127.0.0.1:${PORT}/mcp`);
  // Depois de reiniciar (deploy, queda de energia), o WhatsApp por QR volta sozinho.
  // O número por QR é da unidade principal: a reconexão roda dentro dela.
  // Cada número por QR de cada unidade volta no próprio processo.
  if (process.env.NODE_ENV !== 'test') {
    let pollingSandbox = false;
    if (process.env.ZAPFLOW_CLARA_ASAAS_SANDBOX_TOKEN) schedulePeriodic(async () => {
      const unitId = process.env.ZAPFLOW_CLARA_HOMOLOGATION_UNIT;
      if (pollingSandbox || !unitId || !idsDasUnidadesAtivas().includes(unitId)) return;
      pollingSandbox = true;
      try { await naUnidade(unitId, pollClaraAsaasSandbox); }
      catch { console.warn('[Clara] Consulta Asaas Sandbox inconclusiva.'); }
      finally { pollingSandbox = false; }
    }, null, 60000);
    let recovering = false;
    schedulePeriodic(async () => {
      if (recovering) return;
      recovering = true;
      try {
        for (const unitId of idsDasUnidadesAtivas()) {
          await naUnidade(unitId, () => recoverDueAiTurns((text, contact, numeroId) =>
            sendWhatsAppText(contact.phone, text, { typing: false, numeroId })));
        }
      } catch (err) {
        console.error('[IA] falha na recuperação automática:', err?.message);
      } finally {
        recovering = false;
      }
    }, null, 10000);
    for (const unidadeId of idsDasUnidadesAtivas()) {
      try {
        retomarNumerosDaUnidade(unidadeId);
        runBackground(() => naUnidade(unidadeId, async () => {
          for (const approval of recoverInterruptedApprovals()) {
            await continueAfterHumanApproval(approval.id, (text, numeroId, sourceContactId) => {
              const contact = db.prepare('SELECT phone, wa_numero_id FROM contacts WHERE id = ?').get(sourceContactId || approval.contactId);
              if (!contact) return { sent: false, reason: 'Contato não encontrado.' };
              return sendWhatsAppText(contact.phone, text, { typing: false, numeroId:numeroId || contact.wa_numero_id });
            });
          }
        }));
      } catch (err) {
        console.error('[whatsapp] não reconectou os números da unidade', unidadeId, err?.message || err);
      }
    }
  }
});

// Aponte o proxy HTTPS público somente para esta porta opcional.
let collectorServer;
if (process.env.TRACKING_PUBLIC_PORT) {
  const collector = express();
  collector.disable('x-powered-by');
  collector.use(shutdownGate);
  collector.use((req, res, next) => {
    const read = req.method === 'GET' && (req.path === '/t/sdk.js' || /^\/r\/[a-zA-Z0-9_-]+$/.test(req.path));
    const collect = ['POST', 'OPTIONS'].includes(req.method) && req.path === '/t/collect';
    if (!read && !collect) return res.sendStatus(404);
    return next();
  });
  collector.use(express.json({ limit: '16kb',verify:captureTrackingBody }));
  collector.use((req, res) => req.body?.is_test ? res.sendStatus(403) : app(req, res));
  collector.use((error, _req, res, _next) => res.status(Number(error?.status) === 400 ? 400 : 500).type('text/plain').send('Requisição inválida.'));
  collectorServer = collector.listen(Number(process.env.TRACKING_PUBLIC_PORT), process.env.TRACKING_PUBLIC_HOST || '127.0.0.1');
}

installShutdown({ servers: [mainServer, ...(collectorServer ? [collectorServer] : [])], stopExternal: pararNumerosParaShutdown, closeDatabases: fecharBancosParaShutdown });
