import { BANCO_EM_MEMORIA, contextoAtual, db, ehUnidadePrincipal, getSettingDaUnidade, uid } from './db.mjs';
import { paymentSelectionFromText, parseShortQuantity as shortQuantity, quantityForProduct, contextualQuoteCorrectionQuantity } from './ai-order-checklist.mjs';

export function claraAutonomousOrderAllowedInLab() {
  return BANCO_EM_MEMORIA && getSettingDaUnidade('clara_autonomous_order_enabled', false) === true;
}

const homologationUnit = process.env.ZAPFLOW_CLARA_HOMOLOGATION_UNIT;

export function claraHomologationUnitSelected() {
  return Boolean(homologationUnit && contextoAtual()?.unidadeId === homologationUnit && !ehUnidadePrincipal());
}

export function claraHomologationAllowed() {
  return Boolean(claraHomologationUnitSelected()
    && getSettingDaUnidade('clara_autonomous_order_enabled', false) === true
    && db.prepare('SELECT COUNT(*) n FROM wa_numeros').get().n === 0);
}

export function pauseClaraReview(contactId, reason, metadata = {}) {
  const now = new Date().toISOString();
  db.exec('SAVEPOINT clara_review');
  try {
    db.prepare('UPDATE contacts SET ai_paused_until=? WHERE id=?').run('9999-12-31T23:59:59.999Z',contactId);
    db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'note','Clara',?,?,?)")
      .run(uid('msg'),contactId,reason,JSON.stringify({claraReview:true,internal:true,...metadata}),now);
    db.exec('RELEASE clara_review');
  } catch(error) {
    db.exec('ROLLBACK TO clara_review');
    db.exec('RELEASE clara_review');
    throw error;
  }
  return {replyText:null,paused:true,reviewRequired:true,handoffToHuman:true};
}

const normalize = (value) => String(value || '').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{Diacritic}/gu, '');

export const isCancellationRequest = text => /\b(?:cancel(?:ar|a|e|amento|ei|ad[oa])|desist(?:i|o|ir|encia|indo)|reembols(?:o|ar|e|ado)|estorn(?:o|ar|e|ado)|devolucao|devolver|devolva|nao quero mais)\b|\b(?:sinal|dinheiro|valor)\b.{0,50}\b(?:de volta|volta)\b/.test(normalize(text));

export function pauseClaraCancellationForReview(contactId, messageId, text, homologation = false) {
  if (homologation && !claraHomologationAllowed()) return false;
  if (!isCancellationRequest(text)) return false;
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE contacts SET ai_paused_until=? WHERE id=?').run('9999-12-31T23:59:59.999Z', contactId);
    db.prepare("INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'note', 'Clara', ?, ?, ?)").run(
      uid('msg'), contactId, 'Solicitação de cancelamento, desistência ou reembolso. A equipe deve revisar antes de qualquer decisão. Nenhum pedido ou pagamento foi alterado.',
      JSON.stringify({ claraCancellationReview: true, internal: true, relatedMessageId: messageId }), now);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return true;
}

/** Persistent working state for the active mug order. Stable rules stay in catalog/company settings. */
export function readClaraOrderRuntime(contactId) {
  const row = db.prepare('SELECT product_id, state_json, updated_at FROM clara_order_runtime WHERE contact_id = ?').get(contactId);
  if (!row) return null;
  try { return { productId: row.product_id, ...JSON.parse(row.state_json), updatedAt: row.updated_at }; } catch { return null; }
}

export function computeClaraOrderRuntime(existing, { product, products = [product], customerMessages = [], currentText = '', currentMessageId = null, currentImage = false, awaitingConfirmation = false, priorAi = '' } = {}) {
  const body = String(currentText || '');
  const normalized = normalize(body);
  const isMug = /\bcanecas?\b/.test(normalized) || /caneca/i.test(product?.name || '');
  if (!isMug || !product?.id) return null;
  const currentOtherProduct = (customerMessages || []).some((m) => {
    const text = normalize(m?.body || m);
    return /\b(?:camisetas?|blusas?|banners?|adesivos?)\b/.test(text) && !/\bcanecas?\b/.test(text);
  });
  if (/\b(?:camisetas?|blusas?|banners?|adesivos?)\b/.test(normalized) && !/\bcanecas?\b/.test(normalized)) return null;
  const replace = !existing || existing.phase === 'confirmed' || existing.productId !== product.id || (currentOtherProduct && /\b(?:quero|preciso|pedido|comprar)\b/.test(normalized));
  const state = replace ? { messageRefs: (customerMessages || []).filter((m) => m?.messageId).map((m) => m.messageId), quantity: null, payment: null, artwork: null, phase: 'collecting' } : { ...existing };
  const explicitQuantity = quantityForProduct([body], {name:'caneca'}, {includeSpelledUnit:true,strictExplicit:true});
  const priorCustomerTexts = customerMessages.filter(m => m?.messageId !== currentMessageId).map(m => String(m?.body || m || ''));
  const quoteCorrection = !replace && !currentOtherProduct ? contextualQuoteCorrectionQuantity(body, priorCustomerTexts, products, product.id) : null;
  const correctingSummary = awaitingConfirmation || /^confirmando:.*esta correto\?$/is.test(normalize(priorAi));
  const revisedQty = correctingSummary && normalized.match(/^(?:nao[, ]+)?(?:mude para|troque para|quero|sao|na verdade|serao)[,\s]+([1-9]\d{0,2})[.! ]*$/i);
  const confirmedArtQty = (currentImage || (customerMessages || []).some(m=>m?.hasImage)) && normalized.match(/^(?:essa mesma|e essa|isso mesmo|e isso|sim)[, ]+(?:sao|serao)\s+([1-9]\d{0,2})(?: unidades?)?[.! ]*$/i);
  if (explicitQuantity !== null && explicitQuantity > 0 && explicitQuantity <= 999) state.quantity = explicitQuantity;
  else if (quoteCorrection !== null && quoteCorrection > 0) state.quantity = quoteCorrection;
  else if (revisedQty || confirmedArtQty) state.quantity = Number((revisedQty || confirmedArtQty)[1]);
  else if (state.phase === 'collecting' && /^(?:qual quantidade voce precisa|quantas unidades|quantas canecas)(?: voce precisa)?[?!. ]*$/.test(normalize(priorAi))) state.quantity = shortQuantity(body) || state.quantity;
  if (!state.quantity) {
    state.quantity = [...(customerMessages||[])].reverse().filter(m=>m.answersQuantity).map(m=>shortQuantity(m.body)).find(Boolean) || null;
  }
  const paymentChoice = paymentSelectionFromText(body);
  if (paymentChoice !== undefined) state.payment = paymentChoice;
  const receivedArt = (customerMessages || []).find((message) => message?.hasImage);
  if (currentImage || receivedArt) state.artwork = { received: true, messageId: currentImage ? currentMessageId || null : receivedArt.messageId || null };
  for (const message of customerMessages || []) {
    if (message?.messageId && !state.messageRefs.includes(message.messageId) && /\bcanecas?\b/i.test(message.body || '')) state.messageRefs.push(message.messageId);
  }
  if (currentMessageId && !state.messageRefs.includes(currentMessageId)) state.messageRefs.push(currentMessageId);
  if (state.messageRefs.length > 80) state.messageRefs = state.messageRefs.slice(-80);
  if (correctingSummary && state.quantity && state.payment && state.artwork?.received) state.phase = 'awaiting_confirmation';
  if (/^\s*(?:sim(?:,? confirmo)?|isso (?:mesmo|msm)|confirmo|correto|pode confirmar)[.!\s]*$/i.test(body) && state.phase === 'awaiting_confirmation') state.phase = 'confirmed';
  if (/^\s*n(?:ão|ao)\b/i.test(body) && state.phase === 'awaiting_confirmation') state.phase = 'collecting';
  return { productId: product.id, ...state, updatedAt: new Date().toISOString() };
}

export function updateClaraOrderRuntime(contactId, options) {
  const result=computeClaraOrderRuntime(readClaraOrderRuntime(contactId),options);
  if(!result)return null;
  const {productId,updatedAt,...state}=result;
  db.prepare(`INSERT INTO clara_order_runtime (contact_id, product_id, state_json, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(contact_id) DO UPDATE SET product_id=excluded.product_id, state_json=excluded.state_json, updated_at=excluded.updated_at`)
    .run(contactId, productId, JSON.stringify(state), updatedAt);
  return result;
}
