import { db, localDate, uid, aoAbrirUnidade } from './db.mjs';
import { listOrderLines, syncLegacyOrderAggregate } from './order-lines.mjs';
import { productionSummary } from './production-workflow.mjs';
import { orderFinancialSummary } from './order-financial-workflow.mjs';
import { initializeOrderPaymentTerms } from './order-financial-workflow.mjs';
import { syncOrderToFinance } from './finance-v3.mjs';

export const LOGISTICS_STATES = ['preparacao', 'retirada', 'entrega', 'entregue'];

export function initOperationsWorkspaceSchema() {
  for (const sql of ['ALTER TABLE contacts ADD COLUMN address TEXT', 'ALTER TABLE contacts ADD COLUMN customer_origin TEXT']) { try { db.exec(sql); } catch {} }
  for (const sql of [
    "ALTER TABLE orders ADD COLUMN logistics_state TEXT NOT NULL DEFAULT 'preparacao'",
    'ALTER TABLE orders ADD COLUMN expected_delivery_at TEXT',
    'ALTER TABLE orders ADD COLUMN actual_delivery_at TEXT',
    'ALTER TABLE orders ADD COLUMN delivery_recipient TEXT',
    'ALTER TABLE orders ADD COLUMN responsible_id TEXT',
    'ALTER TABLE orders ADD COLUMN event_date TEXT',
    'ALTER TABLE orders ADD COLUMN delivery_address TEXT',
    'ALTER TABLE orders ADD COLUMN delivery_instructions TEXT',
    'ALTER TABLE orders ADD COLUMN customer_origin TEXT',
  ]) { try { db.exec(sql); } catch {} }
  db.exec(`CREATE TABLE IF NOT EXISTS order_logistics_history (
    id TEXT PRIMARY KEY, order_id TEXT NOT NULL, from_state TEXT, to_state TEXT NOT NULL,
    expected_delivery_at TEXT, actual_delivery_at TEXT, recipient TEXT, actor TEXT NOT NULL, created_at TEXT NOT NULL
  ); CREATE INDEX IF NOT EXISTS idx_order_logistics_order ON order_logistics_history(order_id, created_at);`);
}
aoAbrirUnidade(initOperationsWorkspaceSchema);

const bad = (message, statusCode = 400) => { throw Object.assign(new Error(message), { statusCode }); };
const order = (id) => db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
const actor = (req) => String(req.authUser?.email || req.authUser?.name || 'owner');
const validDate = (value) => !value || /^\d{4}-\d{2}-\d{2}(?:T[^\s]+)?$/.test(String(value));

export function workspaceSummary() {
  const today = localDate();
  const orders = db.prepare("SELECT * FROM orders WHERE op_stage NOT IN ('cancelado','concluido') ORDER BY COALESCE(expected_delivery_at, deadline_at), created_at").all();
  const active = orders.filter((o) => o.op_stage !== 'concluido');
  const lineQty = (o) => listOrderLines(o.id).reduce((sum, l) => sum + Math.max(0, Number(l.remaining_qty ?? Number(l.ordered_qty || 0) - Number(l.completed_qty || 0) - Number(l.cancelled_qty || 0))), 0);
  const due = active.filter((o) => String(o.expected_delivery_at || o.deadline_at || '').slice(0, 10) === today);
  const overdue = active.filter((o) => { const d = String(o.expected_delivery_at || o.deadline_at || '').slice(0, 10); return d && d < today; });
  const awaitingPickup = active.filter((o) => o.logistics_state === 'retirada');
  const awaitingQuality = active.filter((o) => o.op_stage === 'conferencia');
  const blocked = active.filter((o) => (productionSummary(o.id).blockers || []).length);
  const byProduct = new Map();
  for (const o of active) for (const l of listOrderLines(o.id)) { const key = l.item_name || 'Sem produto'; const remaining = Number(l.remaining_qty ?? (Number(l.ordered_qty || 0) - Number(l.completed_qty || 0) - Number(l.cancelled_qty || 0))); byProduct.set(key, (byProduct.get(key) || 0) + Math.max(0, remaining)); }
  const compact = (o) => ({ id: o.id, customer_name: o.customer_name, item_name: o.item_name, op_stage: o.op_stage, logistics_state: o.logistics_state, expected_delivery_at: o.expected_delivery_at, deadline_at: o.deadline_at, remaining_qty: lineQty(o) });
  return { today, overdue: overdue.map(compact), dueToday: due.map(compact), upcoming: active.filter((o) => { const d = String(o.expected_delivery_at || o.deadline_at || '').slice(0, 10); return d > today; }).slice(0, 20).map(compact), blocked: blocked.map(compact), awaitingQuality: awaitingQuality.map(compact), awaitingPickup: awaitingPickup.map(compact), remainingByProduct: [...byProduct].map(([product, remaining]) => ({ product, remaining })) };
}

export function registerOperationsWorkspaceRoutes(app) {
  app.get('/api/operations/workspace', (_req, res) => res.json({ ok: true, ...workspaceSummary() }));
  app.get('/api/operations/orders', (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1); const pageSize = Math.max(1, Math.min(100, Number(req.query.pageSize) || 25));
    const q = String(req.query.q || '').trim(); const clauses = []; const params = [];
    if (q) { clauses.push('(o.customer_name LIKE ? OR o.item_name LIKE ? OR o.id LIKE ? OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = o.contact_id AND (c.name LIKE ? OR c.phone LIKE ?)))'); params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`); }
    for (const [field, query] of [['op_stage', 'stage'], ['logistics_state', 'logistics'], ['responsible_id', 'responsible']]) if (req.query[query]) { clauses.push(`o.${field} = ?`); params.push(String(req.query[query])); }
    if (req.query.product) { clauses.push('EXISTS (SELECT 1 FROM order_lines ol WHERE ol.order_id = o.id AND (ol.product_id = ? OR ol.item_name LIKE ?))'); params.push(String(req.query.product), `%${String(req.query.product)}%`); }
    if (req.query.priority) { clauses.push('o.production_priority = ?'); params.push(String(req.query.priority)); }
    if (req.query.approval === 'pending') { clauses.push("EXISTS (SELECT 1 FROM artwork_versions av JOIN order_lines al ON al.id = av.order_line_id WHERE al.order_id = o.id AND av.status != 'approved')"); }
    if (req.query.deadline === 'overdue') { clauses.push("COALESCE(o.expected_delivery_at, o.deadline_at) < date('now','localtime')"); }
    if (req.query.deadline === 'today') { clauses.push("COALESCE(o.expected_delivery_at, o.deadline_at) = date('now','localtime')"); }
    if (req.query.blocked === 'true') { clauses.push("EXISTS (SELECT 1 FROM production_blockers pb WHERE pb.order_id = o.id AND pb.status = 'open')"); }
    if (req.query.payment === 'open') { clauses.push("EXISTS (SELECT 1 FROM fin_entries f WHERE f.order_id = o.id AND f.status IN ('pending','partial','overdue'))"); }
    if (req.query.from) { clauses.push("COALESCE(o.expected_delivery_at, o.deadline_at) >= ?"); params.push(String(req.query.from).slice(0, 10)); }
    if (req.query.to) { clauses.push("COALESCE(o.expected_delivery_at, o.deadline_at) <= ?"); params.push(String(req.query.to).slice(0, 10)); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''; const total = Number(db.prepare(`SELECT COUNT(*) c FROM orders o ${where}`).get(...params)?.c || 0); const rows = db.prepare(`SELECT o.* FROM orders o ${where} ORDER BY COALESCE(o.expected_delivery_at, o.deadline_at, o.created_at) ${String(req.query.sort || '').toLowerCase() === 'desc' ? 'DESC' : 'ASC'} LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize).map((o) => ({ ...o, items: listOrderLines(o.id), production: productionSummary(o.id), financial: orderFinancialSummary(o.id) }));
    res.json({ ok: true, page, pageSize, total, pages: Math.ceil(total / pageSize), orders: rows });
  });
  app.patch('/api/orders/:id/logistics', (req, res) => { try { const cur = order(req.params.id); if (!cur) bad('Pedido não encontrado.', 404); const state = String(req.body?.state || ''); if (!LOGISTICS_STATES.includes(state)) bad('Estado logístico inválido.'); if (!validDate(req.body?.expectedDeliveryAt) || !validDate(req.body?.actualDeliveryAt)) bad('Data logística inválida.'); if (state === 'entregue' && productionSummary(cur.id).remaining_qty > 0) bad('O pedido ainda possui quantidade pendente.', 409); const now = new Date().toISOString(); db.exec('BEGIN'); try { db.prepare('UPDATE orders SET logistics_state=?, expected_delivery_at=?, actual_delivery_at=?, delivery_recipient=?, updated_at=? WHERE id=?').run(state, req.body?.expectedDeliveryAt || cur.expected_delivery_at || null, req.body?.actualDeliveryAt || (state === 'entregue' ? now : cur.actual_delivery_at || null), req.body?.recipient || cur.delivery_recipient || null, now, cur.id); db.prepare('INSERT INTO order_logistics_history (id, order_id, from_state, to_state, expected_delivery_at, actual_delivery_at, recipient, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(uid('log'), cur.id, cur.logistics_state || 'preparacao', state, req.body?.expectedDeliveryAt || cur.expected_delivery_at || null, req.body?.actualDeliveryAt || null, req.body?.recipient || null, actor(req), now); db.exec('COMMIT'); } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; } res.json({ ok: true, order: order(cur.id), history: db.prepare('SELECT * FROM order_logistics_history WHERE order_id = ? ORDER BY created_at DESC').all(cur.id) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
  app.get('/api/orders/:id/logistics', (req, res) => { const cur = order(req.params.id); if (!cur) return res.status(404).json({ ok: false, error: 'Pedido não encontrado.' }); res.json({ ok: true, logistics: { state: cur.logistics_state || 'preparacao', expectedDeliveryAt: cur.expected_delivery_at, actualDeliveryAt: cur.actual_delivery_at, recipient: cur.delivery_recipient }, history: db.prepare('SELECT * FROM order_logistics_history WHERE order_id = ? ORDER BY created_at DESC').all(cur.id) }); });
  app.post('/api/orders/:id/duplicate', (req, res) => { try { const cur = order(req.params.id); if (!cur) bad('Pedido não encontrado.', 404); const lines = listOrderLines(cur.id); if (!lines.length) bad('Pedido sem itens.'); const id = uid('ord'); const now = new Date().toISOString(); db.exec('BEGIN'); try { db.prepare('INSERT INTO orders (id, contact_id, customer_name, product_id, variant_id, item_name, quantity, total_amount, op_stage, notes, stock_state, created_at, logistics_state, responsible_id, subtotal_cents, discount_cents, freight_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, cur.contact_id, cur.customer_name, cur.product_id, cur.variant_id, cur.item_name, cur.quantity, cur.total_amount, 'recebido', cur.notes || '', 'none', now, 'preparacao', req.body?.responsibleId || cur.responsible_id || null, cur.subtotal_cents, cur.discount_cents || 0, cur.freight_cents || 0); for (const l of lines) db.prepare('INSERT INTO order_lines (id, order_id, product_id, variant_id, item_name, ordered_qty, completed_qty, cancelled_qty, unit, unit_price_cents, line_total_cents, unit_cost_cents, cost_status, composition_json, stock_state, legacy_order_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)').run(uid('line'), id, l.product_id, l.variant_id, l.item_name, l.ordered_qty, l.unit, l.unit_price_cents, l.line_total_cents, l.unit_cost_cents, l.cost_status, l.composition_json || '{}', 'none', now, now); syncLegacyOrderAggregate(id); const terms = JSON.parse(cur.payment_terms_json || '{}'); initializeOrderPaymentTerms(id, terms.kind || 'upfront_50', terms.customDepositCents || 0); syncOrderToFinance(db.prepare('SELECT * FROM orders WHERE id=?').get(id)); db.exec('COMMIT'); } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; } res.status(201).json({ ok: true, order: order(id) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
}
