import { aoAbrirUnidade, db, getSettingDaUnidade, uid, localDate } from './db.mjs';
import { ehDono } from './rede.mjs';
import { claraHomologationAllowed } from './clara-order-runtime.mjs';
import { createFinancialEntry, registerEntryPayment } from './finance-v3.mjs';
import { criarAviso } from './avisos.mjs';
import { approvedClaraArtwork } from './order-assets.mjs';
import {queueClaraPaidOrder} from './clara-paid-queue.mjs';
import { generateHomologationPixCharge } from './pix.mjs';
import { recordClaraProductionNotice, claraNoticeSummary } from './clara-production-notice.mjs';
import { asaasSandboxConfig, verifySandboxCustomer, createSandboxPayment, findSandboxPayment, getSandboxPayment, getSandboxPixQr, confirmSandboxPayment, checkedSandboxPayment } from './asaas-sandbox.mjs';

aoAbrirUnidade(() => {
  db.exec("CREATE TABLE IF NOT EXISTS clara_pix_intents (" +
    "order_id TEXT PRIMARY KEY, entry_id TEXT NOT NULL, reference TEXT NOT NULL UNIQUE, " +
    "amount_cents INTEGER NOT NULL CHECK(amount_cents > 0), total_cents INTEGER NOT NULL, " +
    "deadline_hours INTEGER NOT NULL CHECK(deadline_hours > 0), status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed')), " +
    "created_at TEXT NOT NULL, confirmed_at TEXT, payment_reference TEXT UNIQUE, confirmed_by TEXT)");
  const existing = new Set(db.prepare('PRAGMA table_info(clara_pix_intents)').all().map(c => c.name));
  for (const [name,type] of Object.entries({
    provider: "TEXT NOT NULL DEFAULT 'simulated'", provider_customer: 'TEXT', provider_payment_id: 'TEXT',
    billing_type: "TEXT NOT NULL DEFAULT 'PIX'", captured_at: 'TEXT', settled_net_cents: 'INTEGER', fee_entry_id: 'TEXT', provider_status: 'TEXT', provider_create_attempted_at: 'TEXT', provider_confirm_attempted_at: 'TEXT', last_checked_at: 'TEXT'
  })) if (!existing.has(name)) db.exec('ALTER TABLE clara_pix_intents ADD COLUMN ' + name + ' ' + type);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS clara_pix_provider_payment ON clara_pix_intents(provider,provider_payment_id) WHERE provider_payment_id IS NOT NULL');
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS clara_card_fee_origin ON fin_entries(origin_ref_id) WHERE origin_type='asaas_card_fee' AND origin_ref_id IS NOT NULL");
});

export function claraPixEnabled() {
  return claraHomologationAllowed() && getSettingDaUnidade('clara_pix_homologation_enabled', false) === true;
}

export function claraPixRequestAllowed(req) {
  return req.authType === 'session' && ehDono(req.authUser) && req.contextoUnidade?.origem === 'explicita' && claraPixEnabled();
}

const cardEnabled = () => claraPixEnabled() && getSettingDaUnidade('clara_card_homologation_enabled', false) === true && providerMode() === 'asaas_sandbox';
const providerMode = () => getSettingDaUnidade('clara_pix_homologation_provider','simulated') === 'asaas_sandbox' ? 'asaas_sandbox' : 'simulated';
const fail = (message, statusCode = 409) => { throw Object.assign(new Error(message), { statusCode }); };
const money = cents => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const nowISO = () => new Date().toISOString();
function intentFor(orderId) {
  return db.prepare('SELECT * FROM clara_pix_intents WHERE order_id=?').get(orderId);
}
function view(intent) {
  if (!intent) return null;
  const result = { billingType: intent.billing_type, capturedAt: intent.captured_at, provider: intent.provider, reference: intent.reference, status: intent.status, amountCents: intent.amount_cents, confirmedAt: intent.confirmed_at, deadlineHours: intent.deadline_hours };
  if (intent.billing_type === 'PIX') result.artworkPending = intent.status === 'pending' && !approvedClaraArtwork(intent.order_id);
  if (intent.billing_type === 'CREDIT_CARD') Object.assign(result, {
    netReceivedCents: intent.settled_net_cents, feeCents: intent.settled_net_cents === null ? null : intent.amount_cents - intent.settled_net_cents
  });
  if (intent.provider === 'asaas_sandbox') Object.assign(result, {
    providerStatus: intent.provider_status || 'NOT_CREATED', providerPaymentId: intent.provider_payment_id,
    createAttempted: Boolean(intent.provider_create_attempted_at), confirmAttempted: Boolean(intent.provider_confirm_attempted_at),
    configured: providerMode() === 'asaas_sandbox' && Boolean(asaasSandboxConfig()) && (intent.billing_type !== 'CREDIT_CARD' || cardEnabled())
  });
  return result;
}

function originalOrder(orderId, captured = false) {
  const order = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
  if (!order || order.customer_origin !== 'Homologação Clara' || !order.client_request_id?.startsWith('clara_') || (captured ? order.op_stage === 'cancelado' : !['recebido','preparo','aprovacao','fila_producao'].includes(order.op_stage))) fail('Pedido de homologação indisponível ou já alterado.');
  const entry = db.prepare("SELECT * FROM fin_entries WHERE origin_type='order' AND origin_ref_id=? AND order_id=?").get(orderId, orderId);
  const total = Math.round(Number(order.total_amount) * 100);
  const deposit = Number(order.deposit_required_cents);
  if (!entry || entry.status !== 'pending' || entry.currency !== 'BRL' || entry.paid_cents !== 0 || entry.refunded_cents !== 0 ||
      entry.amount_cents - entry.discount_cents !== total || !Number.isSafeInteger(total) ||
      !Number.isSafeInteger(deposit) || deposit <= 0 || deposit !== Math.ceil(total / 2) ||
      JSON.parse(order.payment_terms_json || '{}').kind !== 'upfront_50') fail('Valores ou estado financeiro divergentes; revisão humana necessária.');
  return { order, entry, total, deposit };
}

function assertPendingArtwork(intent) {
  if (intent.billing_type === 'PIX' && intent.status === 'pending' && !approvedClaraArtwork(intent.order_id)) fail('Aprovação humana da arte vigente é obrigatória antes de solicitar o Pix.');
}

function assertIntentOriginal(intent) {
  assertPendingArtwork(intent);
  const data = originalOrder(intent.order_id, Boolean(intent.captured_at));
  if (data.entry.id !== intent.entry_id || data.total !== intent.total_cents || data.deposit !== intent.amount_cents) fail('Condições do pedido divergentes; revisão humana necessária.');
  if (db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND created_at>=? AND json_extract(meta_json,'$.claraCancellationReview')=1").get(data.order.contact_id, intent.created_at)) fail('Cancelamento em revisão humana.');
  return data;
}

export function createClaraPixIntent(orderId, deadlineHours, now, billingType = 'PIX') {
  if (!claraPixEnabled() || (billingType !== 'PIX' && (billingType !== 'CREDIT_CARD' || !cardEnabled()))) return null;
  const existing = intentFor(orderId);
  if (existing) return view(existing);
  const { entry, total, deposit } = originalOrder(orderId);
  if (!Number.isSafeInteger(deadlineHours) || deadlineHours <= 0) fail('Prazo não confirmado.');
  const provider = providerMode();
  const reference = uid(billingType === 'CREDIT_CARD' ? 'cardasaas' : provider === 'asaas_sandbox' ? 'pixasaas' : 'pixsim');
  db.prepare('INSERT INTO clara_pix_intents(order_id,entry_id,reference,amount_cents,total_cents,deadline_hours,created_at,provider,billing_type) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(orderId, entry.id, reference, deposit, total, deadlineHours, now, provider,billingType);
  return view(intentFor(orderId));
}

export function readClaraPixIntent(orderId) {
  return claraPixEnabled() ? view(intentFor(orderId)) : null;
}

export function claraPixRequestText(orderId) {
  const intent = readClaraPixIntent(orderId);
  if (!intent) return '';
  if (intent.billingType === 'CREDIT_CARD') return 'Sinal no cartão de crédito de ' + money(intent.amountCents) + ' aguardando link de pagamento. Não envie dados de cartão pela conversa.';
  return intent.status==='pending' && !intent.artworkPending ? 'Sinal Pix de ' + money(intent.amountCents) + ' aguardando pagamento.' : '';
}

// Local homologation only. Explicit artwork approval persists before this note;
// the intent is bookkeeping and no provider or transport is invoked here.
export function recordClaraHomologationPixRequest(orderId) {
  if (!claraPixEnabled()) return false;
  const intent=intentFor(orderId);
  if (!intent||intent.billing_type!=='PIX'||intent.status!=='pending'||intent.provider!==providerMode()) return false;
  let state;
  try { state=assertIntentOriginal(intent); } catch { return false; }
  if (db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraHomologationPixRequest')=1 AND json_extract(meta_json,'$.orderId')=?").get(state.order.contact_id,orderId)) return false;
  const text=claraPixRequestText(orderId);
  if (!text) return false;
  const now=nowISO();
  const insert=db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'ai','Clara',?,?,?)");
  const local=intent.provider==='simulated';
  const pix=local?generateHomologationPixCharge(intent.amount_cents/100):null;
  const qrId=uid('msg');
  insert.run(qrId,state.order.contact_id,local?'Arte aprovada! Para iniciar a produção, o sinal de 50% é de '+money(intent.amount_cents)+'. QR de TESTE, não pagar. O código Pix segue em mensagem separada.':text,JSON.stringify({simulated:true,claraHomologationReply:true,claraHomologationPixRequest:true,orderId,...(pix?{pix}:{})}),now);
  if(pix)insert.run(uid('msg'),state.order.contact_id,pix.brCode,JSON.stringify({simulated:true,claraHomologationReply:true,claraHomologationPixCopy:true,qrMessageId:qrId,orderId}),now);
  db.prepare('UPDATE contacts SET last_message_at=? WHERE id=?').run(now,state.order.contact_id);
  return true;
}

function reconcileCardFee(intent, netCents, actor) {
  const feeCents=intent.amount_cents-netCents;
  if (intent.billing_type !== 'CREDIT_CARD' || intent.provider !== 'asaas_sandbox' || intent.status !== 'confirmed' ||
      intent.payment_reference !== 'asaas_sandbox:'+intent.provider_payment_id ||
      !Number.isSafeInteger(netCents) || netCents <= 0 || feeCents < 0 ||
      (intent.settled_net_cents !== null && intent.settled_net_cents !== netCents)) fail('Taxa do cartão divergente; revisão humana necessária.');
  const order=db.prepare('SELECT * FROM orders WHERE id=?').get(intent.order_id);
  const entry=db.prepare("SELECT * FROM fin_entries WHERE id=? AND order_id=? AND origin_type='order' AND origin_ref_id=?").get(intent.entry_id,intent.order_id,intent.order_id);
  const receipts=db.prepare("SELECT * FROM fin_entry_payments WHERE entry_id=? AND kind='payment' AND note=?").all(intent.entry_id,'[TESTE] Asaas Sandbox: '+intent.payment_reference);
  const payment=receipts[0];
  if (!order || order.customer_origin !== 'Homologação Clara' || !order.client_request_id?.startsWith('clara_') ||
      !entry || entry.currency !== 'BRL' || !['partial','paid'].includes(entry.status) || entry.refunded_cents!==0 || entry.fee_cents!==0 ||
      entry.amount_cents-entry.discount_cents!==intent.total_cents || Number(order.deposit_required_cents)!==intent.amount_cents ||
      receipts.length!==1 || payment.amount_cents!==intent.amount_cents || payment.method!=='credito' || payment.paid_at!==intent.confirmed_at ||
      !payment.account_id || payment.account_id!==entry.account_id || !payment.created_by.startsWith('clara-pix-asaas_sandbox:') ||
      entry.paid_cents<intent.amount_cents) fail('Recebimento original do cartão divergente; revisão humana necessária.');
  const fees=db.prepare("SELECT * FROM fin_entries WHERE origin_type='asaas_card_fee' AND origin_ref_id=?").all(intent.reference);
  if (intent.settled_net_cents !== null) {
    if (feeCents===0 ? fees.length!==0 || intent.fee_entry_id!==null :
        fees.length!==1 || fees[0].id!==intent.fee_entry_id || fees[0].status!=='paid' || fees[0].entry_type!=='expense' ||
        fees[0].amount_cents!==feeCents || fees[0].paid_cents!==feeCents || fees[0].refunded_cents!==0 ||
        fees[0].account_id!==payment.account_id || fees[0].paid_at!==payment.paid_at) fail('Lançamento de taxa divergente; revisão humana necessária.');
    return;
  }
  if (fees.length || intent.fee_entry_id!==null || entry.paid_cents!==intent.amount_cents) fail('Taxa ou baixa anterior divergente; revisão humana necessária.');
  let feeEntryId=null;
  if (feeCents>0) {
    const date=localDate(new Date(payment.paid_at));
    const result=createFinancialEntry({entry_type:'expense',title:'[TESTE] Taxa cartão Asaas',
      description:'Taxa retida no sinal do pedido #'+order.id+' (referência '+intent.reference+')',
      category_name:'Taxas de pagamento',cost_type:'variable',account_id:payment.account_id,contact_id:order.contact_id,
      origin_type:'asaas_card_fee',origin_ref_id:intent.reference,amount_cents:feeCents,status:'paid',
      competence_date:date,due_date:date,paid_at:payment.paid_at,method:'credito',reconciled:true}, {actor:'clara-card-fee:'+actor});
    if (result.entries.length!==1 || result.deduplicated) fail('Lançamento de taxa divergente.');
    feeEntryId=result.entries[0].id;
  }
  db.prepare('UPDATE clara_pix_intents SET settled_net_cents=?,fee_entry_id=? WHERE order_id=?').run(netCents,feeEntryId,order.id);
}

function settleIntent(event, actor) {
  if (!claraPixEnabled() || providerMode() !== event.provider) fail('Pix de homologação desativado ou modo divergente.', 403);
  db.exec('BEGIN IMMEDIATE');
  try {
    const intent = db.prepare('SELECT * FROM clara_pix_intents WHERE reference=?').get(event.reference);
    if (!intent) fail('Cobrança não encontrada.', 404);
    if (intent.provider !== event.provider) fail('Provedor de pagamento divergente.');
    if (!Number.isSafeInteger(event.amountCents) || event.amountCents !== intent.amount_cents) fail('Valor divergente da cobrança.');
    if (intent.status === 'confirmed') {
      if (intent.payment_reference !== event.paymentReference) fail('Referência de pagamento divergente.');
      db.exec('COMMIT');
      return view(intent);
    }
    const { order, entry, total, deposit } = assertIntentOriginal(intent);
    const now = nowISO();
    const source = event.provider === 'asaas_sandbox' ? 'Asaas Sandbox' : 'Pix simulado';
    const card = intent.billing_type === 'CREDIT_CARD';
    registerEntryPayment(entry.id, { amount_cents: deposit, method: card ? 'credito' : 'pix', paid_at: now, note: '[TESTE] ' + source + ': ' + event.paymentReference, actor: 'clara-pix-' + event.provider + ':' + actor });
    db.prepare("UPDATE clara_pix_intents SET status='confirmed',confirmed_at=?,payment_reference=?,confirmed_by=?,captured_at=CASE WHEN billing_type='CREDIT_CARD' THEN COALESCE(captured_at,?) ELSE captured_at END WHERE order_id=?")
      .run(now, event.paymentReference, actor, now, order.id);
    if (card) reconcileCardFee(intentFor(order.id),event.netCents,actor);
    const queued=!card&&intent.provider==='simulated'&&queueClaraPaidOrder(order.id,actor,{simulated:true});
    const notice = criarAviso({ chave: 'clara-pix-sinal:' + order.id, tipo: 'sinal_recebido', titulo: '[TESTE] Sinal recebido',
      texto: claraNoticeSummary(order)+'Sinal de 50% confirmado. Pagamento liberado para produção; respeite a aprovação da arte. Prazo mínimo: ' + intent.deadline_hours + 'h a partir ' + (card ? 'da aprovação no cartão.' : 'do sinal.'),
      clienteId: order.contact_id, responsavelId: order.responsible_id, somenteInterno: true });
    if (!notice) fail('Aviso de recebimento divergente.');
    db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'ai','Clara',?,?,?)")
      .run(uid('msg'), order.contact_id, 'Sinal ' + (card ? 'no cartão de crédito' : 'Pix') + ' de ' + money(deposit) + ' confirmado. Restam ' + money(total - deposit) + '. O prazo mínimo de ' + intent.deadline_hours + 'h começa ' + (card ? 'na aprovação do cartão.' : 'no recebimento do sinal.') + (queued ? ' Seu pedido está na fila de produção.' : ''),
        JSON.stringify({ simulated: true, claraHomologationReply: true, claraPixConfirmation: true, orderId: order.id, reference: intent.reference, provider: event.provider }), now);
    db.prepare('UPDATE contacts SET last_message_at=? WHERE id=?').run(now, order.contact_id);
    recordClaraProductionNotice(order.id);
    const result = view(intentFor(order.id));
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function applyVerifiedClaraPixConfirmation(event, actor) {
  if (!claraPixEnabled()) fail('Pix de homologação desativado.', 403);
  if (event?.provider !== 'simulated' || event.status !== 'confirmed' || event.currency !== 'BRL' ||
      typeof event.reference !== 'string' || event.paymentReference !== 'simulated:' + event.reference) fail('Confirmação simulada inválida.');
  const intent = db.prepare('SELECT provider FROM clara_pix_intents WHERE reference=?').get(event.reference);
  if (intent && intent.provider !== 'simulated') fail('Cobrança não pertence ao simulador local.');
  return settleIntent(event, actor);
}

export function confirmClaraPixSimulation(orderId, actor) {
  if (!claraPixEnabled()) fail('Pix de homologação desativado.', 403);
  const intent = intentFor(orderId);
  if (!intent) fail('Cobrança não encontrada.', 404);
  if (intent.provider !== 'simulated') fail('Cobrança não pertence ao simulador local.');
  return applyVerifiedClaraPixConfirmation({ provider: 'simulated', reference: intent.reference,
    paymentReference: 'simulated:' + intent.reference, currency: 'BRL', status: 'confirmed', amountCents: intent.amount_cents }, actor);
}

function requireSandbox(orderId) {
  const config = asaasSandboxConfig();
  if (!claraPixEnabled() || providerMode() !== 'asaas_sandbox' || !config) fail('Asaas Sandbox não configurado ou desativado.', 403);
  const intent = intentFor(orderId);
  if (!intent) fail('Cobrança não encontrada.', 404);
  if (intent.provider !== 'asaas_sandbox') fail('Cobrança não pertence ao Asaas Sandbox.');
  assertPendingArtwork(intent);
  if (intent.billing_type === 'CREDIT_CARD' && !cardEnabled()) fail('Cartão Sandbox desativado.', 403);
  if (intent.provider_customer && intent.provider_customer !== config.customerId) fail('Cliente Sandbox divergente.');
  return { intent, config };
}

function markAsaasReview(orderId) {
  if (!claraPixEnabled() || providerMode() !== 'asaas_sandbox') return;
  const intent = intentFor(orderId);
  if (!intent || intent.provider !== 'asaas_sandbox' || (intent.status !== 'pending' && intent.billing_type !== 'CREDIT_CARD')) return;
  db.prepare("UPDATE clara_pix_intents SET provider_status='REVIEW',last_checked_at=? WHERE order_id=?").run(nowISO(),orderId);
  const order = db.prepare('SELECT contact_id,responsible_id,customer_name,item_name,quantity,total_amount FROM orders WHERE id=?').get(orderId);
  if (order) criarAviso({ chave: 'clara-asaas-review:' + orderId, tipo: 'sinal_revisao', titulo: '[TESTE] ' + (intent.billing_type === 'CREDIT_CARD' ? 'Cartão' : 'Pix') + ' Sandbox requer revisão', texto: claraNoticeSummary(order)+'Cobrança ou pagamento precisa de conferência humana. Nenhuma nova baixa automática foi registrada.', clienteId: order.contact_id, responsavelId: order.responsible_id, somenteInterno: true });
}

function captureCardIntent(intent,paymentId) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = intentFor(intent.order_id);
    if (current.status !== 'pending' || current.provider_status === 'REVIEW') fail('Cartão em revisão humana.');
    const {order,deposit} = assertIntentOriginal(current);
    const now = nowISO();
    db.prepare("UPDATE clara_pix_intents SET provider_payment_id=?,provider_status='CONFIRMED',captured_at=COALESCE(captured_at,?),last_checked_at=? WHERE order_id=?").run(paymentId,now,now,order.id);
    if (!current.captured_at) {
      const notice = criarAviso({chave:'clara-card-approved:'+order.id,tipo:'sinal_aprovado',titulo:'[TESTE] Cartão aprovado',
        texto:claraNoticeSummary(order)+'Sinal aprovado no cartão, aguardando liquidação. Pode iniciar produção após aprovação da arte. Prazo mínimo: '+current.deadline_hours+'h.',
        clienteId:order.contact_id,responsavelId:order.responsible_id,somenteInterno:true});
      if (!notice) fail('Aviso de cartão divergente.');
      db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'ai','Clara',?,?,?)")
        .run(uid('msg'),order.contact_id,'Sinal de '+money(deposit)+' aprovado no cartão. Prazo mínimo de '+current.deadline_hours+'h a partir da aprovação. Aguardando liquidação.',
          JSON.stringify({simulated:true,claraHomologationReply:true,claraCardApproval:true,orderId:order.id}),now);
      db.prepare('UPDATE contacts SET last_message_at=? WHERE id=?').run(now,order.contact_id);
    }
    recordClaraProductionNotice(order.id);
    const result=view(intentFor(order.id));
    db.exec('COMMIT');
    return result;
  } catch(error) { db.exec('ROLLBACK'); throw error; }
}

export function claraCardState(orderId) {
  const intent=intentFor(orderId);
  if (intent?.billing_type !== 'CREDIT_CARD') return {cardCaptured:false,cardReview:false};
  if (intent.provider_status === 'REVIEW') return {cardCaptured:false,cardReview:true};
  if (intent.status === 'confirmed') return {cardCaptured:false,cardReview:false};
  if (!cardEnabled() || (intent.captured_at && intent.provider_status !== 'CONFIRMED')) return {cardCaptured:false,cardReview:true};
  try { assertIntentOriginal(intent); return {cardCaptured:Boolean(intent.captured_at),cardReview:false}; }
  catch { return {cardCaptured:false,cardReview:true}; }
}

export function claraSignalConfirmed(orderId, card = claraCardState(orderId)) {
  const intent = intentFor(orderId);
  if (!intent) return null;
  if (card.cardReview) return false;
  if (card.cardCaptured) return Boolean(intent.provider_payment_id);
  const settledProvider = intent.provider === 'simulated'
    ? intent.billing_type === 'PIX' && intent.payment_reference === 'simulated:' + intent.reference
    : intent.provider === 'asaas_sandbox' && Boolean(intent.provider_payment_id)
      && intent.provider_status === 'RECEIVED' && intent.payment_reference === 'asaas_sandbox:' + intent.provider_payment_id;
  if (intent.status !== 'confirmed' || !intent.confirmed_at || !intent.confirmed_by || !settledProvider) return false;
  const order = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
  const entry = db.prepare("SELECT * FROM fin_entries WHERE id=? AND order_id=? AND origin_type='order' AND origin_ref_id=?").get(intent.entry_id,orderId,orderId);
  let terms = {}; try { terms = JSON.parse(order?.payment_terms_json || '{}'); } catch { return false; }
  if (!order || order.customer_origin !== 'Homologação Clara' || !order.client_request_id?.startsWith('clara_') ||
      !entry || !['partial','paid','overdue'].includes(entry.status) || entry.currency !== 'BRL' || entry.refunded_cents !== 0 ||
      Math.round(Number(order.total_amount)*100) !== intent.total_cents || entry.amount_cents-entry.discount_cents !== intent.total_cents ||
      terms?.kind !== 'upfront_50' || order.deposit_required_cents !== intent.amount_cents ||
      intent.amount_cents !== Math.ceil(intent.total_cents/2) || entry.paid_cents < intent.amount_cents) return false;
  if (db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND created_at>=? AND json_extract(meta_json,'$.claraCancellationReview')=1").get(order.contact_id,intent.created_at)) return false;
  const source = intent.provider === 'asaas_sandbox' ? 'Asaas Sandbox' : 'Pix simulado';
  const receipts = db.prepare("SELECT * FROM fin_entry_payments WHERE entry_id=? AND kind='payment' AND note=?")
    .all(intent.entry_id,'[TESTE] '+source+': '+intent.payment_reference);
  return receipts.length === 1 && receipts[0].amount_cents === intent.amount_cents &&
    receipts[0].method === (intent.billing_type === 'CREDIT_CARD' ? 'credito' : 'pix') &&
    receipts[0].paid_at === intent.confirmed_at && receipts[0].created_by === 'clara-pix-' + intent.provider + ':' + intent.confirmed_by;
}

const sandboxPending = new Set(['PENDING','OVERDUE','CONFIRMED']);

function acceptSandboxPayment(orderId, payment, actor) {
  const { intent, config } = requireSandbox(orderId);
  const card = intent.billing_type === 'CREDIT_CARD';
  if (card && intent.provider_status === 'REVIEW') fail('Cartão em revisão humana.');
  if (intent.status === 'confirmed' && !card) return view(intent);
  const checked = checkedSandboxPayment(payment, intent, config);
  if (card && (intent.status === 'confirmed' || intent.captured_at) && !['CONFIRMED','RECEIVED'].includes(checked.status)) fail('Status do cartão exige revisão humana.');
  if (card && intent.status === 'confirmed') {
    if (checked.status !== 'RECEIVED') fail('Liquidação do cartão divergente; revisão humana necessária.');
    db.exec('BEGIN IMMEDIATE');
    try {
      reconcileCardFee(intentFor(orderId),checked.netCents,actor);
      db.prepare("UPDATE clara_pix_intents SET provider_status='RECEIVED',last_checked_at=? WHERE order_id=?").run(nowISO(),orderId);
      const result=view(intentFor(orderId));
      db.exec('COMMIT');
      return result;
    } catch(error) {db.exec('ROLLBACK');throw error;}
  }
  if (card && checked.status === 'CONFIRMED') return captureCardIntent(intent,checked.id);
  if (card) assertIntentOriginal(intent);
  db.prepare('UPDATE clara_pix_intents SET provider_payment_id=?,provider_status=?,last_checked_at=? WHERE order_id=? AND status=?')
    .run(checked.id, sandboxPending.has(checked.status) || checked.status === 'RECEIVED' ? checked.status : 'REVIEW', nowISO(), orderId, 'pending');
  if (checked.status === 'RECEIVED') return settleIntent({ provider: 'asaas_sandbox', reference: intent.reference, paymentReference: 'asaas_sandbox:' + checked.id, amountCents: intent.amount_cents, netCents: checked.netCents }, actor);
  if (!sandboxPending.has(checked.status)) fail('Status do Asaas Sandbox exige revisão humana.');
  return { ...view(intentFor(orderId)), ...(checked.checkoutUrl ? {checkoutUrl:checked.checkoutUrl} : {}) };
}

export async function syncClaraAsaasSandbox(orderId, actor, { allowCreate = true } = {}) {
  let { intent, config } = requireSandbox(orderId);
  if (intent.status === 'confirmed' && intent.billing_type !== 'CREDIT_CARD') return view(intent);
  if (intent.provider_status === 'REVIEW') fail('Cobrança em revisão humana.');
  try {
    let payment;
    if (intent.provider_payment_id) {
      payment = await getSandboxPayment(config, intent.provider_payment_id);
    } else if (intent.provider_create_attempted_at) {
      payment = await findSandboxPayment(config, intent);
      if (!payment) fail('Criação anterior inconclusiva; cobrança ainda não localizada. Consulte novamente sem criar outra.');
      if (intent.billing_type === 'CREDIT_CARD') {
        const found = checkedSandboxPayment(payment,intent,config);
        db.prepare('UPDATE clara_pix_intents SET provider_payment_id=? WHERE order_id=?').run(found.id,orderId);
        payment = await getSandboxPayment(config,found.id);
      }
    } else {
      if (!allowCreate) return view(intent);
      assertIntentOriginal(intent);
      await verifySandboxCustomer(config);
      ({ intent, config } = requireSandbox(orderId));
      if (intent.status === 'confirmed') return view(intent);
      assertIntentOriginal(intent);
      const claimed = db.prepare("UPDATE clara_pix_intents SET provider_customer=?,provider_create_attempted_at=?,provider_status='CREATING' WHERE order_id=? AND status='pending' AND provider_create_attempted_at IS NULL")
        .run(config.customerId, nowISO(), orderId).changes;
      if (!claimed) fail('Criação em andamento ou já iniciada. Consulte a cobrança.');
      payment = await createSandboxPayment(config, intent, localDate());
      if (intent.billing_type === 'CREDIT_CARD') {
        const created = checkedSandboxPayment(payment,intent,config);
        db.prepare('UPDATE clara_pix_intents SET provider_payment_id=? WHERE order_id=?').run(created.id,orderId);
        payment = await getSandboxPayment(config,created.id);
      }
    }
    return acceptSandboxPayment(orderId, payment, actor);
  } catch (error) {
    const current = intentFor(orderId);
    if (current?.provider === 'asaas_sandbox' && (current.status === 'pending' || current.billing_type === 'CREDIT_CARD') && claraPixEnabled() && providerMode() === 'asaas_sandbox') {
      if (current.provider_payment_id && !error.temporary) markAsaasReview(orderId);
      else if (current.provider_create_attempted_at) db.prepare("UPDATE clara_pix_intents SET provider_status=?,last_checked_at=? WHERE order_id=? AND status='pending'")
        .run(current.provider_payment_id ? 'UNAVAILABLE' : 'RECOVERY',nowISO(),orderId);
    }
    throw error;
  }
}

export async function readClaraAsaasSandboxQr(orderId,actor) {
  const before = requireSandbox(orderId);
  if (before.intent.billing_type !== 'PIX' || before.intent.status !== 'pending' || before.intent.provider_status !== 'PENDING' ||
      !before.intent.provider_payment_id || before.intent.provider_confirm_attempted_at) fail('Gere uma cobrança pendente no Asaas Sandbox antes de consultar o QR.');
  assertIntentOriginal(before.intent);
  const fresh = await syncClaraAsaasSandbox(orderId,actor,{allowCreate:false});
  if (fresh.status !== 'pending' || fresh.providerStatus !== 'PENDING') fail('Cobrança Sandbox não está pendente para QR.');
  const current = requireSandbox(orderId);
  assertIntentOriginal(current.intent);
  if(current.intent.provider_confirm_attempted_at || current.intent.provider_payment_id !== before.intent.provider_payment_id) fail('Cobrança Sandbox alterada; consulte novamente.');
  const pixQr = await getSandboxPixQr(current.config,current.intent.provider_payment_id);
  const after = requireSandbox(orderId);
  if(after.intent.status !== 'pending' || after.intent.provider_status !== 'PENDING' || after.intent.provider_confirm_attempted_at ||
      after.intent.provider_payment_id !== current.intent.provider_payment_id || after.config.customerId !== current.config.customerId) fail('Cobrança Sandbox alterada; consulte novamente.');
  assertIntentOriginal(after.intent);
  return {claraPix:view(after.intent),pixQr};
}

export async function confirmClaraAsaasSandboxTest(orderId, actor) {
  const { intent } = requireSandbox(orderId);
  if (intent.billing_type !== 'PIX') fail('Use o link de cartão do Sandbox; confirmação Pix não se aplica.');
  if (intent.status === 'confirmed') return view(intent);
  if (!intent.provider_payment_id || intent.provider_status === 'REVIEW') fail('Gere e confira a cobrança Sandbox antes de confirmar.');
  const fresh = await syncClaraAsaasSandbox(orderId, actor, { allowCreate: false });
  if (fresh.status === 'confirmed') return fresh;
  if (fresh.providerStatus !== 'PENDING') fail('A cobrança não está pendente para confirmação de teste.');
  const { intent: current, config } = requireSandbox(orderId);
  assertIntentOriginal(current);
  if (!db.prepare("UPDATE clara_pix_intents SET provider_confirm_attempted_at=? WHERE order_id=? AND provider_confirm_attempted_at IS NULL AND status='pending'").run(nowISO(),orderId).changes) fail('Confirmação de teste já iniciada; apenas consulte o pagamento.');
  await confirmSandboxPayment(config, current.provider_payment_id);
  return syncClaraAsaasSandbox(orderId, actor, { allowCreate: false });
}

export async function pollClaraAsaasSandbox() {
  if (!claraPixEnabled() || providerMode() !== 'asaas_sandbox' || !asaasSandboxConfig()) return;
  const rows = db.prepare("SELECT order_id FROM clara_pix_intents WHERE provider='asaas_sandbox' AND (billing_type='PIX' OR ?=1) AND (status='pending' OR (billing_type='CREDIT_CARD' AND status='confirmed')) AND provider_payment_id IS NOT NULL AND provider_status IN ('PENDING','OVERDUE','CONFIRMED','RECEIVED','UNAVAILABLE') ORDER BY COALESCE(last_checked_at,created_at) LIMIT 3").all(cardEnabled()?1:0);
  for (const {order_id} of rows) {
    if (!claraPixEnabled() || providerMode() !== 'asaas_sandbox') return;
    if (intentFor(order_id).billing_type === 'CREDIT_CARD' && !cardEnabled()) continue;
    db.prepare('UPDATE clara_pix_intents SET last_checked_at=? WHERE order_id=?').run(nowISO(),order_id);
    try { await syncClaraAsaasSandbox(order_id,'sandbox-poll',{allowCreate:false}); } catch {}
  }
}

