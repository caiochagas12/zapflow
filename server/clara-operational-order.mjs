import { db, getSetting, uid, unidadeAtualId } from './db.mjs';
import { claraPilotMode, numberAutomationAllowed, privateCommercialReviewAuthority, invalidateReceptionGrant, updateReceptionSession } from './clara-pilot.mjs';
import { receptionAuthority } from './clara-pilot-authority.mjs';
import { isConfirmationReply, orderConfirmationData, orderPixDiscountCents, mugDeadlineHours, knownCardAcceptanceReply, configuredPixDiscount, paymentChoiceFromText, pickupAddressInquiry, customerRequestsDesignBrief } from './ai-order-checklist.mjs';
import { getProductDetailed, computeProductionCapacity } from './catalog-v3.mjs';
import { listOrderLines, normalizeOrderItems } from './order-lines.mjs';
import { persistOrder } from './persist-order.mjs';
import { attachOrderFile } from './order-assets.mjs';
import { dataUrlDaImagemSalva } from './media-storage.mjs';
import './operations-workspace.mjs';
import { claraAutonomousOrderAllowedInLab, claraHomologationAllowed, claraHomologationUnitSelected } from './clara-order-runtime.mjs';
import { createClaraPixIntent } from './clara-pix-homologation.mjs';

import { recordClaraOrderRegisteredNotice } from './clara-production-notice.mjs';
import { recordClaraLabOrderRegisteredNotice } from './clara-order-review-notice.mjs';
export { claraPixRequestText } from './clara-pix-homologation.mjs';

const normalize = value => String(value || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

export function logisticsChoiceFromText(raw) {
  raw = String(raw || '');
  if (pickupAddressInquiry(raw)?.pickup) return 'retirada';
  if (raw.includes('?')) return null;
  const text = normalize(raw).replace(/[.!?,]/g, '').trim();
  if (/\b(?:nao|sem)\b/.test(text) && /\b(?:retir\w*|busc\w*|entreg\w*|envio)\b/.test(text)) return 'review';
  const pickup = /^(?:retirada|retirada na loja|retirar|vou retirar(?: na loja)?|prefiro retirar(?: na loja)?|quero retirar(?: na loja)?|vou buscar(?: na loja)?|busco na loja|retiro na loja|passo (?:ai|na loja) (?:para|pra) buscar)$/.test(text);
  const delivery = /^(?:entrega|envio|quero entrega|prefiro entrega|quero receber|prefiro receber|envio por uber(?: moto)?|entrega por uber(?: moto)?)$/.test(text);
  if (pickup) return 'retirada';
  if (delivery || /\b(?:quero|prefiro|pode|preciso)\b.*\b(?:entrega|envio|enviar|receber)\b/.test(text)) return 'review';
  return null;
}
function deliveryChoice(messages) {
  return [...messages].reverse().map(m => logisticsChoiceFromText(m.body)).find(Boolean) || null;
}
function requiresDeadlineReview(messages) {
  return messages.some(({ body }) => {
    const text = normalize(body);
    return /\b(?:amanha|hoje|urgente|urgencia|depois de amanha|ate (?:o )?dia|para (?:o )?dia|dia\s+\d{1,2}|\d{1,2}\s+de\s+(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)|(?:ate|para)\s+(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)|segunda-feira|terca-feira|quarta-feira|quinta-feira|sexta-feira|sabado|domingo|\d{1,2}\/\d{1,2}|daqui\s+\d+\s+(?:dias?|horas?)|(?:em|para|dentro de|ate)\s+\d+\s+(?:dias?|horas?))\b/.test(text);
  });
}

function eligiblePayment(payment, profile) {
  const rules = normalize(profile?.serviceRules);
  if (payment === 'PIX') return !/\bnao (?:aceita(?:mos|m)?|recebe(?:mos|m)?)\b[^.;\n]*\bpix\b/.test(rules)
    && (Boolean(configuredPixDiscount(profile)) || /\baceita(?:mos|m)?\s+pix\b|\bpix\s+(?:e\s+)?aceito\b/.test(rules));
  return payment === 'cartão' && /^Sim\b/i.test(knownCardAcceptanceReply('Aceita cartão?', profile));
}

export function validateCurrentMugQuote(quote, profile) {
  const item = quote.items?.length === 1 ? quote.items[0] : null;
  const product = item && getProductDetailed(item.product_id);
  if (!product || !product.active || !/\bcanecas?\b/i.test(product.name) || product.name !== quote.name || product.unit !== quote.unit) throw new Error('Produto não está disponível nas condições confirmadas.');
  if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) throw new Error('Quantidade inválida.');
  const variants = (product.variants || []).filter(v => v.active !== false && v.active !== 0);
  const variant = item.variant_id ? variants.find(v => v.id === item.variant_id) : null;
  if ((item.variant_id && (!variant || variant.name !== quote.variantName)) || (!item.variant_id && variants.length)) throw new Error('Variação não está disponível.');
  const price = Math.round(Number(variant?.price ?? product.price) * 100);
  if (!Number.isSafeInteger(price) || price <= 0 || price !== item.unit_price_cents) throw new Error('Preço mudou após cotação.');
  const subtotal = price * item.quantity;
  if (!eligiblePayment(quote.payment, profile) || orderPixDiscountCents(profile, quote.payment, subtotal) !== quote.discountCents || subtotal - quote.discountCents !== quote.totalCents || quote.totalCents <= 0) throw new Error('Condições de pagamento mudaram.');
  if (!quote.deadlineHours || mugDeadlineHours(item.quantity, profile) !== quote.deadlineHours || quote.logistics !== 'retirada') throw new Error('Prazo ou retirada não estão confirmados.');
  const capacity = computeProductionCapacity(product.id);
  if (capacity?.producibleUnits != null && capacity.producibleUnits < item.quantity) throw new Error('Estoque insuficiente.');
  if (product.track_stock && (!Number.isFinite(product.available_stock) || product.available_stock < item.quantity)) throw new Error('Estoque insuficiente.');
  return product;
}

export function mugQuote(contactId, products, customers, profile, summary, excluded, homologation = false, receptionSession = null, allowDesignBrief = false) {
  const quote = orderConfirmationData(products, customers, profile);
  if (!quote.payment || quote.text !== summary || quote.items?.length !== 1) return { review: true };
  const product = products.find(p => p.id === quote.items[0].product_id);
  if (!/\bcanecas?\b/i.test(product?.name)) return { review: true };
  const turns = (receptionSession?db.prepare(`SELECT id,body,meta_json FROM messages WHERE contact_id=? AND sender='client' AND rowid>? AND rowid<=? AND json_extract(meta_json,'$.isolatedReceptionSessionId')=? AND json_extract(meta_json,'$.isolatedReceptionReady')=1 ORDER BY rowid`).all(contactId,receptionSession.boundary,receptionSession.sourceRow,receptionSession.id):db.prepare(`SELECT id, body, meta_json FROM messages WHERE contact_id=? AND sender='client' AND json_extract(meta_json,'$.isolatedReceptionSessionId') IS NULL
    AND rowid > COALESCE((SELECT MAX(rowid) FROM messages WHERE contact_id=? AND
    ((sender='human' AND (json_extract(meta_json,'$.sent') IS NOT 0 OR json_extract(meta_json,'$.ambiguous')=1)) OR json_extract(meta_json,'$.orderClosingHandoff')=1 OR json_extract(meta_json,'$.securityBlocked')=1 OR (json_extract(meta_json,'$.claraReview')=1 AND json_extract(meta_json,'$.pickupAddressReviewResolved') IS NOT 1))),0)
    ORDER BY rowid`).all(contactId, contactId)).filter(m => !excluded.includes(m.id));
  if (!turns.some(m => /\bcanecas?\b/i.test(m.body))) return { review: true };
  const start = turns.findIndex(m => /\b(?:canecas?|arte|estampa|ilustração|desenho|ideia|personalização|layout|logo)\b/i.test(m.body) || JSON.parse(m.meta_json || '{}').imageUrl);
  const messages = turns.slice(start);
  const metadata = messages.map(m => JSON.parse(m.meta_json || '{}'));
  const images = metadata.map(m => m.imageUrl).filter(Boolean);
  if ((!images.length && !(allowDesignBrief && customerRequestsDesignBrief(messages))) || metadata.some(m => m.securityBlocked || (homologation ? m.simulated !== true || m.claraHomologation !== true : m.simulated))) return { review: true };
  const briefing = messages.map(m => m.body).join('\n');
  const logistics = deliveryChoice(messages);
  if (logistics === 'review' || requiresDeadlineReview(messages)) return { review: true };
  if (!logistics) return { question: 'Você prefere retirar na loja ou receber por entrega?' };
  const deadlineHours = mugDeadlineHours(quote.items[0].quantity, profile);
  const variantName = product.variants?.find(v => v.id === quote.items[0].variant_id)?.name ?? null;
  const result = { ...quote, name: product.name, unit: product.unit, variantName, briefing, images, logistics, deadlineHours, ...(homologation ? { homologation: true } : {}) };
  try { validateCurrentMugQuote(result, profile); } catch { return { review: true }; }
  return result;
}

export function saveMugOrder(contact, message, quote, now, onRollback, homologation = false) {
  if (homologation ? !claraHomologationAllowed() || quote?.homologation !== true || JSON.parse(message.meta_json || '{}').claraHomologationReply !== true : !claraAutonomousOrderAllowedInLab() || quote?.homologation) throw new Error('Clara autonomous order persistence is disabled');
  if (!quote?.images?.length) throw new Error('Artwork requires human review');
  return persistConfirmedMugOrder(contact,message,quote,now,onRollback,homologation,'Clara');
}

function persistConfirmedMugOrder(contact,message,quote,now,onRollback,homologation,actor) {
  const requestId = 'clara_' + message.id;
  const existing = db.prepare('SELECT id FROM orders WHERE client_request_id=?').get(requestId);
  if (existing) return existing.id;
  validateCurrentMugQuote(quote, getSetting('company_profile', null));
  const items = quote.items.map(item => ({ ...item, item_name: quote.name, unit: quote.unit || 'un',
    specification: quote.briefing, artwork_approval_required: true }));
  const normalized = normalizeOrderItems({ items });
  if (normalized.totalCents - quote.discountCents !== quote.totalCents) throw new Error('Total divergente');
  const files = quote.images.map(url => dataUrlDaImagemSalva(url, unidadeAtualId()));
  if (files.some(file => !file)) throw new Error('Arte indisponível');
  const id = uid('ord');
  const body = { discount_cents: quote.discountCents, logistics_state: 'retirada', customer_origin: homologation ? 'Homologação Clara' : 'WhatsApp',
    notes: (homologation ? 'PEDIDO DE TESTE — Homologação Clara.\n\n' : '') + (message.body.includes(quote.briefing) ? message.body : message.body + '\n\nInstruções originais do cliente:\n' + quote.briefing) };
  persistOrder({ id, now, resolvedContactId: contact.id, finalCustomer: contact.name, normalized, body, requestId, actor });
  const line = listOrderLines(id)[0];
  for (const dataUrl of files) attachOrderFile(id, { dataUrl, orderLineId: line.id }, actor, onRollback);
  if (homologation && quote.payment === 'PIX') createClaraPixIntent(id, quote.deadlineHours, now);
  if (homologation && quote.payment === 'cartão' && /^Sim\b/i.test(knownCardAcceptanceReply('Aceita crédito?', getSetting('company_profile', null)))) {
    const choice = quote.briefing.split('\n').reverse().find(text => paymentChoiceFromText(text));
    if (/^(?:(?:vou|quero|prefiro) pagar (?:no |com |por )?)?(?:cartao de )?credito[.!]?$/.test(normalize(choice))) createClaraPixIntent(id, quote.deadlineHours, now, 'CREDIT_CARD');
  }
  return id;
}

const invalidReview = (message,statusCode=409)=>Object.assign(new Error(message),{statusCode});
export function decideClaraOrderReview(contactId,noteId,action,actor,privateAuthority=null) {
  if (!actor || !['approve','reject'].includes(action)) throw invalidReview('Decisao invalida.',400);
  const cleanup = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    const contact=db.prepare('SELECT * FROM contacts WHERE id=?').get(contactId);
    const note=db.prepare("SELECT rowid,* FROM messages WHERE id=? AND contact_id=? AND sender='note'").get(noteId,contactId);
    const meta=JSON.parse(note?.meta_json||'{}');
    const review=meta.claraOrderReview;
    if (!contact || !review) throw invalidReview('Revisao nao encontrada.',404);
    const labReview=review.homologation===true;
    const currentAuthority=()=>Boolean(receptionAuthority(actor,privateAuthority?.actorSessionId,unidadeAtualId()));
    if(labReview&&(!claraHomologationAllowed()||privateAuthority?.homologation!==true||!currentAuthority()))throw invalidReview('Revisão fictícia exige operador autorizado na unidade de homologação.',403);
    if(!labReview&&claraHomologationUnitSelected())throw invalidReview('Origem da revisão indisponível.',403);
    if (meta.claraOrderDecision) {
      if(review.privateSessionId&&meta.claraOrderDecision.actor!==actor)throw invalidReview('Revisao pertence a outro operador.',403);
      if (meta.claraOrderDecision.action!==action) throw invalidReview('Revisao ja decidida.');
      const orderId=meta.claraOrderDecision.orderId||null;
      if (orderId && !db.prepare('SELECT 1 FROM orders WHERE id=? AND contact_id=? AND client_request_id=?').get(orderId,contactId,'clara_'+review.summaryId)) throw invalidReview('Pedido anterior nao encontrado.');
      db.exec('COMMIT');return {orderId,deduplicated:true};
    }
    const privateScope=review.privateSessionId?privateCommercialReviewAuthority(contactId,review.numeroId,review.privateSessionId,privateAuthority?.binding,actor,privateAuthority?.actorSessionId):null;
    if(review.privateSessionId&&!privateScope&&!(action==='reject'&&currentAuthority()))throw invalidReview('Sessao comercial privada indisponivel.');
    let orderId=null;
    const now=new Date().toISOString();
    if (action==='approve') {
      if (!labReview&&(contact.wa_numero_id!==review.numeroId || (!privateScope&&(claraPilotMode(review.numeroId)!=='order_review'||!numberAutomationAllowed(contactId,review.numeroId))))) throw invalidReview('Modo de pedido sob revisao indisponivel.');
      const read=id=>db.prepare('SELECT rowid,* FROM messages WHERE id=? AND contact_id=?').get(id,contactId);
      const summary=read(review.summaryId),confirmation=read(review.confirmationId),handoff=meta.relatedMessageId?read(meta.relatedMessageId):null;
      const sm=JSON.parse(summary?.meta_json||'{}'), cm=JSON.parse(confirmation?.meta_json||'{}'), hm=JSON.parse(handoff?.meta_json||'{}');
      const quote=sm.claraQuote;
      if(labReview){
        if(!summary||!confirmation||!handoff||summary.sender!=='ai'||confirmation.sender!=='client'||handoff.sender!=='ai'||!(summary.rowid<confirmation.rowid&&confirmation.rowid<handoff.rowid&&handoff.rowid<note.rowid)||!quote?.homologation||quote.text!==summary.body||sm.claraHomologationReply!==true||sm.simulated!==true||cm.simulated!==true||cm.claraHomologation!==true||hm.claraHomologationReply!==true||hm.simulated!==true||!isConfirmationReply(confirmation.body)||contact.ai_paused_until!=='9999-12-31T23:59:59.999Z')throw invalidReview('Resumo, aceite ou revisão fictícia sem confirmação verificável.');
      }else
      if (!summary || !confirmation || summary.sender!=='ai' || confirmation.sender!=='client' || !(summary.rowid<confirmation.rowid && confirmation.rowid<note.rowid) || !quote || quote.homologation || quote.pilotNumeroId!==review.numeroId || summary.body!==quote.text || sm.sent!==true || sm.ambiguous || sm.simulated || cm.simulated || !isConfirmationReply(confirmation.body) || cm.numeroId!==review.numeroId || (privateScope?!(quote.privateSessionId===review.privateSessionId&&sm.isolatedReceptionSessionId===review.privateSessionId&&cm.isolatedReceptionSessionId===review.privateSessionId&&cm.isolatedReceptionReady===true&&meta.isolatedReceptionSessionId===review.privateSessionId&&privateScope.boundary<summary.rowid&&privateScope.reviewRow===confirmation.rowid):(!handoff||handoff.sender!=='ai'||!(confirmation.rowid<handoff.rowid&&handoff.rowid<note.rowid)||hm.sent!==true||hm.ambiguous||hm.simulated))) throw invalidReview('Resumo, aceite ou entrega sem confirmacao verificavel.');
      if(privateScope&&handoff&&!(handoff.sender==='ai'&&confirmation.rowid<handoff.rowid&&handoff.rowid<note.rowid&&hm.claraCommercialAcceptanceAck===true&&hm.confirmationId===confirmation.id&&hm.isolatedReceptionSessionId===review.privateSessionId&&hm.numeroId===review.numeroId&&hm.sent===true&&!hm.ambiguous))throw invalidReview('Reconhecimento do aceite sem entrega verificável.');
      if (db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND rowid>? AND sender IN ('ai','human','client') AND id NOT IN (?,?) LIMIT 1").get(contactId,summary.rowid,confirmation.id,handoff?.id||confirmation.id)) throw invalidReview('A conversa mudou; confira novo aceite.');
      if (db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND rowid>? AND sender='note' AND id<>? AND (json_extract(meta_json,'$.claraCancellationReview')=1 OR json_extract(meta_json,'$.claraReview')=1 OR json_extract(meta_json,'$.scopeReview')=1 OR json_extract(meta_json,'$.securityReview')=1 OR json_extract(meta_json,'$.isolatedReceptionSessionId')=?) LIMIT 1").get(contactId,summary.rowid,note.id,review.privateSessionId||'')) throw invalidReview('Revisao posterior impede registro.');
      if (db.prepare('SELECT 1 FROM orders WHERE client_request_id=?').get('clara_'+summary.id)) throw invalidReview('Resumo ja vinculado a pedido.');
      if (db.prepare('SELECT 1 FROM orders WHERE contact_id=? AND created_at>=?').get(contactId,summary.created_at)) throw invalidReview('Existe pedido posterior para este contato; confira antes de registrar.');
      orderId=persistConfirmedMugOrder(contact,summary,quote,now,cleanup,labReview,actor);
    }
    if(!privateScope)db.prepare('DELETE FROM clara_order_runtime WHERE contact_id=?').run(contactId);
    meta.claraOrderDecision={action,actor,at:now,orderId};
    if(orderId) meta.orderId=orderId;
    db.prepare("UPDATE messages SET meta_json=json_patch(meta_json,?) WHERE id=? AND contact_id=? AND sender='ai'")
      .run(JSON.stringify({orderReviewBoundary:true,...(orderId?{orderId}:{})}),privateScope?review.summaryId:meta.relatedMessageId,contactId);
    db.prepare('UPDATE messages SET body=?,meta_json=? WHERE id=? AND contact_id=?').run(action==='approve'?'Pedido registrado por operador; sinal pendente.':'Registro recusado pelo operador; atendimento continua humano.',JSON.stringify(meta),note.id,contactId);
    const requested=Boolean(orderId&&privateScope&&privateAuthority?.requestPix===true);
    const paymentRequestPending=false; // Artwork approval is a later persistent operator decision.
    if(privateScope&&orderId){ if(!updateReceptionSession(contactId,review.numeroId,review.privateSessionId,privateAuthority.binding,{paused:false,reviewRow:null,commercialState:null,awaitingArtworkOrderId:orderId}))throw invalidReview('Sessão comercial alterada.'); } else if(privateScope)invalidateReceptionGrant(review.numeroId);
    if(labReview&&orderId)db.prepare('UPDATE contacts SET ai_paused_until=NULL WHERE id=?').run(contactId);
    if (orderId) {
      if (labReview) recordClaraLabOrderRegisteredNotice(orderId);
      else recordClaraOrderRegisteredNotice(orderId,paymentRequestPending);
    }
    db.exec('COMMIT');return {orderId,deduplicated:false,...(requested?{paymentRequestPending,paymentRequestStatus:'awaiting_art'}:{})};
  } catch(error) {
    db.exec('ROLLBACK');
    for(const undo of cleanup) try{undo();}catch(err){console.error('[Clara] Falha na limpeza de anexo apos rollback:',err.message); }
    throw error;
  }
}
