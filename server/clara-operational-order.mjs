import { db, uid, unidadeAtualId } from './db.mjs';
import { orderConfirmationData } from './ai-order-checklist.mjs';
import { listOrderLines, normalizeOrderItems } from './order-lines.mjs';
import { persistOrder } from './persist-order.mjs';
import { attachOrderFile } from './order-assets.mjs';
import { dataUrlDaImagemSalva } from './media-storage.mjs';
import './operations-workspace.mjs';
import { claraAutonomousOrderAllowedInLab } from './clara-order-runtime.mjs';

export function mugQuote(contactId, products, customers, profile, summary, excluded) {
  const quote = orderConfirmationData(products, customers, profile);
  if (!quote.payment || quote.text !== summary || quote.items?.length !== 1) return null;
  const product = products.find(p => p.id === quote.items[0].product_id);
  if (!/\bcanecas?\b/i.test(product?.name)) return null;
  const turns = db.prepare(`SELECT id, body, meta_json FROM messages WHERE contact_id=? AND sender='client'
    AND rowid > COALESCE((SELECT MAX(rowid) FROM messages WHERE contact_id=? AND
    (sender='human' OR json_extract(meta_json,'$.orderClosingHandoff')=1 OR json_extract(meta_json,'$.securityBlocked')=1)),0)
    ORDER BY rowid`).all(contactId, contactId).filter(m => !excluded.includes(m.id));
  if (!turns.some(m => /\bcanecas?\b/i.test(m.body))) return null;
  const start = turns.findIndex(m => /\b(?:canecas?|arte|estampa|ilustração|desenho|ideia|personalização|layout|logo)\b/i.test(m.body) || JSON.parse(m.meta_json || '{}').imageUrl);
  const messages = turns.slice(start);
  const metadata = messages.map(m => JSON.parse(m.meta_json || '{}'));
  const images = metadata.map(m => m.imageUrl).filter(Boolean);
  if (!images.length || metadata.some(m => m.simulated || m.securityBlocked)) return null;
  const briefing = messages.map(m => m.body).join('\n');
  return { ...quote, name: product.name, unit: product.unit, briefing, images };
}

export function saveMugOrder(contact, message, quote, now, onRollback) {
  if (!claraAutonomousOrderAllowedInLab()) throw new Error('Clara autonomous order persistence is disabled');
  const requestId = 'clara_' + message.id;
  const existing = db.prepare('SELECT id FROM orders WHERE client_request_id=?').get(requestId);
  if (existing) return existing.id;
  const items = quote.items.map(item => ({ ...item, item_name: quote.name, unit: quote.unit || 'un',
    specification: quote.briefing, artwork_approval_required: true }));
  const normalized = normalizeOrderItems({ items });
  if (normalized.totalCents - quote.discountCents !== quote.totalCents) throw new Error('Total divergente');
  const files = quote.images.map(url => dataUrlDaImagemSalva(url, unidadeAtualId()));
  if (files.some(file => !file)) throw new Error('Arte indisponível');
  const id = uid('ord');
  const body = { discount_cents: quote.discountCents, logistics_state: 'preparacao', customer_origin: 'WhatsApp',
    notes: message.body.includes(quote.briefing) ? message.body : message.body + '\n\nInstruções originais do cliente:\n' + quote.briefing };
  persistOrder({ id, now, resolvedContactId: contact.id, finalCustomer: contact.name, normalized, body, requestId, actor: 'Clara' });
  const line = listOrderLines(id)[0];
  for (const dataUrl of files) attachOrderFile(id, { dataUrl, orderLineId: line.id }, 'Clara', onRollback);
  return id;
}
