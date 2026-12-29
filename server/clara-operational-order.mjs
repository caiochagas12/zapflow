import { db, getSetting, uid, unidadeAtualId } from './db.mjs';
import { orderConfirmationData, orderPixDiscountCents, mugDeadlineHours, knownCardAcceptanceReply, configuredPixDiscount, paymentChoiceFromText, pickupAddressInquiry } from './ai-order-checklist.mjs';
import { getProductDetailed, computeProductionCapacity } from './catalog-v3.mjs';
import { listOrderLines, normalizeOrderItems } from './order-lines.mjs';
import { persistOrder } from './persist-order.mjs';
import { attachOrderFile } from './order-assets.mjs';
import { dataUrlDaImagemSalva } from './media-storage.mjs';
import './operations-workspace.mjs';
import { claraAutonomousOrderAllowedInLab, claraHomologationAllowed } from './clara-order-runtime.mjs';
import { createClaraPixIntent } from './clara-pix-homologation.mjs';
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

export function mugQuote(contactId, products, customers, profile, summary, excluded, homologation = false) {
  const quote = orderConfirmationData(products, customers, profile);
  if (!quote.payment || quote.text !== summary || quote.items?.length !== 1) return { review: true };
  const product = products.find(p => p.id === quote.items[0].product_id);
  if (!/\bcanecas?\b/i.test(product?.name)) return { review: true };
  const turns = db.prepare(`SELECT id, body, meta_json FROM messages WHERE contact_id=? AND sender='client'
    AND rowid > COALESCE((SELECT MAX(rowid) FROM messages WHERE contact_id=? AND
    ((sender='human' AND (json_extract(meta_json,'$.sent') IS NOT 0 OR json_extract(meta_json,'$.ambiguous')=1)) OR json_extract(meta_json,'$.orderClosingHandoff')=1 OR json_extract(meta_json,'$.securityBlocked')=1 OR (json_extract(meta_json,'$.claraReview')=1 AND json_extract(meta_json,'$.pickupAddressReviewResolved') IS NOT 1))),0)
    ORDER BY rowid`).all(contactId, contactId).filter(m => !excluded.includes(m.id));
  if (!turns.some(m => /\bcanecas?\b/i.test(m.body))) return { review: true };
  const start = turns.findIndex(m => /\b(?:canecas?|arte|estampa|ilustração|desenho|ideia|personalização|layout|logo)\b/i.test(m.body) || JSON.parse(m.meta_json || '{}').imageUrl);
  const messages = turns.slice(start);
  const metadata = messages.map(m => JSON.parse(m.meta_json || '{}'));
  const images = metadata.map(m => m.imageUrl).filter(Boolean);
  if (!images.length || metadata.some(m => m.securityBlocked || (homologation ? m.simulated !== true || m.claraHomologation !== true : m.simulated))) return { review: true };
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
  persistOrder({ id, now, resolvedContactId: contact.id, finalCustomer: contact.name, normalized, body, requestId, actor: 'Clara' });
  const line = listOrderLines(id)[0];
  for (const dataUrl of files) attachOrderFile(id, { dataUrl, orderLineId: line.id }, 'Clara', onRollback);
  if (homologation && quote.payment === 'PIX') createClaraPixIntent(id, quote.deadlineHours, now);
  if (homologation && quote.payment === 'cartão' && /^Sim\b/i.test(knownCardAcceptanceReply('Aceita crédito?', getSetting('company_profile', null)))) {
    const choice = quote.briefing.split('\n').reverse().find(text => paymentChoiceFromText(text));
    if (/^(?:(?:vou|quero|prefiro) pagar (?:no |com |por )?)?(?:cartao de )?credito[.!]?$/.test(normalize(choice))) createClaraPixIntent(id, quote.deadlineHours, now, 'CREDIT_CARD');
  }
  return id;
}
