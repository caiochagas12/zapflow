import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { startTestServer } from './lib/servidor-de-teste.mjs';

if (process.env.ZAPFLOW_CATALOG_DISK_EVAL !== '1') throw new Error('Execute este EVAL em container descartável sem rede, com ZAPFLOW_CATALOG_DISK_EVAL=1.');
const root = mkdtempSync(path.join(tmpdir(), 'zapflow-catalog-photo-disk-'));
const env = { ZAPFLOW_TEST_MEMORY: '0', ZAPFLOW_DATA_DIR: root, NODE_OPTIONS: '' };
const endpoint = '/api/catalog/v3/products';
let instance;
const stopAndWait = async () => {
  if (!instance) return;
  const base = instance.base;
  instance.stop();
  instance = undefined;
  for (let i = 0; i < 100; i++) {
    try { await fetch(base + '/api/health', { signal: AbortSignal.timeout(100) }); }
    catch { return; }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Servidor descartável não encerrou.');
};
try {
  instance = await startTestServer({ env });
  const created = await instance.api(endpoint, { method: 'POST', body: { name: 'Caneca persistência', price: 28 } });
  assert.equal(created.status, 201);
  const id = created.json.product.id;
  const input = await sharp({ create: { width: 28, height: 10, channels: 3, background: 'red' } }).png().toBuffer();
  const saved = await instance.api(endpoint + '/' + id + '/photo', { method: 'PUT', body: { photo_base64: 'data:image/png;base64,' + input.toString('base64') } });
  assert.equal(saved.status, 200);
  const url = saved.json.product.photo_url;
  const first = await instance.raw(url);
  assert.equal(first.status, 200);
  const bytes = Buffer.from(await first.arrayBuffer());
  await stopAndWait();
  instance = await startTestServer({ env });
  const after = await instance.api(endpoint + '/' + id);
  assert.equal(after.status, 200);
  assert.equal(after.json.product.photo_url, url);
  const second = await instance.raw(url);
  assert.equal(second.status, 200);
  assert.deepEqual(Buffer.from(await second.arrayBuffer()), bytes);
  assert.equal((await instance.api(endpoint + '/' + id + '/photo', { method: 'PUT', body: { photo_base64: null } })).status, 200);
  await stopAndWait();
  instance = await startTestServer({ env });
  assert.equal((await instance.api(endpoint + '/' + id)).json.product.photo_url, '');
  assert.equal((await instance.raw(url)).status, 404);
  console.log('PASS_CATALOG_PHOTO_RESTART');
} finally {
  await stopAndWait();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
