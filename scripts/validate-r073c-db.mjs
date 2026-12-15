import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';

const file = process.argv[2] || '/app/data/crm.sqlite';
const expected = JSON.parse(process.env.EXPECTED_MANIFEST || '{}');
const required = ['orders', 'orderLines', 'migrationIssues', 'orderTotalCents', 'financialEntries', 'payments', 'inventoryMovements', 'attachments'];
if (required.some((key) => !Number.isSafeInteger(expected[key]) || expected[key] < 0)) throw new Error(`EXPECTED_MANIFEST requires nonnegative integer values for ${required.join(', ')}`);
const db = new DatabaseSync(file, { readOnly: true });
const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((x) => x.name));
const count = (table) => tables.has(table) ? Number(db.prepare(`SELECT COUNT(*) n FROM "${table}"`).get().n) : null;
const columns = (table) => tables.has(table) ? new Set(db.prepare(`PRAGMA table_info("${table}")`).all().map((x) => x.name)) : new Set();
const has = (table, col) => columns(table).has(col);
const totals = (table, field) => has(table, field) ? Number(db.prepare(`SELECT COALESCE(SUM("${field}"),0) n FROM "${table}"`).get().n) : null;
const orders = count('orders');
const lines = count('order_lines');
const issues = count('order_line_migration_issues');
const snapshots = tables.has('order_item_snapshots') ? db.prepare('SELECT order_id, unit_cost, composition_json FROM order_item_snapshots ORDER BY order_id').all() : [];
const failures = [];
const dataDir = path.basename(path.dirname(file)) === 'unidades' ? path.dirname(path.dirname(file)) : path.dirname(file);
const assets = path.resolve(dataDir, 'media', 'orders');
for (const table of ['orders', 'order_lines', 'order_line_migration_issues', 'fin_entries', 'fin_entry_payments', 'stock_movements', 'products', 'order_attachments']) {
  if (!tables.has(table)) failures.push(`Missing table: ${table}`);
}
if (tables.has('order_attachments')) {
  for (const row of db.prepare('SELECT id, storage_relpath, size_bytes, sha256 FROM order_attachments').iterate()) {
    const full = path.resolve(assets, row.storage_relpath);
    if (!full.startsWith(assets + path.sep) || !fs.existsSync(full) ||
        !fs.realpathSync(full).startsWith(fs.realpathSync(assets) + path.sep) ||
        fs.statSync(full).size !== row.size_bytes ||
        crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex') !== row.sha256) {
      failures.push('Invalid attachment: ' + row.id);
    }
  }
}
const result = {
  attachments: count('order_attachments'),
  file, orders, orderLines: lines, migrationIssues: issues,
  orderTotalCents: has('orders', 'total_amount') ? Math.round(Number(db.prepare('SELECT COALESCE(SUM(total_amount),0) n FROM orders WHERE total_amount >= 0').get().n) * 100) : null,
  financialEntries: count('fin_entries'), financialTotalCents: totals('fin_entries', 'amount_cents'),
  inventoryMovements: count('stock_movements'), inventoryBalances: count('products'),
  inventoryStock: totals('products', 'stock'), reservedStock: totals('products', 'reserved_stock'),
  payments: count('fin_entry_payments'), paidCents: totals('fin_entries', 'paid_cents'),
  snapshotHash: crypto.createHash('sha256').update(JSON.stringify(snapshots)).digest('hex'),
  integrity: db.prepare('PRAGMA integrity_check').get().integrity_check,
  foreignKeyViolations: db.prepare('PRAGMA foreign_key_check').all().length,
  journalMode: db.prepare('PRAGMA journal_mode').get().journal_mode,
  databaseSha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
};
db.close();
for (const key of Object.keys(expected)) {
  if (expected[key] !== undefined && result[key] !== expected[key]) failures.push(`${key}: expected ${expected[key]}, got ${result[key]}`);
}
if (result.integrity !== 'ok') failures.push(`integrity: ${result.integrity}`);
if (result.foreignKeyViolations !== 0) failures.push(`foreignKeyViolations: ${result.foreignKeyViolations}`);
console.log(JSON.stringify({ ok: failures.length === 0, result, failures }));
if (failures.length) process.exitCode = 1;
