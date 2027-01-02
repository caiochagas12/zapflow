import { db, getSettingDaUnidade, uid, unidadeAtualId } from './db.mjs';
import { redeDb, podeAbrirUnidade } from './rede.mjs';
import { alcanceNoModulo, pode, permissoesNaUnidade } from './permissoes.mjs';
import { criarAviso } from './avisos.mjs';
import { claraHomologationAllowed, claraHomologationUnitSelected } from './clara-order-runtime.mjs';

const brl = cents => new Intl.NumberFormat('pt-BR', { style:'currency', currency:'BRL' }).format(cents / 100);

function reviewNotice({ chave, tipo, titulo, contactId, quantity, product, totalCents, reviewText, simulated = true }) {
  if ((simulated ? !claraHomologationAllowed() : claraHomologationUnitSelected()) || !Number.isSafeInteger(quantity) || quantity <= 0 || !Number.isSafeInteger(totalCents) || totalCents <= 0 || typeof product !== 'string' || !product.trim()) return false;
  const operator = getSettingDaUnidade('clara_production_operator_id');
  const unit = unidadeAtualId();
  const user = operator && redeDb.prepare('SELECT id, ativo, dono FROM auth_users WHERE id=?').get(operator);
  if (user?.ativo !== 1 || !podeAbrirUnidade(user, unit)) return false;
  const permissions = permissoesNaUnidade(operator, unit);
  if (!pode(permissions, 'funil', 'ver') || alcanceNoModulo(permissions, 'funil') !== 'unidade' || permissions?.verValores === false) return false;
  const contact = db.prepare('SELECT name FROM contacts WHERE id=?').get(contactId);
  if (!contact) return false;
  const name = String(contact.name || '').trim().replace(/\s+/g,' ');
  const customer = name && /^[\p{L}][\p{L} .'-]{0,79}$/u.test(name) ? `Cliente: ${name}. ` : '';
  const texto = `${customer}${quantity} × ${product.replace(/\s+/g,' ').slice(0,160)}. Total ${brl(totalCents)}. ${reviewText}`;
  // The caller owns the order/review transaction. Never dispatch actual WhatsApp here.
  if (!criarAviso({ chave, tipo, titulo, texto, clienteId:contactId, responsavelId:operator, somenteInterno:true })) return false;
  const recipient = redeDb.prepare('SELECT 1 FROM rede_avisos_whats WHERE user_id=? AND ativo=1 AND telefone<>?').get(operator,'');
  if (simulated && recipient) {
    const notice = db.prepare('SELECT id FROM avisos WHERE chave=?').get(chave);
    db.prepare('INSERT INTO avisos_whats(id,aviso_id,user_id,status,motivo,criado_em) VALUES(?,?,?,?,?,?)')
      .run(uid('avw'),notice.id,operator,'simulado','Homologação isolada; nenhum WhatsApp enviado.',new Date().toISOString());
  }
  return true;
}

export function recordClaraLabReviewPendingNotice(contactId, review, quote) {
  if (!review?.homologation || !quote?.homologation || quote.items?.length !== 1) return false;
  return reviewNotice({ chave:'clara-order-review-pending:'+review.summaryId, tipo:'clara_order_review_pending', titulo:'[TESTE] Pedido aguardando revisão', contactId, quantity:quote.items[0].quantity, product:quote.name, totalCents:quote.totalCents,
    reviewText:quote.images?.length ? 'Confira a arte e o briefing na conversa antes de registrar. Nenhum sinal solicitado.' : 'Confira o briefing para criação da arte na conversa antes de registrar. Nenhum sinal solicitado.' });
}

export function recordClaraLabOrderRegisteredNotice(orderId) {
  if (!claraHomologationAllowed()) return false;
  const order=db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
  if (!order || order.customer_origin!=='Homologação Clara' || !order.client_request_id?.startsWith('clara_')) return false;
  const lines=db.prepare('SELECT * FROM order_lines WHERE order_id=?').all(orderId);
  if (lines.length !== 1) return false;
  return reviewNotice({ chave:'clara-order-registered:'+orderId, tipo:'clara_order_registered', titulo:'[TESTE] Pedido registrado', contactId:order.contact_id, quantity:lines[0].ordered_qty, product:lines[0].item_name, totalCents:Math.round(Number(order.total_amount)*100),
    reviewText:'Confira a arte e o briefing no CRM antes de solicitar o sinal. Nenhum sinal solicitado.' });
}

// Persist a real in-app bell only after the already validated private review boundary.
// Do not dispatch operator WhatsApp, even if its preferences are enabled.
export function recordClaraPrivateReviewPendingNotice(contactId, review) {
  if (claraHomologationUnitSelected() || !review?.privateSessionId || !review?.summaryId || !review?.confirmationId || !review?.numeroId) return false;
  const note=db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraOrderReview.summaryId')=? AND json_extract(meta_json,'$.claraOrderReview.privateSessionId')=? AND json_extract(meta_json,'$.claraOrderDecision') IS NULL").get(contactId,review.summaryId,review.privateSessionId);
  const summary=db.prepare("SELECT body,meta_json FROM messages WHERE id=? AND contact_id=? AND sender='ai'").get(review.summaryId,contactId);
  const confirmation=db.prepare("SELECT meta_json FROM messages WHERE id=? AND contact_id=? AND sender='client'").get(review.confirmationId,contactId);
  const sm=JSON.parse(summary?.meta_json||'{}'), cm=JSON.parse(confirmation?.meta_json||'{}'), quote=sm.claraQuote;
  if (!note || !quote || quote.homologation || quote.text!==summary.body || sm.sent!==true || sm.ambiguous || sm.simulated || cm.simulated || quote.privateSessionId!==review.privateSessionId || quote.pilotNumeroId!==review.numeroId || sm.isolatedReceptionSessionId!==review.privateSessionId || cm.numeroId!==review.numeroId || cm.isolatedReceptionSessionId!==review.privateSessionId || cm.isolatedReceptionReady!==true || quote.items?.length!==1) return false;
  return reviewNotice({ chave:'clara-order-review-pending:'+review.summaryId, tipo:'clara_order_review_pending', titulo:'Pedido aguardando revisão', contactId, quantity:quote.items[0].quantity, product:quote.name, totalCents:quote.totalCents,
    reviewText:quote.images?.length?'Confira a arte e o briefing na conversa antes de registrar. Nenhum sinal solicitado.':'Confira o briefing para criação da arte na conversa antes de registrar. Nenhum sinal solicitado.', simulated:false });
}
