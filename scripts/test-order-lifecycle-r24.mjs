import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';
const { api, stop } = await startTestServer();
const send = (path, method, body) => api(path, { method, body });
async function expect(request, status) { const response = await request; assert.equal(response.status, status, response.text); return response.json; }
try {
  await expect(send('/api/contacts', 'POST', { name: 'R24 Cliente fictício', phone: '5511999000024' }), 200);
  const contact = (await expect(api('/api/contacts'), 200)).find((row) => row.phone === '5511999000024');
  const { order } = await expect(send('/api/orders', 'POST', { contact_id: contact.id, customer_name: contact.name, items: [{ item_name: 'Item teste', quantity: 1, unit_price_cents: 100 }] }), 200);
  const before = await expect(api(`/api/orders/${order.id}/financial`), 200);
  assert.equal(before.outstandingCents, 100);
  await expect(send(`/api/orders/${order.id}/permanent`, 'DELETE', { confirmation: 'não', reason: 'teste inválido' }), 400);
  await expect(send(`/api/orders/${order.id}/permanent`, 'DELETE', { confirmation: 'EXCLUIR PEDIDO', reason: 'pedido fictício de teste' }), 200);
  await expect(api(`/api/orders/${order.id}/financial`), 404);
  await expect(api(`/api/orders/${order.id}`), 404);
  const { order: paid } = await expect(send('/api/orders', 'POST', { customer_name: 'R24 pedido com pagamento', items: [{ item_name: 'Item teste', quantity: 1, unit_price_cents: 100 }] }), 200);
  await expect(send(`/api/orders/${paid.id}/payment`, 'POST', { amount_cents: 20, method: 'pix' }), 200);
  const paidBlocked = await send(`/api/orders/${paid.id}/permanent`, 'DELETE', { confirmation: 'EXCLUIR PEDIDO', reason: 'teste de pagamento' });
  assert.equal(paidBlocked.status, 400, paidBlocked.text);
  assert.match(paidBlocked.json.error, /movimentação financeira/i);
  await expect(api(`/api/orders/${paid.id}/financial`), 200);
  console.log('R24: recebível automático sem pagamento removido sem órfãos; confirmação incorreta recusada.');
} finally { stop(); }
