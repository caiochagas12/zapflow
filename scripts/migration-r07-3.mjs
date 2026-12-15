import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const base = process.env.ZAPFLOW_DATA_DIR || '/tmp/zapflow-r073-data';
fs.mkdirSync(base, { recursive: true });
const root = fs.mkdtempSync(path.join(base, 'run-'));
const dbPath = path.join(root, 'crm.sqlite');
const backupPath = path.join(root, 'legacy-backup.sqlite');
const totalOrders = 10000;
const inconsistent = 2;
const db = new DatabaseSync(dbPath);
db.exec(`CREATE TABLE orders (id TEXT PRIMARY KEY, contact_id TEXT, customer_name TEXT, product_id TEXT, variant_id TEXT, item_name TEXT, quantity REAL, total_amount REAL, op_stage TEXT, notes TEXT, stock_state TEXT, created_at TEXT); CREATE TABLE order_item_snapshots (id TEXT PRIMARY KEY, order_id TEXT, unit_cost REAL, composition_json TEXT, created_at TEXT);`);
const insert = db.prepare('INSERT INTO orders (id, customer_name, item_name, quantity, total_amount, op_stage, notes, stock_state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
const snap = db.prepare('INSERT INTO order_item_snapshots (id, order_id, unit_cost, composition_json, created_at) VALUES (?, ?, ?, ?, ?)');
for (let i = 0; i < totalOrders; i += 1) {
  const id = `legacy-${String(i).padStart(5, '0')}`;
  const invalid = i >= totalOrders - inconsistent;
  insert.run(id, `Cliente sintético ${i}`, `Produto legado ${i % 7}`, invalid ? 0 : (i % 5) + 1, invalid ? -1 : ((i % 97) + 1) * 1.11, i % 11 === 0 ? 'concluido' : i % 13 === 0 ? 'cancelado' : 'recebido', i % 3 === 0 ? 'nota histórica' : '', 'none', new Date(2020, 0, 1 + (i % 365)).toISOString());
  if (i % 4 === 0 && !invalid) snap.run(`snap-${i}`, id, i % 2 ? 0 : 3.25, JSON.stringify({ origem: 'legado', indice: i }), new Date(2020, 0, 1 + (i % 365)).toISOString());
}
db.close();
fs.copyFileSync(dbPath, backupPath);

const manifest = (file) => {
  const conn = new DatabaseSync(file);
  const count = (sql) => Number(conn.prepare(sql).get().n);
  const out = { snapshotsHash: crypto.createHash('sha256').update(JSON.stringify(conn.prepare('SELECT order_id, unit_cost, composition_json FROM order_item_snapshots ORDER BY order_id').all())).digest('hex'), orders: count('SELECT COUNT(*) n FROM orders'), snapshots: count('SELECT COUNT(*) n FROM order_item_snapshots'), totalCents: Math.round(Number(conn.prepare('SELECT COALESCE(SUM(total_amount),0) total FROM orders WHERE total_amount >= 0').get().total) * 100), sha: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') };
  conn.close();
  return out;
};
const legacyManifest = manifest(dbPath);

const processes = [];
const start = () => { const worker = process.env.MIGRATION_WORKER || path.join(process.cwd(), 'scripts/migration-r07-3-worker.mjs'); const p = spawn(process.execPath, [worker], { env: { ...process.env, NODE_ENV: 'production', ZAPFLOW_DATA_DIR: root }, stdio: ['ignore', 'pipe', 'pipe'] }); p.logs = ''; p.stdout.on('data', (b) => { p.logs += b; }); p.stderr.on('data', (b) => { p.logs += b; }); processes.push(p); return p; };
const waitReady = async (child) => { for (let i = 0; i < 12000; i += 1) { if (child.logs.includes('migration-ready')) return; if (child.exitCode !== null) throw new Error(`migrador encerrou (${child.exitCode})\n${child.logs}`); await new Promise((r) => setTimeout(r, 25)); } throw new Error(`migrador não concluiu\n${child.logs}`); };
const stop = (child, signal) => new Promise((resolve) => { if (child.exitCode !== null) return resolve(); child.once('exit', resolve); child.kill(signal); });
const lineCounts = () => { let conn; try { conn = new DatabaseSync(dbPath); const n = Number(conn.prepare("SELECT COUNT(*) n FROM order_lines WHERE legacy_order_id IS NOT NULL").get().n); conn.close(); return n; } catch { try { conn?.close(); } catch {} return 0; } };
const waitProgress = async (child) => { const wal = `${dbPath}-wal`; for (let i = 0; i < 12000; i += 1) { try { if (fs.statSync(wal).size > 1_000_000) return; } catch {} if (child.exitCode !== null) throw new Error(`backfill não iniciou\n${child.logs}`); await new Promise((r) => setTimeout(r, 25)); } throw new Error(`backfill não iniciou\n${child.logs}`); };

let child = start();
await waitProgress(child);
const interruptedWalBytes = fs.statSync(`${dbPath}-wal`).size;
const interruptedAt = null;
assert.ok(interruptedWalBytes > 1_000_000, `interrupção deve ocorrer durante migração (WAL ${interruptedWalBytes})`);
await stop(child, 'SIGKILL');
await new Promise((r) => setTimeout(r, 1000));
child = start();
await waitReady(child);
const migrated = manifest(dbPath);
const conn = new DatabaseSync(dbPath);
const migratedLines = Number(conn.prepare('SELECT COUNT(*) n FROM order_lines').get().n);
const issues = Number(conn.prepare('SELECT COUNT(*) n FROM order_line_migration_issues').get().n);
const integrity = conn.prepare('PRAGMA integrity_check').get().integrity_check;
const foreignKeyViolations = conn.prepare('PRAGMA foreign_key_check').all().length;
const journalMode = conn.prepare('PRAGMA journal_mode').get().journal_mode;
const synchronous = conn.prepare('PRAGMA synchronous').get().synchronous;
const snapshotsHash = migrated.snapshotsHash;
const checkHistory = (state) => {
  for (const key of ['orders', 'snapshots', 'snapshotsHash', 'totalCents']) {
    assert.equal(state[key], legacyManifest[key], key);
  }
};
checkHistory(migrated);
assert.equal(conn.prepare('SELECT SUM(line_total_cents) AS n FROM order_lines').get().n, legacyManifest.totalCents);
conn.close();
assert.equal(migratedLines, totalOrders - inconsistent);
assert.equal(issues, inconsistent);
assert.equal(integrity, 'ok');
assert.equal(foreignKeyViolations, 0);
await stop(child, 'SIGTERM');

child = start();
await waitReady(child);
const second = lineCounts();
assert.equal(second, migratedLines, 'segunda inicialização é idempotente');
await stop(child, 'SIGTERM');

for (const suffix of ['', '-wal', '-shm', '-journal']) {
  const sidecar = `${dbPath}${suffix}`;
  if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
}
fs.copyFileSync(backupPath, dbPath);
const restoredLegacy = manifest(dbPath);
assert.deepEqual(restoredLegacy, legacyManifest, 'backup restaura o manifesto legado');
child = start();
await waitReady(child);
checkHistory(manifest(dbPath));
const restoredLines = lineCounts();
assert.equal(restoredLines, migratedLines, 're-migração após restauração converge');
await stop(child, 'SIGTERM');

console.log(JSON.stringify({ ok: true, dataset: totalOrders, inconsistent, interruptedAt, interruptedWalBytes, migratedLines, issues, integrity, foreignKeyViolations, journalMode, synchronous, idempotentLines: second, backupManifestMatch: true, snapshotHash: snapshotsHash, legacyManifest }));
