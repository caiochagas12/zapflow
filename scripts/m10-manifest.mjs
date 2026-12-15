import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
const d = new DatabaseSync('/app/data/crm.sqlite', { readOnly: true });
const tables = new Set(d.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name));
const count = t => tables.has(t) ? d.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n : null;
if (process.argv[2] === 'seed') {
  const productCols = d.prepare('PRAGMA table_info(products)').all().map(x=>x.name);
  console.log(JSON.stringify({tables:[...tables],productCols,orderCols:d.prepare('PRAGMA table_info(orders)').all().map(x=>x.name),finCols:d.prepare('PRAGMA table_info(fin_entries)').all().map(x=>x.name),stockCols:d.prepare('PRAGMA table_info(stock_movements)').all().map(x=>x.name)}));
} else {
  assert.equal(count('order_line_migration_issues'), 0);
  assert.equal(count('orders'), count('order_lines'));
  for (const [id, amount, paid, status] of [['m10-o-paid', 20000, 7000, 'partial'], ['m10-o-open', 10000, 0, 'pending']]) {
    const entries = d.prepare("SELECT * FROM fin_entries WHERE order_id=? OR (origin_type='order' AND origin_ref_id=?)").all(id, id);
    assert.equal(entries.length, 1);
    const entry = entries[0];
    assert.deepEqual([entry.order_id, entry.origin_ref_id, entry.entry_type, entry.amount_cents, entry.paid_cents, entry.status], [id,id,'income',amount,paid,status]);
    assert.deepEqual(d.prepare('SELECT line_total_cents FROM order_lines WHERE legacy_order_id=?').all(id).map(x=>x.line_total_cents), [amount]);
  }
  assert.equal(count('fin_entry_payments'), 1);
  assert.equal(d.prepare("SELECT amount_cents FROM fin_entry_payments WHERE id='m10-pay-1' AND entry_id='m10-fin-paid'").get().amount_cents, 7000);
  assert.equal(count('stock_movements'), 2);
  assert.equal(d.prepare("SELECT count(*) n FROM products WHERE id='m10-p' AND stock=12 AND reserved_stock=2").get().n, 1);
  assert.equal(d.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(d.prepare('PRAGMA foreign_key_check').all().length, 0);
  console.log(JSON.stringify({orders:count('orders'),lines:count('order_lines'),issues:count('order_line_migration_issues'),finance:count('fin_entries'),financeRows:d.prepare('SELECT id,origin_type,origin_ref_id,order_id,entry_type,status,amount_cents,paid_cents FROM fin_entries ORDER BY id').all(),payments:count('fin_entry_payments'),stockMovements:count('stock_movements'),stockRows:d.prepare('SELECT id,product_id,movement_type,quantity,stock_before,stock_after,dedupe_key FROM stock_movements ORDER BY id').all(),products:d.prepare('SELECT id,stock,reserved_stock FROM products ORDER BY id').all(),integrity:d.prepare('PRAGMA integrity_check').get().integrity_check,fk:d.prepare('PRAGMA foreign_key_check').all().length}));
}
d.close();
