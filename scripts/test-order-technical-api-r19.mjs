import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop } = await startTestServer();
const send = (path, method, body) => api(path, { method, body });
async function ok(request, status = 200) {
  const response = await request;
  assert.equal(response.status, status, response.text);
  return response.json;
}
async function rejected(request, status, message) {
  const response = await request;
  assert.equal(response.status, status, response.text);
  if (message) assert.match(response.json.error, message);
}
try {
  const { order: first } = await ok(send('/api/orders', 'POST', {
    customer_name: 'R19 ficha técnica A',
    items: [
      { item_name: 'Placa', quantity: 1, unit_price_cents: 1000, specification: 'Acrílico 3 mm' },
      { item_name: 'Adesivo', quantity: 2, unit_price_cents: 500, specification: 'Vinil fosco' },
    ],
  }));
  const { order: second } = await ok(send('/api/orders', 'POST', {
    customer_name: 'R19 ficha técnica B',
    items: [{ item_name: 'Banner', quantity: 1, unit_price_cents: 2000, specification: 'Lona 440 g' }],
  }));
  const p1 = `/api/orders/${first.id}`;
  const p2 = `/api/orders/${second.id}`;
  const firstLines = (await ok(api(`/api/production/orders/${first.id}`))).lines;
  const secondLine = (await ok(api(`/api/production/orders/${second.id}`))).lines[0];
  const [lineA, lineB] = firstLines;
  const initial = await ok(api(`${p1}/technical`));
  assert.equal(initial.specs[lineA.id], 'Acrílico 3 mm');
  assert.equal(initial.specs[lineB.id], 'Vinil fosco');
  const initialHistory = initial.history.length;
  assert.ok(Array.isArray(initial.history), 'histórico deve ser consultável antes das edições');
  await ok(send(`${p1}/lines/${lineA.id}/technical`, 'PATCH', { specification: 'Acrílico 5 mm' }));
  let current = await ok(api(`${p1}/technical`));
  assert.equal(current.specs[lineA.id], 'Acrílico 5 mm');
  assert.equal(current.specs[lineB.id], 'Vinil fosco');
  const technicalHistory = current.history.filter((entry) => entry.order_line_id === lineA.id && entry.field === 'Especificação técnica');
  assert.equal(technicalHistory.length, 1);
  assert.equal(technicalHistory[0].before, 'Acrílico 3 mm');
  assert.equal(technicalHistory[0].after, 'Acrílico 5 mm');
  await ok(send(`${p1}/lines/${lineA.id}/technical`, 'PATCH', { specification: 'Acrílico 5 mm' }));
  current = await ok(api(`${p1}/technical`));
  assert.equal(current.history.filter((entry) => entry.order_line_id === lineA.id && entry.field === 'Especificação técnica').length, 1, 'edição idêntica não deve duplicar histórico');
  assert.equal(current.history.length, initialHistory + 1, 'edição técnica deve acrescentar um evento ao histórico');
  assert.equal((await ok(api(`${p2}/technical`))).specs[secondLine.id], 'Lona 440 g');
  await rejected(send(`${p2}/lines/${lineA.id}/technical`, 'PATCH', { specification: 'vazamento' }), 404, /Item/);
  await rejected(send(`${p1}/lines/${lineA.id}/technical`, 'PATCH', {}), 400, /Especifica/);
  await rejected(send(`${p1}/lines/${lineA.id}/technical`, 'PATCH', { specification: 'x'.repeat(4001) }), 400, /4000/);
  console.log('R19: isolamento por pedido e item, edição técnica e histórico verificados.');
} finally { stop(); }
