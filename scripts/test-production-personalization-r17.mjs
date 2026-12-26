import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop } = await startTestServer();
const send = (path, method, body) => api(path, { method, body });
async function ok(request, status = 200) {
  const response = await request;
  assert.equal(response.status, status, response.text);
  return response.json;
}
async function blocked(request, message, status = 409) {
  const response = await request;
  assert.equal(response.status, status, response.text);
  assert.match(response.json.error, message);
}

try {
  const { order } = await ok(send('/api/orders', 'POST', {
    customer_name: 'Homologação R17',
    items: [{ item_name: 'Camisetas', quantity: 30, unit_price_cents: 5000, personalization_required: true, artwork_approval_required: true }],
  }));
  const base = `/api/orders/${order.id}`;
  const production = `/api/production/orders/${order.id}`;
  const summary = () => ok(api(production));
  const [{ id: lineId }] = (await summary()).lines;
  const line = `${base}/lines/${lineId}`;
  const patchOrder = (op_stage, fields = {}) => send(base, 'PATCH', { op_stage, ...fields });
  const progress = (completedQty) => send(`${production}/progress`, 'POST', { lineId, completedQty });
  const deliver = () => send(`${base}/logistics`, 'PATCH', { state: 'entregue' });
  const name = (unitIndex, specs) => send(`${line}/personalizations`, 'POST', { unitIndex, specs });
  const review = async (personalizationId, action) => {
    const { artwork } = await ok(send(`${line}/artwork-versions`, 'POST', { personalizationId }), 201);
    await ok(send(`${base}/artwork/${artwork.id}/review`, 'POST', { action }));
  };
  await ok(send(`${base}/payment`, 'POST', { amount_cents: 75000, method: 'pix' }));
  const financeBefore = await ok(api(`${base}/financial`));
  assert.equal(financeBefore.terms.depositRequiredCents, 75000);
  assert.equal(financeBefore.depositOutstandingCents, 0);
  assert.equal(financeBefore.exceptionHistory.length, 0);
  await ok(patchOrder('preparo'));
  await ok(patchOrder('aprovacao'));
  await blocked(name(1, { texto: ' \t ' }), /nome da unidade/, 400);
  for (let unit = 1; unit <= 29; unit++) {
    const { personalization } = await ok(name(unit, { [unit === 1 ? 'nome' : 'name']: `Nome ${unit}` }), 201);
    await review(personalization.id, 'approved');
  }
  const missing = /29 de 30 preenchidos/;
  await blocked(patchOrder('fila_producao'), missing);
  await blocked(progress(1), missing);
  await blocked(deliver(), missing);
  assert.equal((await summary()).remaining_qty, 30);
  async function setMode(mode) {
    await ok(send(`${production}/mode`, 'PATCH', { mode, expectedVersion: (await summary()).aggregate_version }));
  }
  await setMode('item');
  await blocked(send(`${production}/lines/${lineId}/stage`, 'PATCH', {
    toStage: 'fila_producao', expectedVersion: (await summary()).aggregate_version,
  }), missing);
  await setMode('order');
  const { personalization: last } = await ok(name(30, { texto: 'Nome 30' }), 201);
  await review(last.id, 'revision_requested');
  await blocked(patchOrder('fila_producao'), /Aprovação de arte pendente/);
  await review(last.id, 'approved');
  await blocked(patchOrder('fila_producao', { quantity: 31 }), /30 de 31 preenchidos/);
  assert.equal((await summary()).order_stage, 'aprovacao');
  assert.equal((await summary()).total_qty, 30);
  await ok(patchOrder('fila_producao'));
  await ok(patchOrder('em_producao'));
  await ok(progress(29));
  await blocked(deliver(), /quantidade pendente/);
  await ok(progress(30));
  const { blocker } = await ok(send(`${production}/blockers`, 'POST', { reason: 'Material pendente' }), 201);
  const logisticsBefore = await ok(api(`${base}/logistics`));
  await blocked(deliver(), /Resolva os bloqueios/);
  assert.deepEqual(await ok(api(`${base}/logistics`)), logisticsBefore);
  await ok(send(`/api/production/blockers/${blocker.id}`, 'PATCH', {}));
  await ok(deliver());
  const logistics = await ok(api(`${base}/logistics`));
  assert.equal(logistics.logistics.state, 'entregue');
  assert.equal(logistics.history.length, logisticsBefore.history.length + 1);
  assert.equal((await summary()).remaining_qty, 0);
  assert.equal((await ok(api(`${base}/personalizations`))).personalizations.length, 30);
  const financeAfter = await ok(api(`${base}/financial`));
  assert.equal(financeAfter.outstandingCents, financeBefore.outstandingCents);
  assert.equal(financeAfter.receivedCents, 75000);
  assert.equal(financeAfter.outstandingCents, 75000);
  await ok(send(`${base}/payment`, 'POST', { amount_cents: 75000, method: 'pix' }));
  const paid = await ok(api(`${base}/financial`));
  assert.equal(paid.receivedCents, 150000);
  assert.equal(paid.outstandingCents, 0);
  assert.equal(paid.paymentHistory.length, 2);
  assert.deepEqual(await ok(api(`${base}/logistics`)), logistics);
  const { entries } = await ok(api('/api/finance/v3/entries'));
  assert.equal(entries.filter(entry => entry.order_id === order.id).length, 1);

  const { order: withoutArt } = await ok(send('/api/orders', 'POST', {
    customer_name: 'Personalização sem arte',
    items: [{ item_name: 'Camiseta avulsa', quantity: 1, unit_price_cents: 5000, personalization_required: true }],
  }));
  await ok(send(`/api/orders/${withoutArt.id}/payment`, 'POST', { amount_cents: 2500, method: 'pix' }));
  const withoutArtLine = (await ok(api(`/api/production/orders/${withoutArt.id}`))).lines[0].id;
  const withoutArtProgress = () => send(`/api/production/orders/${withoutArt.id}/progress`, 'POST', { lineId: withoutArtLine, completedQty: 1 });
  await blocked(withoutArtProgress(), /0 de 1 preenchidos/);
  await ok(send(`/api/orders/${withoutArt.id}/lines/${withoutArtLine}/personalizations`, 'POST', { unitIndex: 1, specs: { texto: 'Nome' } }), 201);
  await ok(withoutArtProgress());

  const { order: legacy } = await ok(send('/api/orders', 'POST', {
    customer_name: 'Personalização legada',
    items: [{ item_name: 'Camiseta legada', quantity: 1, unit_price_cents: 5000 }],
  }));
  const legacyLine = (await ok(api(`/api/production/orders/${legacy.id}`))).lines[0].id;
  const legacyEndpoint = `/api/orders/${legacy.id}/lines/${legacyLine}/personalizations`;
  const { personalization: blank } = await ok(send(legacyEndpoint, 'POST', { unitIndex: 1, specs: { texto: ' ', cor: 'azul' } }), 201);
  const { personalization: fixed } = await ok(send(legacyEndpoint, 'POST', { unitIndex: 1, specs: { texto: 'Nome corrigido' } }));
  assert.equal(fixed.id, blank.id);
  assert.deepEqual(fixed.specs, { texto: 'Nome corrigido', cor: 'azul' });
  await blocked(send(legacyEndpoint, 'POST', { unitIndex: 1, specs: { texto: 'Duplicado' } }), /Já existe uma personalização/);
  console.log('R17: nomes por unidade, revisão, PATCH combinado, baixa, saldo e bloqueio logístico verificados.');
} finally {
  stop();
}
