import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const t = await startTestServer();
const ok = async (path, init) => {
  const r = await t.api(path, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${path}: ${r.status} ${r.text}`);
  return r.json;
};
try {
  const created = await ok('/api/products', { method: 'POST', body: {
    name: 'Peça sob encomenda R22', item_type: 'physical', track_stock: false, stock: 7, min_stock: 0, price: 42,
  } });
  const product = created.product || created;
  assert.equal(product.item_type, 'physical');
  assert.equal(Number(product.track_stock), 0);
  assert.equal(Number(product.stock), 7, 'saldo real preservado sem controle');

  const edited = await ok(`/api/catalog/v3/products/${product.id}`, { method: 'PATCH', body: { track_stock: true, min_stock: 8 } });
  assert.equal(edited.product.item_type, 'physical');
  assert.equal(Number(edited.product.track_stock), 1);
  assert.equal(Number(edited.product.stock), 7, 'saldo reaparece ao reativar controle');

  const off = await ok(`/api/catalog/v3/products/${product.id}`, { method: 'PATCH', body: { track_stock: false, min_stock: 0 } });
  assert.equal(off.product.item_type, 'physical');
  assert.equal(Number(off.product.stock), 7);
  const daily = await ok('/api/daily-close');
  assert.ok(!daily.lowStock.some((p) => p.id === product.id), 'produto sob encomenda não gera alerta');
  console.log('R22 OK: cadastro físico sob encomenda preserva tipo e saldo, sem alerta de mínimo.');
} finally {
  await t.stop();
}
