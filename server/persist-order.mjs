import { db } from './db.mjs';
import { registerEntryPayment, syncOrderToFinance } from './finance-v3.mjs';
import { applyOrderStockLifecycle } from './catalog-v3.mjs';
import { insertOrderLines, listOrderLines, syncLegacyOrderAggregate } from './order-lines.mjs';
import { instantiateProductionChecklists } from './production-workflow.mjs';
import { initializeOrderPaymentTerms } from './order-financial-workflow.mjs';
import { recordKanbanHistory } from './kanban.mjs';

// The caller owns the transaction, including any associated conversation changes.
export function persistOrder({ id, now, resolvedContactId, finalCustomer, normalized, body, responsibleId = null, actor = 'owner', requestId, requestHash = null, initialReceived = 0 }) {
  const notes = body.notes ?? "";
  const first = normalized.lines[0];
  const qty = first.quantity;
  const finalItem = first.item_name || 'Pedido';
  const discountCents = body.discount_cents ?? 0;
  const freightCents = body.freight_cents ?? 0;
  const finalAmount = (normalized.totalCents - discountCents + freightCents) / 100;
  db.prepare(
    'INSERT INTO orders (id, contact_id, customer_name, product_id, variant_id, item_name, quantity, total_amount, op_stage, notes, stock_state, created_at, client_request_id, client_request_hash, subtotal_cents, discount_cents, freight_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, resolvedContactId || null, finalCustomer, first.product_id || null, first.variant_id || null, finalItem, qty, finalAmount, 'recebido', notes, 'none', now, requestId || null, requestHash, normalized.totalCents, discountCents, freightCents);
  db.prepare('UPDATE orders SET deadline_at=?, event_date=?, expected_delivery_at=?, production_priority=?, responsible_id=?, logistics_state=?, delivery_address=?, delivery_instructions=?, customer_origin=? WHERE id=?').run(
    body?.deadline_at || null, body?.event_date || null, body?.expected_delivery_at || null,
    body?.production_priority || 'normal', responsibleId, body?.logistics_state || 'retirada',
    String(body?.delivery_address || '').trim() || null, String(body?.delivery_instructions || '').trim() || null,
    String(body?.customer_origin || '').trim() || null, id
  );
  insertOrderLines(id, normalized.lines, now);
  instantiateProductionChecklists(id, listOrderLines(id));
  initializeOrderPaymentTerms(id, body?.payment_terms ?? body?.paymentTerms ?? 'upfront_50', body?.custom_deposit_cents ?? body?.customDepositCents ?? 0);
  const insertedOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  const results = [];
  for (const line of listOrderLines(id)) {
    const lineResult = applyOrderStockLifecycle({ ...insertedOrder, product_id: line.product_id, variant_id: line.variant_id, item_name: line.item_name, quantity: line.ordered_qty, total_amount: line.line_total_cents / 100, stock_state: line.stock_state }, 'created', { actor, skipTransaction: true, lineId: line.id });
    db.prepare('UPDATE order_lines SET stock_state=?, unit_cost_cents=COALESCE(?, unit_cost_cents), cost_status=CASE WHEN ? IS NULL THEN cost_status ELSE \'confirmed\' END, updated_at=? WHERE id=?').run(
      lineResult.stockState || 'none',
      lineResult.unitCost === undefined || lineResult.unitCost === null ? null : Math.round(Number(lineResult.unitCost) * 100),
      lineResult.unitCost === undefined || lineResult.unitCost === null ? null : lineResult.unitCost,
      now,
      line.id
    );
    results.push(lineResult);
  }
  db.prepare("UPDATE orders SET stock_state = CASE WHEN EXISTS (SELECT 1 FROM order_lines WHERE order_id = ? AND stock_state = 'deducted') THEN 'deducted' WHEN EXISTS (SELECT 1 FROM order_lines WHERE order_id = ? AND stock_state = 'reserved') THEN 'reserved' ELSE 'none' END WHERE id = ?").run(id, id, id);
  syncLegacyOrderAggregate(id);
  const entryId = syncOrderToFinance(db.prepare('SELECT * FROM orders WHERE id = ?').get(id));
  if (initialReceived > 0) registerEntryPayment(entryId, { amount_cents: initialReceived, method: body.payment_method, actor });
  const stockResult = { stockState: db.prepare('SELECT stock_state FROM orders WHERE id = ?').get(id).stock_state, lowStockAlerts: results.flatMap((r) => r.lowStockAlerts || []) };
  if (resolvedContactId) {
    const contactBefore = db.prepare('SELECT id, name, stage FROM contacts WHERE id = ?').get(resolvedContactId);
    if (contactBefore && contactBefore.stage !== 'fechado') {
      db.prepare("UPDATE contacts SET stage = 'fechado', deal_value = ?, updated_at = ? WHERE id = ?").run(finalAmount, now, resolvedContactId);
      recordKanbanHistory({
        board: 'commercial',
        entityId: resolvedContactId,
        entityName: contactBefore.name,
        fromStage: contactBefore.stage,
        toStage: 'fechado',
        actor: 'system',
        note: `Pedido #${id} criado — título a receber lançado no Financeiro (pagamento pendente).`,
        meta: { orderId: id, totalAmount: finalAmount },
      });
    } else if (contactBefore) {
      db.prepare('UPDATE contacts SET deal_value = ?, updated_at = ? WHERE id = ?').run(finalAmount, now, resolvedContactId);
    }
  }
  const savedOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  recordKanbanHistory({
    board: 'operational',
    entityId: id,
    entityName: `${finalCustomer} · ${finalItem}`,
    fromStage: null,
    toStage: 'recebido',
    actor,
    note: 'Pedido registrado na esteira operacional.',
    meta: { totalAmount: finalAmount, quantity: qty, stockState: stockResult?.stockState || 'none' },
  });
  return { savedOrder, stockResult };
}
