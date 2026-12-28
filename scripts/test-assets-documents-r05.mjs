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
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPUlEQVR4nO3NAQkAAAwDoPUvvbU4HLSA6YFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUTyPxkx2OsrwSn2FgAAAABJRU5ErkJggg==';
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
  const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8rZ55LmaSaaRpZZGLvI7EszE5JJPUmiiis6fwL0OvF/7xU/xP8z//2Q==', 'base64');
  for (const [mime, bytes] of [['image/png', Buffer.from(png.split(',')[1], 'base64')], ['image/jpeg', jpeg], ['application/pdf', rawQuotation]]) {
    const dataUrl = 'data:' + mime + ';base64,' + bytes.toString('base64');
    const valid = await t.api('/api/orders/' + order.id + '/attachments', { method: 'POST', body: { filename: 'arquivo', dataUrl } });
    assert.equal(valid.status, 200, JSON.stringify(valid));
    assert.deepEqual(Buffer.from(await (await t.raw('/api/orders/' + order.id + '/attachments/' + valid.json.attachment.id)).arrayBuffer()), bytes);
    const truncated = 'data:' + mime + ';base64,' + bytes.subarray(0, Math.floor(bytes.length / 2)).toString('base64');
    const rejected = await t.api('/api/orders/' + order.id + '/attachments', { method: 'POST', body: { filename: 'incompleto', dataUrl: truncated } });
    assert.equal(rejected.status, 400, JSON.stringify(rejected));
  }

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
