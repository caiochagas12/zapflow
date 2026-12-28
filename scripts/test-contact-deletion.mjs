import assert from 'node:assert/strict';
import { permissaoDaRota } from '../server/permissoes.mjs';
import { startTestServer } from './lib/servidor-de-teste.mjs';

assert.equal(permissaoDaRota('DELETE', '/api/contacts/cnt_test')?.acao, 'apagar');

const { api, stop } = await startTestServer({ env: { ZAPFLOW_SEED_EXAMPLES: '0', NODE_OPTIONS: (process.env.NODE_OPTIONS || '') + ' --import=' + new URL('./lib/fail-contact-delete.mjs', import.meta.url).href } });
try {
  const create = async (name, phone) => {
    const result = await api('/api/contacts', { method: 'POST', body: { name, phone } });
    assert.equal(result.status, 200, result.text);
    assert.ok(result.json.id);
    return result.json;
  };
  const unused = await create('Lead ficticio sem vinculos', '5511999901101');
  const inUse = await create('Lead ficticio com pedido', '5511999901102');
  const order = await api('/api/orders', { method: 'POST', body: {
    contact_id: inUse.id, customer_name: inUse.name, item_name: 'Pedido ficticio', total_amount: 25
  } });
  assert.equal(order.status, 200, order.text);
  const contacts = async () => {
    const result = await api('/api/contacts');
    assert.equal(result.status, 200, result.text);
    return Array.isArray(result.json) ? result.json : result.json.contacts;
  };
  const history = async id => {
    const result = await api('/api/kanban/history?board=commercial&entityId=' + id);
    assert.equal(result.status, 200, result.text);
    return result.json.history;
  };
  const moved = await api('/api/contacts/' + unused.id, { method: 'PATCH', body: { stage: 'proposta' } });
  assert.equal(moved.status, 200, moved.text);
  assert.ok((await history(unused.id)).length > 0);
  assert.ok((await contacts()).some(c => c.id === unused.id));
  const removed = await api('/api/contacts/' + unused.id, { method: 'DELETE' });
  assert.equal(removed.status, 200, removed.text);
  assert.equal(removed.json.deletedContactId, unused.id);
  assert.ok(!(await contacts()).some(c => c.id === unused.id));
  assert.equal((await history(unused.id)).length, 0);
  assert.equal((await api('/api/contacts/' + unused.id, { method: 'DELETE' })).status, 404);

  const refused = await api('/api/contacts/' + inUse.id, { method: 'DELETE' });
  assert.equal(refused.status, 409, refused.text);
  assert.ok(refused.json.blockers.some(b => b.includes('pedido')));
  assert.ok((await contacts()).some(c => c.id === inUse.id));
  const after = await api('/api/bootstrap');
  assert.equal(after.status, 200, after.text);
  assert.ok(after.json.orders.some(o => o.id === order.json.order.id && o.contact_id === inUse.id));
  const failureContact = await create('Lead ficticio falha interna', '5511999901104');
  const failureMove = await api('/api/contacts/' + failureContact.id, { method: 'PATCH', body: { stage: 'proposta' } });
  assert.equal(failureMove.status, 200, failureMove.text);
  const historyBefore = await history(failureContact.id);
  assert.ok(historyBefore.length > 0);
  const failed = await api('/api/contacts/' + failureContact.id, { method: 'DELETE' });
  assert.equal(failed.status, 400, failed.text);
  assert.match(failed.json.error, /Falha sintetica de persistencia/);
  assert.ok((await contacts()).some(c => c.id === failureContact.id));
  assert.deepEqual(await history(failureContact.id), historyBefore, 'falha interna preserva historico removido na mesma transacao');

  console.log('OK: exclusao de lead sem vinculo e preservacao de contato com pedido.');
} finally { stop(); }
