import { db, aoAbrirUnidade, uid } from './db.mjs';

const CENTS = (value) => Math.round(Number(value || 0) * 100);
const MONEY = (cents) => Math.round(Number(cents || 0)) / 100;

export function initOrderLinesSchema() {
  for (const sql of [
    'ALTER TABLE orders ADD COLUMN items_count INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE orders ADD COLUMN aggregate_version INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE order_item_snapshots ADD COLUMN line_id TEXT',
    'ALTER TABLE order_lines ADD COLUMN production_stage TEXT',
  ]) {
    try { db.exec(sql); } catch {}
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS order_lines (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      product_id TEXT,
      variant_id TEXT,
      item_name TEXT NOT NULL,
      ordered_qty REAL NOT NULL CHECK (ordered_qty > 0),
      completed_qty REAL NOT NULL DEFAULT 0 CHECK (completed_qty >= 0),
      cancelled_qty REAL NOT NULL DEFAULT 0 CHECK (cancelled_qty >= 0),
      unit TEXT NOT NULL DEFAULT 'un',
      unit_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_cents >= 0),
      line_total_cents INTEGER NOT NULL DEFAULT 0 CHECK (line_total_cents >= 0),
      unit_cost_cents INTEGER CHECK (unit_cost_cents IS NULL OR unit_cost_cents >= 0),
      production_stage TEXT,
      cost_status TEXT NOT NULL DEFAULT 'unknown' CHECK (cost_status IN ('unknown','estimated','confirmed')),
      composition_json TEXT NOT NULL DEFAULT '[]',
      stock_state TEXT NOT NULL DEFAULT 'none',
      legacy_order_id TEXT UNIQUE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK (completed_qty + cancelled_qty <= ordered_qty)
    );
    CREATE TABLE IF NOT EXISTS order_line_exchanges (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      original_line_id TEXT NOT NULL,
      replacement_line_id TEXT NOT NULL,
      original_snapshot_json TEXT NOT NULL,
      replacement_snapshot_json TEXT NOT NULL,
      old_total_cents INTEGER NOT NULL CHECK (old_total_cents >= 0),
      new_total_cents INTEGER NOT NULL CHECK (new_total_cents >= 0),
      actor TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(order_id, original_line_id)
    );
    CREATE INDEX IF NOT EXISTS idx_order_line_exchanges_order ON order_line_exchanges(order_id, created_at, id);
    CREATE INDEX IF NOT EXISTS idx_order_lines_order ON order_lines(order_id, created_at);
    CREATE TABLE IF NOT EXISTS order_line_migration_issues (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      issue_code TEXT NOT NULL,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(order_id, issue_code)
    );
  `);
  backfillLegacyOrders();
}

function legacyCost(order) {
  let snap = null;
  try { snap = db.prepare('SELECT * FROM order_item_snapshots WHERE order_id = ? ORDER BY created_at ASC LIMIT 1').get(order.id); } catch {}
  if (!snap) return { cents: null, status: 'unknown', composition: '[]' };
  return { cents: snap.cost_known === 0 ? null : CENTS(snap.unit_cost), status: snap.cost_known === 0 ? 'unknown' : 'confirmed', composition: snap.composition_json || '[]' };
}

export function backfillLegacyOrders() {
  const orders = db.prepare("SELECT * FROM orders WHERE NOT EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = orders.id)").all();
  const insert = db.prepare(`INSERT OR IGNORE INTO order_lines
    (id, order_id, product_id, variant_id, item_name, ordered_qty, unit, unit_price_cents,
     line_total_cents, unit_cost_cents, cost_status, composition_json, legacy_order_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const order of orders) {
    const qty = Number(order.quantity);
    const totalCents = CENTS(order.total_amount);
    if (!(qty > 0) || !Number.isFinite(totalCents) || totalCents < 0) {
      db.prepare(`INSERT OR IGNORE INTO order_line_migration_issues (id, order_id, issue_code, details, created_at)
        VALUES (?, ?, 'invalid_legacy_order', ?, ?)`).run(uid('olmi'), order.id, JSON.stringify({ quantity: order.quantity, total_amount: order.total_amount }), new Date().toISOString());
      continue;
    }
    const cost = legacyCost(order);
    const now = order.created_at || new Date().toISOString();
    insert.run(uid('oline'), order.id, order.product_id || null, order.variant_id || null, order.item_name || 'Pedido', qty,
      'un', Math.floor(totalCents / qty), totalCents, cost.cents, cost.status, cost.composition, order.id, now, now);
  }
  db.prepare(`UPDATE orders SET items_count = (SELECT COUNT(*) FROM order_lines WHERE order_id = orders.id)
    WHERE EXISTS (SELECT 1 FROM order_lines WHERE order_id = orders.id)`).run();
}

export function listOrderLines(orderId) {
  return db.prepare('SELECT * FROM order_lines WHERE order_id = ? ORDER BY created_at, rowid').all(orderId);
}

export function listOrderLineExchanges(orderId) {
  return db.prepare('SELECT * FROM order_line_exchanges WHERE order_id = ? ORDER BY created_at, id').all(orderId).map(entry => ({ ...entry, action: entry.original_snapshot_json === 'null' ? 'add' : entry.replacement_snapshot_json === 'null' ? 'remove' : 'replace' }));
}

export function calculateOrderLineExchange(oldTotalCents, originalCents, replacementCents, netPaidCents) {
  for (const value of [oldTotalCents, originalCents, replacementCents, netPaidCents]) {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Valores em centavos devem ser inteiros seguros não negativos.');
  }
  const newTotalCents = oldTotalCents - originalCents + replacementCents;
  if (!Number.isSafeInteger(newTotalCents) || newTotalCents < 0) throw new RangeError('Total após troca inválido.');
  return { newTotalCents, amountDueCents: Math.max(newTotalCents - netPaidCents, 0), creditCents: Math.max(netPaidCents - newTotalCents, 0) };
}

export function ordersWithLines(orders) {
  const byOrder = new Map();
  if (orders.length) {
    const rows = db.prepare(`SELECT * FROM order_lines WHERE order_id IN (${orders.map(() => '?').join(',')}) ORDER BY created_at, rowid`).all(...orders.map((o) => o.id));
    for (const row of rows) (byOrder.get(row.order_id) || (byOrder.set(row.order_id, []), byOrder.get(row.order_id))).push(row);
  }
  return orders.map((order) => ({ ...order, items_count: Number(order.items_count || byOrder.get(order.id)?.length || 1), items: byOrder.get(order.id) || [] }));
}

export function normalizeOrderItems(payload = {}) {
  const raw = Array.isArray(payload.items) && payload.items.length ? payload.items : [payload];
  const lines = raw.map((item, index) => {
    const qty = Number(item.quantity ?? item.ordered_qty ?? 1);
    if (!(qty > 0) || !Number.isFinite(qty)) throw Object.assign(new Error(`Quantidade inválida no item ${index + 1}.`), { statusCode: 400 });
    const explicitTotal = item.total_amount !== undefined && item.total_amount !== '' ? CENTS(item.total_amount) : null;
    const unitCents = item.unit_price_cents !== undefined ? Number(item.unit_price_cents)
      : item.unit_price !== undefined ? CENTS(item.unit_price)
        : item.product_price !== undefined ? CENTS(item.product_price) : null;
    if (unitCents !== null && (!Number.isSafeInteger(unitCents) || unitCents < 0)) throw Object.assign(new Error(`Preço unitário inválido no item ${index + 1}.`), { statusCode: 400 });
    const lineTotal = explicitTotal !== null ? explicitTotal : Math.round((unitCents ?? 0) * qty);
    if (!Number.isSafeInteger(lineTotal) || lineTotal < 0) throw Object.assign(new Error(`Valor inválido no item ${index + 1}.`), { statusCode: 400 });
    return { ...item, quantity: qty, unit_price_cents: unitCents ?? Math.floor(lineTotal / qty), line_total_cents: lineTotal };
  });
  const totalCents = lines.reduce((sum, line) => sum + line.line_total_cents, 0);
  if (!Number.isSafeInteger(totalCents)) throw Object.assign(new Error('Total do pedido inválido.'), { statusCode: 400 });
  return { lines, totalCents };
}

export function insertOrderLines(orderId, lines, now) {
  const insert = db.prepare(`INSERT INTO order_lines
    (id, order_id, product_id, variant_id, item_name, ordered_qty, unit, unit_price_cents, line_total_cents,
     unit_cost_cents, cost_status, composition_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  return lines.map((line) => {
    const id = uid('oline');
    const specification = String(line.specification || '').trim();
    const composition = specification || line.personalization_required || line.artwork_approval_required ? JSON.stringify({ specification, personalizationRequired: Boolean(line.personalization_required), artworkApprovalRequired: Boolean(line.artwork_approval_required) }) : '[]';
    insert.run(id, orderId, line.product_id || null, line.variant_id || null, line.item_name || 'Pedido', line.quantity,
      line.unit || 'un', line.unit_price_cents, line.line_total_cents, line.unit_cost_cents ?? null,
      line.cost_status || (line.unit_cost_cents !== undefined ? 'confirmed' : 'unknown'), composition, now, now);
    return db.prepare('SELECT * FROM order_lines WHERE id = ?').get(id);
  });
}

export function syncLegacyOrderAggregate(orderId) {
  const lines = listOrderLines(orderId);
  if (!lines.length) return null;
  const first = lines[0];
  const subtotalCents = lines.reduce((sum, line) => sum + Number(line.line_total_cents || 0), 0);
  const adjustment = db.prepare('SELECT discount_cents, freight_cents FROM orders WHERE id=?').get(orderId);
  const totalCents = subtotalCents - Number(adjustment.discount_cents || 0) + Number(adjustment.freight_cents || 0);
  if (!Number.isSafeInteger(totalCents) || totalCents < 0 || Number(adjustment.discount_cents || 0) > subtotalCents) throw Object.assign(new Error('Desconto excede o subtotal do pedido.'), { statusCode: 400 });
  db.prepare(`UPDATE orders SET product_id=?, variant_id=?, item_name=?, quantity=?, total_amount=?, unit_cost=?, total_cost=?, items_count=?, aggregate_version=aggregate_version+1, updated_at=? WHERE id=?`)
    .run(first.product_id, first.variant_id, lines.length === 1 ? first.item_name : `${first.item_name} (+${lines.length - 1} itens)`, first.ordered_qty,
      MONEY(totalCents), first.unit_cost_cents === null ? 0 : MONEY(first.unit_cost_cents),
      lines.reduce((sum, line) => sum + (line.unit_cost_cents === null ? 0 : Number(line.unit_cost_cents || 0) * Number(line.ordered_qty || 0)), 0) / 100,
      lines.length, new Date().toISOString(), orderId);
  db.prepare("UPDATE order_lines SET production_stage=(SELECT op_stage FROM orders WHERE id=?) WHERE order_id=? AND production_stage IS NULL AND (SELECT production_mode FROM orders WHERE id=?)='item'")
    .run(orderId, orderId, orderId);
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
}

aoAbrirUnidade(initOrderLinesSchema);
