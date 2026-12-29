import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const t = await startTestServer();
const ok = async (path, init, client = t.api) => {
  const response = await client(path, init);
  assert.ok(response.status < 300, `${path}: ${response.status} ${response.text}`);
  return response.json;
};
const post = (path, body) => ok(path, { method: 'POST', body });
const patch = (path, body) => ok(path, { method: 'PATCH', body });
const list = (options = {}, client = t.api) => ok('/api/operations/orders?' + new URLSearchParams({ q: 'EVAL Filtros Pedidos', pageSize: '100', sort: 'created_desc', ...options }), undefined, client);
const has = (out, order) => out.orders.some(row => row.id === order.id);
const ids = out => out.orders.map(row => row.id);
try {
  const own = await post('/api/contacts', { name: 'EVAL Filtros Pedidos cliente proprio', phone: '5511999009191' });
  const other = await post('/api/contacts', { name: 'EVAL Filtros Pedidos cliente outro', phone: '5511999009192' });
  const create = async (label, contact = own, items = [{ item_name: label, quantity: 2, unit_price: 12 }], extra = {}) => (await post('/api/orders', { contact_id: contact.id, customer_name: `EVAL Filtros Pedidos ${label}`, items, ...extra })).order;
  const allow = order => post(`/api/orders/${order.id}/production-exception`, { reason: 'EVAL fixture' });
  const summary = order => ok(`/api/production/orders/${order.id}`);
  const advance = async (order, stage) => { await allow(order); await patch(`/api/orders/${order.id}`, { op_stage: stage }); };
  const finish = async order => {
    await advance(order, 'em_producao');
    const production = await summary(order);
    return post(`/api/production/orders/${order.id}/progress`, { lineId: production.lines[0].id, completedQty: 2, expectedVersion: production.aggregate_version });
  };
  const active = await create('producao', own, undefined, { production_priority: 'urgente', deadline_at: '2099-01-31' });
  await advance(active, 'em_producao');
  await post(`/api/production/orders/${active.id}/progress`, { lineId: active.items[0].id, completedQty: 0 });
  assert.equal((await t.api(`/api/orders/${active.id}/logistics`, { method: 'PATCH', body: { state: 'entregue' } })).status, 409);
  const completed = await create('concluido');
  const done = await finish(completed);
  assert.equal(done.complete, true);
  assert.equal(done.order_stage, 'concluido');
  await patch(`/api/orders/${completed.id}/logistics`, { state: 'entregue' });
  const all = await list();
  const row = all.orders.find(order => order.id === completed.id);
  assert.equal(row.op_stage, 'em_producao');
  assert.equal(row.production.order_stage, 'concluido');
  const stageSets = { production: await list({ stageSet: 'em_producao' }), completed: await list({ stageSet: 'concluido' }) };
  assert.deepEqual({ listedInProduction: has(stageSets.production, completed), listedInCompleted: has(stageSets.completed, completed) }, { listedInProduction: false, listedInCompleted: true }, 'RED_EFFECTIVE_STAGE_FILTER_MISMATCH');
  console.log('PASS RED_EFFECTIVE_STAGE_FILTER_MISMATCH');

  const queue = await create('fila'); await advance(queue, 'fila_producao');
  const received = await create('recebido');
  const ready = await create('pronto'); const readyDone = await finish(ready);
  await patch(`/api/orders/${ready.id}/logistics`, { state: 'entregue' });
  await post('/api/kanban/move', { board: 'operational', entityId: ready.id, toStage: 'entrega', expectedVersion: readyDone.aggregate_version, override: true, reopenCompleted: true });
  assert.equal((await summary(ready)).order_stage, 'entrega');
  const cancelled = await create('cancelado');
  await post('/api/kanban/move', { board: 'operational', entityId: cancelled.id, toStage: 'cancelado' });
  const mixed = await create('itemizado', own, [{ item_name: 'EVAL linha A', quantity: 1, unit_price: 5 }, { item_name: 'EVAL linha B', quantity: 1, unit_price: 6 }]);
  await allow(mixed);
  let prod = await patch(`/api/production/orders/${mixed.id}/mode`, { mode: 'item', expectedVersion: mixed.aggregate_version });
  for (const line of mixed.items) prod = await patch(`/api/production/orders/${mixed.id}/lines/${line.id}/stage`, { toStage: 'preparo', expectedVersion: prod.aggregate_version });
  prod = await patch(`/api/production/orders/${mixed.id}/lines/${mixed.items[0].id}/stage`, { toStage: 'conferencia', expectedVersion: prod.aggregate_version, override: true, overrideReason: 'EVAL fixture' });
  assert.equal(prod.order_stage, 'preparo');
  assert.ok(has(await list({ stageSet: 'conferencia' }), mixed));
  assert.ok(!has(await list({ stage: 'conferencia' }), mixed));
  assert.ok(has(await list({ stage: 'preparo' }), mixed));
  const otherOrder = await create('producao alheia', other); await advance(otherOrder, 'em_producao');
  console.log('PASS_FILTER_STAGESET_ITEM');

  const expected = { fila_producao: 1, em_producao: 2, entrega: 1, concluido: 1, recebido: 1, preparo: 1 };
  const every = await list();
  assert.deepEqual(every.stageCounts, expected);
  assert.equal(every.stageTotal, 7);
  assert.equal(every.total, 7);
  assert.ok(!has(every, cancelled));
  assert.deepEqual(new Set(ids(every)), new Set([queue.id, active.id, ready.id, completed.id, received.id, mixed.id, otherOrder.id]));
  for (const [stage, orders] of Object.entries({ fila_producao: [queue], em_producao: [active, otherOrder], entrega: [ready], concluido: [completed], recebido: [received], preparo: [mixed] })) {
    const result = await list({ stage });
    assert.equal(result.total, orders.length);
    assert.equal(result.stageTotal, 7);
    assert.deepEqual(result.stageCounts, expected);
    assert.deepEqual(new Set(ids(result)), new Set(orders.map(order => order.id)));
  }
  const unknown = await list({ stage: 'cancelado' });
  assert.equal(unknown.total, 0); assert.equal(unknown.stageTotal, 7);
  assert.deepEqual(unknown.stageCounts, expected);
  console.log('PASS_FILTER_AGGREGATE_COUNTS');

  const first = await list({ stage: 'em_producao', pageSize: '1', page: '1' });
  const second = await list({ stage: 'em_producao', pageSize: '1', page: '2' });
  const emptyPage = await list({ stage: 'em_producao', pageSize: '1', page: '3' });
  assert.equal(first.total, 2); assert.equal(first.pages, 2); assert.equal(second.total, 2); assert.equal(emptyPage.orders.length, 0);
  assert.deepEqual(new Set([...ids(first), ...ids(second)]), new Set([active.id, otherOrder.id]));
  for (const page of [first, second, emptyPage]) { assert.deepEqual(page.stageCounts, expected); assert.equal(page.stageTotal, 7); }
  assert.deepEqual(ids(await list({ stage: 'concluido', stageSet: 'em_producao' })), []);
  const searched = await list({ q: 'EVAL linha A', stage: 'preparo', pageSize: '1' });
  assert.deepEqual(ids(searched), [mixed.id]); assert.deepEqual(searched.stageCounts, { preparo: 1 }); assert.equal(searched.stageTotal, 1);
  const combined = { priority: 'urgente', deadline: 'upcoming', from: '2099-01-01', to: '2099-01-31', payment: 'open', responsible: active.responsible_id };
  const same = await list({ ...combined, stage: 'em_producao' });
  assert.deepEqual(ids(same), [active.id]); assert.equal(same.stageTotal, 1); assert.deepEqual(same.stageCounts, { em_producao: 1 });
  const none = await list({ ...combined, stage: 'concluido' });
  assert.equal(none.total, 0); assert.equal(none.stageTotal, 1); assert.deepEqual(none.stageCounts, { em_producao: 1 });
  console.log('PASS_FILTER_PAGINATION_AND_QUERY');

  const unidade = (await ok('/api/rede')).unidadeAtual.id;
  const seller = (await ok('/api/rede/cargos')).cargos.find(cargo => cargo.nome === 'Vendedor').permissoes;
  const role = (await post('/api/rede/cargos', { nome: 'EVAL Filtros alcance restrito', icone: 'package', cor: '#2563eb', permissoes: { ...seller, alcance: { clientes: 'meus', funil: 'meus', propostas: 'meus' } } })).cargo;
  const person = async (name, email, contact) => {
    await post('/api/rede/pessoas', { nome: name, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: role.id }] });
    const client = t.novoCliente();
    assert.equal((await client.entrar(email, 'SenhaForte123')).status, 200);
    const user = (await ok('/api/auth/status', undefined, client)).user;
    await post(`/api/contacts/${contact.id}/vendedor`, { vendedor_id: user.id, motivo: 'EVAL fixture' });
    return client;
  };
  const scoped = await person('EVAL Filtros Vera', 'filtros-vera@teste.local', own);
  const scopedOther = await person('EVAL Filtros Davi', 'filtros-davi@teste.local', other);
  const visible = await list({ stage: 'em_producao' }, scoped);
  assert.deepEqual(ids(visible), [active.id]); assert.equal(visible.total, 1); assert.equal(visible.stageTotal, 6);
  assert.deepEqual(visible.stageCounts, { ...expected, em_producao: 1 });
  const otherVisible = await list({ stage: 'em_producao' }, scopedOther);
  assert.deepEqual(ids(otherVisible), [otherOrder.id]); assert.deepEqual(otherVisible.stageCounts, { em_producao: 1 }); assert.equal(otherVisible.stageTotal, 1);
  const hiddenSearch = await list({ q: otherOrder.id, stage: 'em_producao' }, scoped);
  assert.equal(hiddenSearch.total, 0); assert.equal(hiddenSearch.stageTotal, 0); assert.deepEqual(hiddenSearch.stageCounts, {});
  console.log('PASS_FILTER_AUTHORIZED_COUNTS');

  const before = await summary(mixed);
  await post(`/api/production/orders/${mixed.id}/progress`, { lineId: mixed.items[0].id, completedQty: 1, expectedVersion: before.aggregate_version });
  const partial = await summary(mixed);
  assert.equal(partial.complete, false);
  assert.ok(has(await list({ stageSet: 'concluido' }), mixed), 'linha concluída permanece consultável em pedido parcialmente concluído');
  assert.ok(!has(await list({ stage: 'concluido' }), mixed), 'aba agregada ainda não mostra pedido parcialmente concluído');
  await post(`/api/production/orders/${mixed.id}/progress`, { lineId: mixed.items[1].id, completedQty: 1, expectedVersion: partial.aggregate_version });
  const final = await summary(mixed);
  assert.equal(final.order_stage, 'concluido');
  assert.ok(has(await list({ stageSet: 'concluido' }), mixed));
  assert.ok(!has(await list({ stageSet: 'preparo,conferencia' }), mixed));
  assert.ok(has(await list({ stage: 'concluido' }), mixed));
  assert.ok(!has(await list({ stage: 'preparo' }), mixed));
  assert.deepEqual(await summary(mixed), final);
  assert.equal((await list()).orders.find(order => order.id === completed.id).op_stage, 'em_producao');
  assert.equal(before.order_stage, 'preparo');
  console.log('PASS_FILTER_COMPLETED_ITEM_AND_READ_ONLY');
  const today = (await ok('/api/operations/workspace')).today;
  const closedByDeadline = {}, activeByDeadline = {};
  for (const [deadline, date] of [['overdue', '2000-01-01'], ['today', today], ['upcoming', '2099-01-31']]) {
    const terminal = await create(`prazo terminal ${deadline}`, own, undefined, { deadline_at: date });
    await finish(terminal);
    closedByDeadline[deadline] = terminal;
    activeByDeadline[deadline] = await create(`prazo ativo ${deadline}`, own, undefined, { deadline_at: date });
  }
  await patch(`/api/orders/${closedByDeadline.overdue.id}/logistics`, { state: 'retirada' });
  await patch(`/api/orders/${ready.id}/logistics`, { state: 'retirada' });
  const workspace = await ok('/api/operations/workspace');
  const terminalLeaks = [];
  for (const [deadline, field] of [['overdue', 'overdue'], ['today', 'dueToday'], ['upcoming', 'upcoming']]) {
    const terminal = closedByDeadline[deadline], waiting = activeByDeadline[deadline];
    const result = await list({ q: 'EVAL Filtros Pedidos prazo', deadline });
    const stageResult = await list({ q: 'EVAL Filtros Pedidos prazo', deadline, stage: 'concluido' });
    assert.ok(has(result, waiting), `pedido ativo mantém filtro ${deadline}`);
    assert.ok(workspace[field].some(order => order.id === waiting.id), `indicador mantém pedido ativo ${deadline}`);
    if (has(result, terminal) || stageResult.total || result.stageCounts.concluido || result.stageTotal !== 1 || workspace[field].some(order => order.id === terminal.id)) terminalLeaks.push(deadline);
  }
  const pickup = await list({ logistics: 'retirada' });
  const pickupCompleted = await list({ logistics: 'retirada', stage: 'concluido' });
  assert.ok(has(pickup, ready));
  assert.ok(workspace.awaitingPickup.some(order => order.id === ready.id));
  if (has(pickup, closedByDeadline.overdue) || pickup.stageCounts.concluido || pickup.stageTotal !== 1 || pickupCompleted.total || workspace.awaitingPickup.some(order => order.id === closedByDeadline.overdue.id)) terminalLeaks.push('retirada');
  assert.deepEqual(terminalLeaks, [], 'RED_EFFECTIVE_TERMINAL_FILTERS');
  assert.deepEqual(pickup.stageCounts, { entrega: 1 });
  console.log('PASS RED_EFFECTIVE_TERMINAL_FILTERS');
  console.log('PASS_EFFECTIVE_ORDER_FILTERS 7/7');
} finally { t.stop(); }
