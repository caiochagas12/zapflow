import { db, getSettingDaUnidade, uid, unidadeAtualId, naUnidade, aoAbrirUnidade } from './db.mjs';
import { redeDb, podeAbrirUnidade } from './rede.mjs';
import { alcanceNoModulo, pode, permissoesNaUnidade } from './permissoes.mjs';
import { criarAviso, avisarPorWhatsApp } from './avisos.mjs';
import { deferBackground } from './shutdown.mjs';
import { claraHomologationAllowed, claraHomologationUnitSelected, isCancellationRequest } from './clara-order-runtime.mjs';
import { claraSignalConfirmed } from './clara-pix-homologation.mjs';
import { artworkTasks, assertProductionAssetsReady } from './order-assets.mjs';

export function recordClaraProductionNotice(orderId) {
  if (!claraHomologationAllowed() || getSettingDaUnidade('clara_pix_homologation_enabled', false) !== true) return false;
  const operator = getSettingDaUnidade('clara_production_operator_id');
  if (typeof operator !== 'string' || !operator) return false;
  const recipient = redeDb.prepare('SELECT u.id FROM auth_users u JOIN rede_avisos_whats p ON p.user_id=u.id WHERE u.id=? AND u.ativo=1 AND p.ativo=1 AND p.telefone<>?').get(operator,'');
  const permissions = permissoesNaUnidade(operator,unidadeAtualId());
  if (!recipient || !pode(permissions,'funil','ver') || alcanceNoModulo(permissions,'funil') !== 'unidade') return false;
  const order = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
  if (!order || order.customer_origin !== 'Homologação Clara' || !order.client_request_id?.startsWith('clara_') || !['recebido','preparo','aprovacao','fila_producao'].includes(order.op_stage)) return false;
  if(db.prepare("SELECT 1 FROM production_blockers WHERE order_id=? AND status='open' LIMIT 1").get(orderId))return false;
  const intent = db.prepare('SELECT * FROM clara_pix_intents WHERE order_id=?').get(orderId);
  if (!intent || !['PIX','CREDIT_CARD'].includes(intent.billing_type) || intent.provider_status === 'REVIEW') return false;
  const provider = getSettingDaUnidade('clara_pix_homologation_provider','simulated');
  if (!['simulated','asaas_sandbox'].includes(provider) || intent.provider !== provider) return false;
  const card = intent.billing_type === 'CREDIT_CARD';
  if (card && (provider !== 'asaas_sandbox' || getSettingDaUnidade('clara_card_homologation_enabled',false) !== true)) return false;
  const paid = intent.status === 'confirmed' && Boolean(intent.confirmed_at && intent.payment_reference);
  const captured = card && intent.status === 'pending' && Boolean(intent.captured_at && intent.provider_payment_id) && intent.provider_status === 'CONFIRMED';
  if ((!paid && !captured) || claraSignalConfirmed(orderId) !== true) return false;
  const entry = db.prepare("SELECT * FROM fin_entries WHERE id=? AND origin_type='order' AND origin_ref_id=? AND order_id=?").get(intent.entry_id,orderId,orderId);
  const total = Math.round(Number(order.total_amount)*100);
  if (!entry || !['pending','partial','paid','overdue'].includes(entry.status) || entry.currency !== 'BRL' || entry.refunded_cents !== 0 || entry.amount_cents-entry.discount_cents !== total || entry.paid_cents !== (paid ? intent.amount_cents : 0) || intent.total_cents !== total || intent.amount_cents !== Math.ceil(total/2) || order.deposit_required_cents !== intent.amount_cents || JSON.parse(order.payment_terms_json || '{}').kind !== 'upfront_50') return false;
  const contact = db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(order.contact_id);
  if (!contact) return false;
  if (Date.parse(contact.ai_paused_until) > Date.now()) {
    const note = db.prepare("SELECT rowid,meta_json FROM messages WHERE contact_id=? AND sender='note' ORDER BY rowid DESC LIMIT 1").get(order.contact_id);
    const meta = JSON.parse(note?.meta_json || '{}');
    if (meta.orderClosingHandoff !== true || meta.orderId !== orderId || db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND sender='client' AND rowid>? LIMIT 1").get(order.contact_id,note.rowid)) return false;
  }
  if (db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND created_at>=? AND json_extract(meta_json,'$.claraCancellationReview')=1").get(order.contact_id,intent.created_at)) return false;
  if (db.prepare('SELECT 1 FROM order_lines WHERE order_id=? AND cancelled_qty>0').get(orderId)) return false;
  try { assertProductionAssetsReady(orderId,'em_producao'); } catch (error) { if (error.statusCode === 409) return false; throw error; }
  const tasks = db.prepare(`SELECT t.status,a.id attachment FROM (${artworkTasks}) t LEFT JOIN artwork_versions v ON v.id=t.versionId LEFT JOIN order_attachments a ON a.id=v.attachment_id AND a.order_id=t.orderId WHERE t.orderId=?`).all(orderId);
  if (!tasks.length || tasks.some(t=>t.status!=='approved' || !t.attachment)) return false;
  const key = 'clara-production-ready:'+orderId;
  if (!criarAviso({chave:key,tipo:'clara_production_ready',titulo:'Pedido liberado para produção',texto:claraNoticeSummary(order)+'Sinal confirmado e arte aprovada. Confira o pedido na produção.',clienteId:order.contact_id,responsavelId:operator,somenteInterno:true})) return false;
  const notice = db.prepare('SELECT id FROM avisos WHERE chave=?').get(key);
  db.prepare('INSERT INTO avisos_whats(id,aviso_id,user_id,status,motivo,criado_em) VALUES(?,?,?,?,?,?)').run(uid('avw'),notice.id,operator,'simulado','Homologação isolada; nenhum WhatsApp enviado.',new Date().toISOString());
  return true;
}

export function recheckClaraProductionNotices(contactId) {
  if (!claraHomologationAllowed()) return 0;
  const orders = db.prepare("SELECT id FROM orders WHERE contact_id=? AND customer_origin='Homologação Clara' AND op_stage IN ('recebido','preparo','aprovacao','fila_producao')").all(contactId);
  if (!orders.length) return 0;
  db.exec('SAVEPOINT clara_production_notice_resume');
  try {
    let recorded = 0;
    for (const order of orders) if (recordClaraProductionNotice(order.id)) recorded++;
    db.exec('RELEASE clara_production_notice_resume');
    return recorded;
  } catch (error) {
    db.exec('ROLLBACK TO clara_production_notice_resume');
    db.exec('RELEASE clara_production_notice_resume');
    throw error;
  }
}

aoAbrirUnidade(()=>db.exec(`CREATE TABLE IF NOT EXISTS clara_operator_pix_receipts (
  payment_id TEXT PRIMARY KEY, order_id TEXT NOT NULL, operator_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK(amount_cents > 0)
)`));

export function authorizedOperatorPixReceipt(entry, paymentId, actor) {
  if (!entry || entry.origin_type!=='order' || !entry.order_id || !authorizedUser(actor,'financeiro','criar')) return false;
  const order=db.prepare("SELECT id FROM orders WHERE id=? AND customer_origin='WhatsApp' AND substr(client_request_id,1,6)='clara_'").get(entry.order_id);
  if (!order || claraHomologationUnitSelected())return false;
  const p=db.prepare("SELECT * FROM fin_entry_payments WHERE id=? AND entry_id=? AND kind='payment' AND method='pix' AND created_by=?").get(paymentId,entry.id,actor);
  if (!p || !Number.isSafeInteger(p.amount_cents) || p.amount_cents<=0)return false;
  return db.prepare('INSERT OR IGNORE INTO clara_operator_pix_receipts(payment_id,order_id,operator_id,amount_cents) VALUES(?,?,?,?)').run(p.id,order.id,actor,p.amount_cents).changes===1;
}

function authorizedUser(id, module, action) {
  const user=redeDb.prepare('SELECT id, ativo, dono FROM auth_users WHERE id=?').get(id);
  return user?.ativo===1 && podeAbrirUnidade(user,unidadeAtualId()) && pode(permissoesNaUnidade(id,unidadeAtualId()),module,action);
}

export function reviewedPixOrder(orderId) {
  if (claraHomologationUnitSelected()) return undefined;
  const order=db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
  if (!order || order.customer_origin!=='WhatsApp' || !order.client_request_id?.startsWith('clara_')) return undefined;
  const summaryId=order.client_request_id.slice('clara_'.length);
  const decision=db.prepare(`SELECT rowid FROM messages WHERE contact_id=? AND sender='note'
    AND json_extract(meta_json,'$.claraOrderReview.summaryId')=?
    AND json_extract(meta_json,'$.claraOrderDecision.orderId')=?
    AND json_extract(meta_json,'$.claraOrderDecision.action')='approve' LIMIT 1`).get(order.contact_id,summaryId,orderId);
  const summary=db.prepare("SELECT body,meta_json FROM messages WHERE id=? AND contact_id=? AND sender='ai'").get(summaryId,order.contact_id);
  const meta=JSON.parse(summary?.meta_json||'{}'), quote=meta.claraQuote;
  if (decision && quote && !quote.homologation && quote.payment!=='PIX') return undefined;
  if (!decision || !quote || meta.sent!==true || meta.ambiguous || meta.simulated || quote.homologation || quote.payment!=='PIX' || quote.text!==summary.body || quote.logistics!=='retirada' || quote.items?.length!==1 || order.logistics_state!=='retirada') return null;
  const item=quote.items[0], total=Math.round(Number(order.total_amount)*100), deposit=Math.ceil(total/2);
  const lines=db.prepare('SELECT * FROM order_lines WHERE order_id=?').all(orderId);
  if (!Number.isSafeInteger(total) || total<=0 || quote.totalCents!==total || order.deposit_required_cents!==deposit || JSON.parse(order.payment_terms_json||'{}').kind!=='upfront_50' || lines.length!==1) return null;
  const line=lines[0];
  if (line.cancelled_qty!==0 || line.product_id!==item.product_id || (line.variant_id||null)!==(item.variant_id||null) || line.ordered_qty!==item.quantity || line.unit_price_cents!==item.unit_price_cents) return null;
  if (db.prepare('SELECT 1 FROM clara_pix_intents WHERE order_id=?').get(orderId)) return null;
  if (db.prepare(`SELECT 1 FROM messages WHERE contact_id=? AND rowid>? AND sender='note' AND
    (json_extract(meta_json,'$.claraCancellationReview')=1 OR json_extract(meta_json,'$.pilotCommercialReview')=1 OR json_extract(meta_json,'$.scopeReview')=1 OR json_extract(meta_json,'$.securityBlocked')=1 OR json_extract(meta_json,'$.claraReview')=1) LIMIT 1`).get(order.contact_id,decision.rowid)) return null;
  if (db.prepare("SELECT body,meta_json FROM messages WHERE contact_id=? AND rowid>? AND sender='client'").all(order.contact_id,decision.rowid).some(m=>isCancellationRequest(m.body)||JSON.parse(m.meta_json||'{}').securityBlocked===true))return null;
  return {order,deposit,numeroId:quote.pilotNumeroId,line,total};
}

function reviewedPixSignal(orderId) {
  const state=reviewedPixOrder(orderId);
  if (!state) return state;
  const {order,deposit,total}=state;
  const entry=db.prepare("SELECT * FROM fin_entries WHERE origin_type='order' AND origin_ref_id=? AND order_id=?").get(orderId,orderId);
  if (!entry || entry.currency!=='BRL' || !['partial','paid','overdue'].includes(entry.status) || entry.refunded_cents!==0 || entry.amount_cents-entry.discount_cents!==total || entry.paid_cents<deposit) return null;
  const payments=db.prepare('SELECT id,kind,amount_cents,method,created_by FROM fin_entry_payments WHERE entry_id=?').all(entry.id);
  if (payments.some(p=>p.kind!=='payment' || !Number.isSafeInteger(p.amount_cents) || p.amount_cents<=0) || payments.reduce((sum,p)=>sum+p.amount_cents,0)!==entry.paid_cents) return null;
  const confirmed=db.prepare('SELECT payment_id,operator_id,amount_cents FROM clara_operator_pix_receipts WHERE order_id=?').all(orderId);
  const pix=payments.filter(p=>p.method==='pix' && confirmed.some(c=>c.payment_id===p.id && c.operator_id===p.created_by && c.amount_cents===p.amount_cents)).reduce((sum,p)=>sum+p.amount_cents,0);
  if (pix<deposit) return null;
  return state;
}

export function reviewedClaraPixSignalState(orderId) {
  const state=reviewedPixSignal(orderId);
  return state===undefined ? null : Boolean(state);
}

function commercialNoticeScope(state) {
  if (!state || !['recebido','preparo','aprovacao','fila_producao'].includes(state.order.op_stage)) return null;
  const operator=getSettingDaUnidade('clara_production_operator_id');
  if (typeof operator!=='string' || !operator || !authorizedUser(operator,'funil','ver') || alcanceNoModulo(permissoesNaUnidade(operator,unidadeAtualId()),'funil')!=='unidade') return null;
  return {...state,operator};
}

const brl=cents=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents/100);

// Human-readable copy only. Technical identifiers stay in notice keys/metadata.
export function claraNoticeSummary(order, line=null, total=Math.round(Number(order.total_amount)*100)) {
  const name=String(order.customer_name||'').trim().replace(/\s+/g,' ');
  const customer=name && /^[\p{L}][\p{L} .'-]{0,79}$/u.test(name) ? 'Cliente: '+name+'. ' : '';
  const product=String(line?.item_name||order.item_name||'Pedido').replace(/\s+/g,' ').slice(0,160);
  return customer+(line?.ordered_qty??order.quantity)+' \u00d7 '+product+'. Total '+brl(total)+'. ';
}


function commercialNoticeText(ready,received,requestOutcome=null) {
  const {order,line,total,deposit}=ready;
  const prefix=received?'Sinal confirmado: ':requestOutcome==='sent'?'Solicitação Pix enviada; sinal pendente: ':requestOutcome==='unconfirmed'?'Envio Pix não confirmado; sinal pendente: ':'Sinal pendente: ';
  return (claraNoticeSummary(order,line,total)+prefix+brl(deposit)+'. Retirada. '+(received?'Confira os detalhes no CRM.':'A arte está pronta para produção? Confira a arte e o briefing no CRM antes de solicitar o sinal.')).slice(0,600);
}

function dispatchCommercialNotice({id,titulo,texto,chave,ready,evaluate}) {
  const {operator,order,numeroId}=ready, unidade=unidadeAtualId();
  deferBackground(()=>naUnidade(unidade,()=>avisarPorWhatsApp({id,titulo,texto,responsavelId:operator,unidade,somenteResponsavel:true,numeroId,validarEnvio:()=>Boolean(getSettingDaUnidade('clara_production_whatsapp_enabled',false)===true && numeroId && db.prepare('SELECT 1 FROM wa_numeros WHERE id=? AND ativo=1').get(numeroId) && db.prepare('SELECT 1 FROM avisos WHERE id=? AND chave=? AND responsavel_id=? AND texto=?').get(id,chave,operator,texto) && commercialNoticeScope(evaluate(order.id))?.operator===operator)})));
}

function recordCommercialNotice(orderId, event, evaluate, deferDispatch=false) {
  const ready=commercialNoticeScope(evaluate(orderId));
  if (!ready)return false;
  const {operator,order}=ready;
  const received=event==='clara-signal-received';
  const chave=event+':'+orderId;
  const titulo=received?'Sinal recebido':'Pedido registrado';
  const texto=commercialNoticeText(ready,received);
  if (!criarAviso({chave,tipo:received?'clara_signal_received':'clara_order_registered',titulo,texto,clienteId:order.contact_id,responsavelId:operator,somenteInterno:true}))return false;
  if(!deferDispatch){
    const id=db.prepare('SELECT id FROM avisos WHERE chave=?').get(chave).id;
    dispatchCommercialNotice({id,titulo,texto,chave,ready,evaluate});
  }
  return true;
}

export function recordClaraOrderRegisteredNotice(orderId, paymentRequestPending=false) {
  return recordCommercialNotice(orderId,'clara-order-registered',reviewedPixOrder,paymentRequestPending===true);
}

export function finalizeClaraOrderRegisteredNotice(orderId) {
  const ready=commercialNoticeScope(reviewedPixOrder(orderId));
  if(!ready)return false;
  const {operator,order,numeroId}=ready;
  const request=db.prepare("SELECT status,message_id FROM clara_private_pix_requests WHERE order_id=? AND contact_id=? AND numero_id=? AND status IN ('sent','uncertain','blocked')").get(orderId,order.contact_id,numeroId);
  if(!request)return false;
  const sent=request.status==='sent'&&Boolean(db.prepare("SELECT 1 FROM messages WHERE id=? AND contact_id=? AND sender='ai' AND json_extract(meta_json,'$.claraPaymentRequest')=1 AND json_extract(meta_json,'$.orderId')=? AND json_extract(meta_json,'$.numeroId')=? AND json_extract(meta_json,'$.sent')=1 AND COALESCE(json_extract(meta_json,'$.ambiguous'),0)=0 AND length(json_extract(meta_json,'$.waId'))>0").get(request.message_id,order.contact_id,orderId,numeroId));
  const chave='clara-order-registered:'+orderId,titulo='Pedido registrado',texto=commercialNoticeText(ready,false,sent?'sent':'unconfirmed');
  const pending=commercialNoticeText(ready,false);
  const row=db.prepare('SELECT id FROM avisos WHERE chave=? AND responsavel_id=? AND texto=?').get(chave,operator,pending);
  if(!row||db.prepare('UPDATE avisos SET texto=? WHERE id=? AND responsavel_id=? AND texto=?').run(texto,row.id,operator,pending).changes!==1)return false;
  dispatchCommercialNotice({id:row.id,titulo,texto,chave,ready,evaluate:reviewedPixOrder});
  return true;
}
export function recordClaraSignalReceivedNotice(orderId) {
  return recordCommercialNotice(orderId,'clara-signal-received',reviewedPixSignal);
}
function reviewedPixReady(orderId) {
  const state=reviewedPixSignal(orderId);
  if (!state || !['recebido','preparo','aprovacao','fila_producao'].includes(state.order.op_stage)) return null;
  const operator=getSettingDaUnidade('clara_production_operator_id');
  if (typeof operator!=='string' || !operator || !authorizedUser(operator,'funil','ver') || alcanceNoModulo(permissoesNaUnidade(operator,unidadeAtualId()),'funil')!=='unidade') return null;
  const {order,deposit,numeroId}=state;
  if(db.prepare("SELECT 1 FROM production_blockers WHERE order_id=? AND status='open' LIMIT 1").get(orderId))return null;
  try { assertProductionAssetsReady(orderId,'em_producao'); } catch(error){ if(error.statusCode===409)return null;throw error; }
  const tasks=db.prepare(`SELECT t.status,a.id attachment FROM (${artworkTasks}) t LEFT JOIN artwork_versions v ON v.id=t.versionId LEFT JOIN order_attachments a ON a.id=v.attachment_id AND a.order_id=t.orderId WHERE t.orderId=?`).all(orderId);
  if (!tasks.length || tasks.some(t=>t.status!=='approved'||!t.attachment)) return null;
  return {operator,order,deposit,numeroId};
}

export function recordReviewedClaraProductionNotice(orderId) {
  const ready=reviewedPixReady(orderId);
  if (!ready)return false;
  const {operator,order,numeroId}=ready, unidade=unidadeAtualId();
  const chave='clara-production-ready:'+orderId, titulo='Pedido liberado para produção', texto=claraNoticeSummary(order)+'Sinal confirmado e arte aprovada. Confira o pedido na produção.';
  if (!criarAviso({chave,tipo:'clara_production_ready',titulo,texto,clienteId:order.contact_id,responsavelId:operator,somenteInterno:true}))return false;
  const id=db.prepare('SELECT id FROM avisos WHERE chave=?').get(chave).id;
  deferBackground(()=>naUnidade(unidade,()=>avisarPorWhatsApp({id,titulo,texto,responsavelId:operator,unidade,somenteResponsavel:true,numeroId,validarEnvio:()=>Boolean(getSettingDaUnidade('clara_production_whatsapp_enabled',false)===true && numeroId && db.prepare('SELECT 1 FROM wa_numeros WHERE id=? AND ativo=1').get(numeroId) && db.prepare('SELECT 1 FROM avisos WHERE id=? AND chave=?').get(id,chave) && reviewedPixReady(orderId)?.operator===operator)})));
  return true;
}