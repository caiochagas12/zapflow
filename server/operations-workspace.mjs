import { db, localDate, uid, aoAbrirUnidade } from './db.mjs';
import { listOrderLines, syncLegacyOrderAggregate } from './order-lines.mjs';
import { productionSummary } from './production-workflow.mjs';
import { orderWithFinancialAccess } from './order-financial-workflow.mjs';
import { initializeOrderPaymentTerms } from './order-financial-workflow.mjs';
import { syncOrderToFinance } from './finance-v3.mjs';
import { clienteNoAlcanceDoModulo, clienteVisivel, pessoasDoAlcance } from './alcance.mjs';
import { artworkTasks, assertProductionAssetsReady } from './order-assets.mjs';
import { pode } from './permissoes.mjs';

const WAITING_PRODUCTION_STAGES = ['recebido', 'preparo', 'aprovacao', 'fila_producao'];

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
const orderVisible = (req, o) => {
  if (!req) return true;
  if (o.contact_id) return clienteNoAlcanceDoModulo(req, 'funil', db.prepare('SELECT id, vendedor_id, atendente_id, setor_id FROM contacts WHERE id=?').get(o.contact_id));
  const people = pessoasDoAlcance(req, 'funil');
  return !people || Boolean(o.responsible_id && people.has(o.responsible_id));
};
const readyForPickup = (o, summary = productionSummary(o.id)) => {
  const lines = summary.lines || [];
  return lines.length > 0 && lines.every((line) => Number(line.ordered_qty || 0) > Number(line.cancelled_qty || 0) && Number(line.completed_qty || 0) >= Number(line.ordered_qty || 0) - Number(line.cancelled_qty || 0) && ['conferencia', 'embalagem', 'entrega', 'concluido'].includes(line.production_stage || o.op_stage));
};

export function workspaceSummary(req = null) {
  const today = localDate();
  const orders = db.prepare("SELECT * FROM orders WHERE op_stage!='cancelado' AND (op_stage!='concluido' OR logistics_state IN ('retirada','entrega')) ORDER BY COALESCE(expected_delivery_at, deadline_at), created_at").all().filter((o) => orderVisible(req, o));
  const active = orders;
  const linesByOrder = new Map(active.map((o) => [o.id, listOrderLines(o.id)]));
  const productionByOrder = new Map(active.map((o) => [o.id, productionSummary(o.id)]));
  const lineQty = (o) => (linesByOrder.get(o.id) || []).reduce((sum, l) => sum + Math.max(0, Number(l.remaining_qty ?? Number(l.ordered_qty || 0) - Number(l.completed_qty || 0) - Number(l.cancelled_qty || 0))), 0);
  const notCompleted = (o) => productionByOrder.get(o.id).order_stage !== 'concluido';
  const due = active.filter((o) => notCompleted(o) && String(o.expected_delivery_at || o.deadline_at || '').slice(0, 10) === today);
  const overdue = active.filter((o) => { const d = String(o.expected_delivery_at || o.deadline_at || '').slice(0, 10); return notCompleted(o) && d && d < today; });
  const upcoming = active.filter((o) => { const d = String(o.expected_delivery_at || o.deadline_at || '').slice(0, 10); return notCompleted(o) && d > today; });
  const awaitingPickup = active.filter((o) => notCompleted(o) && o.logistics_state === 'retirada' && readyForPickup(o, productionByOrder.get(o.id)));
  const awaitingQuality = active.filter((o) => o.production_mode === 'item' ? (productionByOrder.get(o.id)?.lines || []).some((line) => line.production_stage === 'conferencia') : o.op_stage === 'conferencia');
  const blocked = active.filter((o) => (productionByOrder.get(o.id)?.blockers || []).length);
  const byProduct = new Map();
  const byCategory = new Map();
  const awaitingProduction = [];
  const activeOrderIds = new Set(active.filter((o) => o.op_stage !== 'concluido').map((o) => o.id));
  const artworkQueue = db.prepare(`SELECT * FROM (${artworkTasks}) WHERE status!='approved'`).all().filter((task) => activeOrderIds.has(task.orderId));
  const artworkToCreate = artworkQueue.filter((task) => task.status === 'create');
  const artworkPending = artworkQueue.filter((task) => task.status === 'pending');
  const artworkRejected = artworkQueue.filter((task) => task.status === 'rejected');
  const artworkRevision = artworkQueue.filter((task) => task.status === 'revision_requested');
  for (const o of active) {
    const lines = linesByOrder.get(o.id) || [];
    const summary = productionByOrder.get(o.id);
    const stageByLine = new Map((summary.lines || []).map((line) => [line.id, line.production_stage || o.op_stage]));
    for (const line of lines) {
      const remaining = Math.max(0, Number(line.remaining_qty ?? (Number(line.ordered_qty || 0) - Number(line.completed_qty || 0) - Number(line.cancelled_qty || 0))));
      const category = line.product_id ? db.prepare('SELECT category FROM products WHERE id=?').get(line.product_id)?.category : null;
      const categoryName = String(category || 'Avulsos');
      const unit = String(line.unit || 'un');
      const key = `${categoryName}\u0000${unit}`;
      const categoryTotal = byCategory.get(key) || { category: categoryName, unit, remaining: 0 };
      categoryTotal.remaining += remaining;
      byCategory.set(key, categoryTotal);
      const productKey = line.item_name || 'Sem produto';
      byProduct.set(productKey, (byProduct.get(productKey) || 0) + remaining);
      const stage = stageByLine.get(line.id) || o.op_stage || 'recebido';
      if (remaining > 0 && WAITING_PRODUCTION_STAGES.includes(stage)) awaitingProduction.push({ orderId: o.id, lineId: line.id, customer_name: o.customer_name, item_name: line.item_name, stage, remaining_qty: remaining, unit });

    }
  }
  const awaitingPacking = active.filter((o) => o.production_mode === 'item' ? (productionByOrder.get(o.id)?.lines || []).some((line) => ['conferencia', 'embalagem', 'separacao'].includes(line.production_stage)) : ['conferencia', 'embalagem', 'separacao'].includes(o.op_stage));
  const compact = (o) => ({ id: o.id, customer_name: o.customer_name, item_name: o.item_name, op_stage: o.op_stage, logistics_state: o.logistics_state, expected_delivery_at: o.expected_delivery_at, deadline_at: o.deadline_at, remaining_qty: lineQty(o) });
  return { today, overdue: overdue.map(compact), dueToday: due.map(compact), upcoming: upcoming.map(compact), blocked: blocked.map(compact), awaitingQuality: awaitingQuality.map(compact), awaitingPacking: awaitingPacking.map(compact), awaitingPickup: awaitingPickup.map(compact), artworkToCreate, artworkPending, artworkRejected, artworkRevision, awaitingProduction, remainingByProduct: [...byProduct].map(([product, remaining]) => ({ product, remaining })), remainingByCategory: [...byCategory.values()].filter((item) => item.remaining > 0) };
}

export function registerOperationsWorkspaceRoutes(app) {
  app.get('/api/operations/workspace', (req, res) => res.json({ ok: true, ...workspaceSummary(req) }));
  app.get('/api/operations/search', (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json({ ok: true, orders: [], proposals: [], customers: [] });
    const like = `%${q}%`;
    const canSeeOrders = req.authType !== 'session' || pode(req.permissoes, 'funil', 'ver');
    const canSeeProposals = req.authType !== 'session' || pode(req.permissoes, 'propostas', 'ver');
    const canSeeCustomers = req.authType !== 'session' || pode(req.permissoes, 'clientes', 'ver');
    const orders = canSeeOrders ? db.prepare(`SELECT o.id, o.customer_name AS title, o.item_name AS subtitle, o.contact_id, o.responsible_id, o.op_stage AS status FROM orders o LEFT JOIN contacts c ON c.id=o.contact_id WHERE o.id LIKE ? OR o.customer_name LIKE ? OR o.item_name LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR EXISTS (SELECT 1 FROM order_lines ol WHERE ol.order_id=o.id AND ol.item_name LIKE ?) ORDER BY o.updated_at DESC, o.id`).all(like, like, like, like, like, like).filter((o) => orderVisible(req, o)).slice(0, 8) : [];
    const proposals = canSeeProposals ? db.prepare(`SELECT p.id, p.title, c.name AS customer_name, c.id AS contact_id, p.amount, p.status FROM proposals p JOIN contacts c ON c.id=p.contact_id WHERE p.id LIKE ? OR p.title LIKE ? OR c.name LIKE ? OR c.phone LIKE ? ORDER BY p.created_at DESC LIMIT 50`).all(like, like, like, like).filter((p) => clienteNoAlcanceDoModulo(req, 'propostas', p.contact_id ? db.prepare('SELECT id, vendedor_id, atendente_id, setor_id FROM contacts WHERE id=?').get(p.contact_id) : null)).slice(0, 8).map((p) => ({ ...p, amount: req.authType === 'session' && req.permissoes?.verValores === false ? null : p.amount })) : [];
    const customers = canSeeCustomers ? db.prepare(`SELECT id, name, phone, email, vendedor_id, atendente_id, setor_id FROM contacts WHERE name LIKE ? OR phone LIKE ? OR email LIKE ? ORDER BY name LIMIT 50`).all(like, like, like).filter((c) => clienteVisivel(req, c)).slice(0, 8).map(({ id, name, phone, email }) => ({ id, name, phone, email })) : [];
    res.json({ ok: true, orders, proposals, customers });
  });
  app.get('/api/operations/orders', (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1); const pageSize = Math.max(1, Math.min(100, Number(req.query.pageSize) || 25));
    const q = String(req.query.q || '').trim(); const clauses = []; const params = [];
    if (q) { clauses.push('(o.customer_name LIKE ? OR o.item_name LIKE ? OR o.id LIKE ? OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = o.contact_id AND (c.name LIKE ? OR c.phone LIKE ?)) OR EXISTS (SELECT 1 FROM order_lines ol WHERE ol.order_id=o.id AND ol.item_name LIKE ?))'); params.push(...Array(6).fill(`%${q}%`)); }
    for (const [field, query] of [['logistics_state', 'logistics'], ['responsible_id', 'responsible']]) if (req.query[query]) { clauses.push(`o.${field} = ?`); params.push(String(req.query[query])); }
    if (req.query.product) { clauses.push("EXISTS (SELECT 1 FROM order_lines ol WHERE ol.order_id=o.id AND (ol.product_id=? OR ol.item_name LIKE ? OR COALESCE((SELECT p.category FROM products p WHERE p.id=ol.product_id), 'Avulsos')=?))"); params.push(String(req.query.product), `%${String(req.query.product)}%`, String(req.query.product)); }
    if (req.query.category) {
      clauses.push("EXISTS (SELECT 1 FROM order_lines ol LEFT JOIN products p ON p.id=ol.product_id WHERE ol.order_id=o.id AND COALESCE(NULLIF(p.category,''),'Avulsos')=? AND COALESCE(NULLIF(ol.unit,''),'un')=? AND ol.ordered_qty-ol.completed_qty-ol.cancelled_qty>0)");
      params.push(String(req.query.category), String(req.query.unit || 'un'));
    }
    if (req.query.priority) { clauses.push('o.production_priority = ?'); params.push(String(req.query.priority)); }
    const artworkStatus = req.query.artwork || (req.query.approval === 'pending' ? 'pending' : '');
    if (['create', 'pending', 'rejected', 'revision_requested'].includes(artworkStatus)) {
      clauses.push(`o.op_stage NOT IN ('cancelado','concluido') AND EXISTS (SELECT 1 FROM (${artworkTasks}) task WHERE task.orderId=o.id AND task.status=?)`);
      params.push(artworkStatus);
    }
    if (req.query.production === 'waiting') {
      clauses.push(`o.op_stage!='concluido' AND EXISTS (SELECT 1 FROM order_lines wl WHERE wl.order_id=o.id AND COALESCE(wl.production_stage,o.op_stage) IN (${WAITING_PRODUCTION_STAGES.map(() => '?').join(',')}) AND (wl.ordered_qty-wl.completed_qty-wl.cancelled_qty)>0)`);
      params.push(...WAITING_PRODUCTION_STAGES);
    }
    const stage = String(req.query.stage || '');
    const stageSet = new Set(String(req.query.stageSet || '').split(',').map((s) => s.trim()).filter((s) => /^[a-z0-9_-]+$/i.test(s)));
    const activeOnly = ['overdue', 'today', 'upcoming'].includes(String(req.query.deadline || '')) || req.query.logistics === 'retirada';
    if (req.query.deadline === 'overdue') { clauses.push("substr(COALESCE(o.expected_delivery_at, o.deadline_at),1,10) < ?"); params.push(localDate()); }
    if (req.query.deadline === 'today') { clauses.push("substr(COALESCE(o.expected_delivery_at, o.deadline_at),1,10) = ?"); params.push(localDate()); }
    if (req.query.deadline === 'upcoming') { clauses.push("substr(COALESCE(o.expected_delivery_at, o.deadline_at),1,10) > ?"); params.push(localDate()); }
    if (req.query.blocked === 'true') { clauses.push("EXISTS (SELECT 1 FROM production_blockers pb WHERE pb.order_id = o.id AND pb.status = 'open')"); }
    if (req.query.payment === 'open') { clauses.push("EXISTS (SELECT 1 FROM fin_entries f WHERE f.origin_type = 'order' AND f.origin_ref_id = o.id AND f.status IN ('pending','partial','overdue'))"); }
    if (req.query.from) { clauses.push("substr(COALESCE(o.expected_delivery_at, o.deadline_at),1,10) >= ?"); params.push(String(req.query.from).slice(0, 10)); }
    if (req.query.to) { clauses.push("substr(COALESCE(o.expected_delivery_at, o.deadline_at),1,10) <= ?"); params.push(String(req.query.to).slice(0, 10)); }
    const summaryCache = new Map(); const summaryFor = (o) => { if (!summaryCache.has(o.id)) summaryCache.set(o.id, productionSummary(o.id)); return summaryCache.get(o.id); };
    clauses.push("o.op_stage!='cancelado'");
    const sort = String(req.query.sort || '').toLowerCase();
    const orderBy = sort === 'created_desc'
      ? 'o.created_at DESC, o.id DESC'
      : `COALESCE(o.expected_delivery_at, o.deadline_at, o.created_at) ${sort === 'desc' ? 'DESC' : 'ASC'}, o.id`;
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const visibleRows = db.prepare(`SELECT o.* FROM orders o ${where} ORDER BY ${orderBy}`).all(...params)
      .filter((o) => orderVisible(req, o) && (!activeOnly || summaryFor(o).order_stage !== 'concluido') && (String(req.query.logistics || '') !== 'retirada' || readyForPickup(o, summaryFor(o))));
    const stageCounts = Object.create(null);
    const allRows = visibleRows.filter((o) => {
      const production = summaryFor(o);
      const effectiveStage = production.order_stage;
      stageCounts[effectiveStage] = (stageCounts[effectiveStage] || 0) + 1;
      if (stage && stage !== effectiveStage) return false;
      if (!stageSet.size) return true;
      if (effectiveStage === 'concluido' || production.mode !== 'item') return stageSet.has(effectiveStage);
      return production.lines.some((line) => stageSet.has(line.production_stage));
    });
    const total = allRows.length;
    const rows = allRows.slice((page - 1) * pageSize, page * pageSize).map((o) => {
      const production = summaryFor(o);
      const productionInProgress = !production.complete && production.lines.some((line) => line.production_stage === 'em_producao' && Number(line.remaining_qty) > 0);
      return orderWithFinancialAccess(req, {
        ...o,
        items: listOrderLines(o.id),
        logistics_display_state: productionInProgress ? 'em_andamento' : o.logistics_state || 'preparacao',
      }, production);
    });
    res.json({ ok: true, page, pageSize, total, pages: Math.ceil(total / pageSize), stageTotal: visibleRows.length, stageCounts, orders: rows });
  });
  app.patch('/api/orders/:id/logistics', (req, res) => { try { const cur = order(req.params.id); if (!cur) bad('Pedido não encontrado.', 404); const state = String(req.body?.state || ''); if (!LOGISTICS_STATES.includes(state)) bad('Estado logístico inválido.'); if (!validDate(req.body?.expectedDeliveryAt) || !validDate(req.body?.actualDeliveryAt)) bad('Data logística inválida.'); if (state === 'entregue') { assertProductionAssetsReady(cur.id, 'concluido'); const summary = productionSummary(cur.id); if (summary.blockers.length) bad('Resolva os bloqueios antes de registrar a entrega.', 409); if (summary.remaining_qty > 0) bad('O pedido ainda possui quantidade pendente.', 409); if (!summary.complete) bad('Conclua a produção antes de registrar a entrega.', 409); } const now = new Date().toISOString(); db.exec('BEGIN'); try { db.prepare("UPDATE orders SET logistics_state=?, expected_delivery_at=?, actual_delivery_at=?, delivery_recipient=?, updated_at=?, production_reopened=CASE WHEN ?='entregue' THEN 0 ELSE production_reopened END, aggregate_version=aggregate_version+CASE WHEN ?='entregue' AND production_reopened=1 THEN 1 ELSE 0 END WHERE id=?").run(state, req.body?.expectedDeliveryAt || cur.expected_delivery_at || null, req.body?.actualDeliveryAt || (state === 'entregue' ? now : cur.actual_delivery_at || null), req.body?.recipient || cur.delivery_recipient || null, now, state, state, cur.id); db.prepare('INSERT INTO order_logistics_history (id, order_id, from_state, to_state, expected_delivery_at, actual_delivery_at, recipient, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(uid('log'), cur.id, cur.logistics_state || 'preparacao', state, req.body?.expectedDeliveryAt || cur.expected_delivery_at || null, req.body?.actualDeliveryAt || null, req.body?.recipient || null, actor(req), now); db.exec('COMMIT'); } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; } res.json({ ok: true, order: order(cur.id), history: db.prepare('SELECT * FROM order_logistics_history WHERE order_id = ? ORDER BY created_at DESC').all(cur.id) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
  app.get('/api/orders/:id/logistics', (req, res) => { const cur = order(req.params.id); if (!cur) return res.status(404).json({ ok: false, error: 'Pedido não encontrado.' }); res.json({ ok: true, logistics: { state: cur.logistics_state || 'preparacao', expectedDeliveryAt: cur.expected_delivery_at, actualDeliveryAt: cur.actual_delivery_at, recipient: cur.delivery_recipient }, history: db.prepare('SELECT * FROM order_logistics_history WHERE order_id = ? ORDER BY created_at DESC').all(cur.id) }); });
  app.post('/api/orders/:id/duplicate', (req, res) => { try { const cur = order(req.params.id); if (!cur) bad('Pedido não encontrado.', 404); const lines = listOrderLines(cur.id); if (!lines.length) bad('Pedido sem itens.'); const id = uid('ord'); const now = new Date().toISOString(); db.exec('BEGIN'); try { db.prepare('INSERT INTO orders (id, contact_id, customer_name, product_id, variant_id, item_name, quantity, total_amount, op_stage, notes, stock_state, created_at, logistics_state, responsible_id, subtotal_cents, discount_cents, freight_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, cur.contact_id, cur.customer_name, cur.product_id, cur.variant_id, cur.item_name, cur.quantity, cur.total_amount, 'recebido', cur.notes || '', 'none', now, 'preparacao', req.body?.responsibleId || cur.responsible_id || null, cur.subtotal_cents, cur.discount_cents || 0, cur.freight_cents || 0); for (const l of lines) db.prepare('INSERT INTO order_lines (id, order_id, product_id, variant_id, item_name, ordered_qty, completed_qty, cancelled_qty, unit, unit_price_cents, line_total_cents, unit_cost_cents, cost_status, composition_json, stock_state, legacy_order_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)').run(uid('line'), id, l.product_id, l.variant_id, l.item_name, l.ordered_qty, l.unit, l.unit_price_cents, l.line_total_cents, l.unit_cost_cents, l.cost_status, l.composition_json || '{}', 'none', now, now); syncLegacyOrderAggregate(id); const terms = JSON.parse(cur.payment_terms_json || '{}'); initializeOrderPaymentTerms(id, terms.kind || 'upfront_50', terms.customDepositCents || 0); syncOrderToFinance(db.prepare('SELECT * FROM orders WHERE id=?').get(id)); db.exec('COMMIT'); } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; } res.status(201).json({ ok: true, order: order(id) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
}
