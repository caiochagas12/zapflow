import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

assert.equal(process.argv[2], '--seed-disposable', 'Somente em volume legado descartável');
const db = new DatabaseSync('/app/data/crm.sqlite');
assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='order_lines'").get(), undefined, 'Base já migrada');
const now = '2026-12-15T12:00:00.000Z';
const ids = ['m10-c','m10-p','m10-o-paid','m10-o-open','m10-fin-paid','m10-pay-1','m10-stock-1','m10-stock-2'];
const seeded = db.prepare("SELECT COUNT(*) n FROM orders WHERE id IN ('m10-o-paid','m10-o-open')").get().n === 2;
if (!seeded) {
  for (const id of ids) {
    const table = id.startsWith('m10-c') ? 'contacts' : id === 'm10-p' ? 'products' : id.startsWith('m10-o') ? 'orders' : id.startsWith('m10-fin') ? 'fin_entries' : id.startsWith('m10-pay') ? 'fin_entry_payments' : 'stock_movements';
    assert.equal(db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE id=?`).get(id).n, 0, `fixture ID ${id} já existe`);
  }
}

db.exec('BEGIN IMMEDIATE');
try { if (!seeded) {
  db.prepare("INSERT INTO contacts (id,name,phone,stage,niche,deal_value,dossier_json,created_at) VALUES ('m10-c','Cliente M10','5511999000100','novo','geral',0,'{}',?)").run(now);
  db.prepare("INSERT INTO products (id,name,category,price,stock,created_at,cost,unit,track_stock,reserved_stock) VALUES ('m10-p','Produto M10','Sintético',100,12,?,20,'un',1,2)").run(now);
  db.prepare("INSERT INTO orders (id,contact_id,customer_name,product_id,item_name,quantity,total_amount,op_stage,notes,created_at,payment_status,stock_state,unit_cost,total_cost) VALUES ('m10-o-paid','m10-c','Cliente M10','m10-p','Produto M10',2,200,'recebido','pagamento parcial',?,'partial','none',20,40),('m10-o-open','m10-c','Cliente M10','m10-p','Produto M10',1,100,'recebido','a receber',?,'pending','none',20,20)").run(now, now);
  db.prepare("INSERT INTO fin_entries (id,entry_type,status,title,category_name,cost_type,contact_id,order_id,origin_type,origin_ref_id,amount_cents,paid_cents,currency,fx_rate,competence_date,due_date,created_by,created_at,updated_at) VALUES ('m10-fin-paid','income','partial','Parcela parcial','Vendas','revenue','m10-c','m10-o-paid','order','m10-o-paid',20000,7000,'BRL',1,'2026-12-15','2026-12-30','fixture',? ,? )").run(now, now);
  db.prepare("INSERT INTO fin_entry_payments (id,entry_id,kind,amount_cents,method,paid_at,created_by,created_at) VALUES ('m10-pay-1','m10-fin-paid','payment',7000,'pix',?,'fixture',?)").run(now, now);
  db.prepare("INSERT INTO stock_movements (id,product_id,movement_type,quantity,unit,stock_before,stock_after,reserved_before,reserved_after,unit_cost,total_cost,reference_type,reference_id,dedupe_key,actor,created_at) VALUES ('m10-stock-1','m10-p','in',12,'un',0,12,0,0,20,240,'manual','m10-seed','m10-seed','fixture',?),('m10-stock-2','m10-p','reserve',2,'un',12,12,0,2,20,40,'order','m10-o-paid','m10-reserve-paid','fixture',?)").run(now, now);
  } db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }

const financial = () => db.prepare("SELECT id,origin_type,origin_ref_id,order_id,entry_type,status,amount_cents,paid_cents FROM fin_entries ORDER BY id").all();
const movements = () => db.prepare('SELECT id,product_id,movement_type,quantity,stock_before,stock_after,dedupe_key FROM stock_movements ORDER BY id').all();
const before = { financial: financial(), movements: movements(), payment: db.prepare('SELECT * FROM fin_entry_payments WHERE id=?').get('m10-pay-1'), product: db.prepare('SELECT stock,reserved_stock FROM products WHERE id=?').get('m10-p') };
assert.equal(before.financial.filter((x) => x.id === 'm10-fin-paid').length, 1);
assert.equal(before.movements.filter((x) => x.id.startsWith('m10-stock-')).length, 2);
assert.equal(before.payment.amount_cents, 7000);
db.close();
console.log(JSON.stringify({ phase: seeded ? 'existing-seed' : 'seeded', before }));
