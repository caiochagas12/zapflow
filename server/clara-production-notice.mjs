import { db, getSettingDaUnidade, uid, unidadeAtualId } from './db.mjs';
import { redeDb } from './rede.mjs';
import { alcanceNoModulo, pode, permissoesNaUnidade } from './permissoes.mjs';
import { criarAviso } from './avisos.mjs';
import { claraHomologationAllowed } from './clara-order-runtime.mjs';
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
  if (!criarAviso({chave:key,tipo:'clara_production_ready',titulo:'Pedido liberado para produção',texto:'Pedido #'+orderId+': sinal confirmado e arte aprovada. Confira o pedido na produção.',clienteId:order.contact_id,responsavelId:operator,somenteInterno:true})) return false;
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
