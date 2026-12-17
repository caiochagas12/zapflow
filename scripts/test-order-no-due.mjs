import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 para usar o banco isolado em memória.');
}

const { db, uid } = await import('../server/db.mjs');
const { syncOrderToFinance, migrateLegacyFinanceToV3, registerEntryPayment } = await import('../server/finance-v3.mjs');

const finColumns = new Set(db.prepare('PRAGMA table_info(fin_entries)').all().map((column) => column.name));
if (!finColumns.has('vencimento_original')) db.exec('ALTER TABLE fin_entries ADD COLUMN vencimento_original TEXT');
if (!finColumns.has('processo_id')) db.exec('ALTER TABLE fin_entries ADD COLUMN processo_id TEXT');
const orderColumns = new Set(db.prepare('PRAGMA table_info(orders)').all().map((column) => column.name));
if (!orderColumns.has('expected_delivery_at')) db.exec('ALTER TABLE orders ADD COLUMN expected_delivery_at TEXT');
if (!orderColumns.has('deadline_at')) db.exec('ALTER TABLE orders ADD COLUMN deadline_at TEXT');

const today = new Date().toISOString().slice(0, 10);
const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const makeOrder = (id) => ({ id, item_name: 'Pedido de teste', customer_name: 'Teste', total_amount: 100, created_at: `${yesterday}T12:00:00.000Z` });

// Pedido novo sem prazo: competência fica preservada e a ausência de vencimento não vence.
const fresh = makeOrder(uid('ord'));
const freshId = syncOrderToFinance(fresh);
let entry = db.prepare('SELECT * FROM fin_entries WHERE id=?').get(freshId);
assert.equal(entry.competence_date, yesterday);
assert.equal(entry.due_date, '');
assert.notEqual(entry.status, 'overdue');

// Registro legado criado pelo sync antigo: pagamento parcial e migração devem remover o vencimento artificial.
const legacy = makeOrder(uid('ord'));
const legacyId = uid('fent');
db.prepare(`INSERT INTO orders (id, customer_name, item_name, quantity, total_amount, created_at) VALUES (?, ?, ?, 1, 100, ?)`).run(legacy.id, legacy.customer_name, legacy.item_name, legacy.created_at);
db.prepare(`INSERT INTO fin_entries (id, entry_type, status, title, category_name, cost_type, account_id, order_id, origin_type, origin_ref_id, amount_cents, paid_cents, refunded_cents, currency, fx_rate, competence_date, due_date, paid_at, created_by, created_at, updated_at, vencimento_original, processo_id) VALUES (?, 'income', 'overdue', 'Pedido legado', 'Vendas', 'revenue', 'acc_main', ?, 'order', ?, 10000, 0, 0, 'BRL', 1, ?, ?, NULL, 'order_sync', ?, ?, NULL, NULL)`).run(legacyId, legacy.id, legacy.id, yesterday, yesterday, legacy.created_at, legacy.created_at);
registerEntryPayment(legacyId, { amount: 20, method: 'pix' });
migrateLegacyFinanceToV3();
entry = db.prepare('SELECT * FROM fin_entries WHERE id=?').get(legacyId);
assert.equal(entry.due_date, '');
assert.equal(entry.status, 'partial');

// Prazo explícito anterior à competência continua vencido.
const explicit = makeOrder(uid('ord'));
const explicitId = syncOrderToFinance({ ...explicit, due_date: yesterday });
db.prepare("UPDATE fin_entries SET competence_date=?, due_date=?, vencimento_original=?, processo_id=NULL, status='overdue' WHERE id=?").run(today, yesterday, yesterday, explicitId);
migrateLegacyFinanceToV3();
entry = db.prepare('SELECT * FROM fin_entries WHERE id=?').get(explicitId);
assert.equal(entry.due_date, yesterday);
assert.equal(entry.status, 'overdue');

console.log('OK: sem prazo não vence; legado volta a parcial; prazo explícito segue vencido.');
