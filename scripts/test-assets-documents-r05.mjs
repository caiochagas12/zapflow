import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r05-'));
const t = await startTestServer({ env: { ZAPFLOW_DATA_DIR: dir } });
try {
  const created = await t.api('/api/orders', { method: 'POST', body: { customer_name: 'Cliente Sintético', notes: 'nota interna', items: [{ item_name: 'Arte teste', quantity: 2, unit_price: 12.34 }] } });
  assert.equal(created.status, 200, JSON.stringify(created));
  const order = created.json.order;
  const line = order.items[0];
  const png = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a' + '000000000000', 'hex').toString('base64');
  const upload = await t.api(`/api/orders/${order.id}/attachments`, { method: 'POST', body: { filename: '../../arte.png', dataUrl: png, orderLineId: line.id } });
  assert.equal(upload.status, 200, JSON.stringify(upload));
  assert.equal(upload.json.attachment.filename.includes('..'), false);
  const invalid = await t.api(`/api/orders/${order.id}/attachments`, { method: 'POST', body: { filename: 'x.png', dataUrl: 'data:image/png;base64,' + Buffer.from('<html>').toString('base64') } });
  assert.equal(invalid.status, 400);
  const pers = await t.api(`/api/orders/${order.id}/lines/${line.id}/personalizations`, { method: 'POST', body: { unitIndex: 1, specs: { nome: 'A' } } });
  assert.equal(pers.status, 201, JSON.stringify(pers));
  const over = await t.api(`/api/orders/${order.id}/lines/${line.id}/personalizations`, { method: 'POST', body: { unitIndex: 3, specs: {} } });
  assert.equal(over.status, 400);
  const art = await t.api(`/api/orders/${order.id}/lines/${line.id}/artwork-versions`, { method: 'POST', body: { personalizationId: pers.json.personalization.id, observations: 'v1' } });
  assert.equal(art.status, 201, JSON.stringify(art));
  const blocked = await t.api('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: order.id, toStage: 'em_producao' } });
  assert.equal(blocked.status, 409);
  const reviewed = await t.api(`/api/orders/${order.id}/artwork/${art.json.artwork.id}/review`, { method: 'POST', body: { action: 'approved', observations: 'ok' } });
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed));
  const docs = await Promise.all(['quotation', 'service-order', 'internal-service-order'].map((name) => t.api(`/api/orders/${order.id}/documents/${name}`)));
  for (const doc of docs) { assert.equal(doc.status, 200, doc.text); assert.match(doc.text, /^%PDF-1\.4/); assert.match(doc.text, /Cliente Sint/); }
  const rawQuotation = Buffer.from(await (await t.raw(`/api/orders/${order.id}/documents/quotation`)).arrayBuffer());
  assert.ok(rawQuotation.includes(Buffer.from([0xE7])), 'PDF preserves Portuguese accents');
  assert.equal(docs[0].text.includes('nota interna'), false);
  const downloaded = await t.api(`/api/orders/${order.id}/attachments/${upload.json.attachment.id}`);
  assert.equal(downloaded.status, 200, downloaded.text);
  const url = `/api/orders/${order.id}/attachments/${upload.json.attachment.id}`;
  const rel = fs.readdirSync(dir, { recursive: true }).find(f => f.endsWith(upload.json.attachment.id + '.png'));
  const file = path.join(dir, rel);
  const backup = fs.readFileSync(file);
  fs.unlinkSync(file);
  assert.equal((await t.api(url)).status, 404);
  fs.writeFileSync(file, Buffer.alloc(backup.length));
  assert.equal((await t.api(url)).status, 409);
  fs.writeFileSync(file, backup);
  assert.deepEqual(Buffer.from(await (await t.raw(url)).arrayBuffer()), Buffer.from(png.split(',')[1], 'base64'));
  console.log('R05 assets/documents: PASS');
} finally { t.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
