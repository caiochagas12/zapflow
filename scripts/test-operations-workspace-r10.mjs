import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';
const t = await startTestServer();
const ok = async (path, init, client = t.api) => {
  const result = await client(path, init);
  assert.ok(result.status < 300, `${init?.method || 'GET'} ${path} -> ${result.status} ${result.text}`);
  return result.json;
};
try {
  const unidade = (await ok('/api/rede')).unidadeAtual.id;
  const cargos = (await ok('/api/rede/cargos')).cargos;
  const seller = cargos.find((cargo) => cargo.nome === 'Vendedor').permissoes;
  const createRole = async (name, permissions) => (await ok('/api/rede/cargos', { method: 'POST', body: { nome: name, icone: 'package', cor: '#2563eb', permissoes: permissions } })).cargo;
  const limitedScope = await createRole('R10 alcance restrito', { ...seller, alcance: { clientes: 'meus', funil: 'meus', propostas: 'meus' } });
  const funilOnly = await createRole('R10 somente funil', { modulos: { funil: ['ver'] }, especiais: [], cards: [], alcance: { funil: 'unidade' }, nivel: 4, verValores: false });
  const customersOnly = await createRole('R10 somente clientes', { modulos: { clientes: ['ver'] }, especiais: [], cards: [], alcance: { clientes: 'unidade' }, nivel: 4, verValores: false });
  const proposalsNoValues = await createRole('R10 propostas sem valores', { ...seller, verValores: false, alcance: { clientes: 'unidade', funil: 'unidade', propostas: 'unidade' } });
  const person = async (name, email, cargo) => {
    await ok('/api/rede/pessoas', { method: 'POST', body: { nome: name, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: cargo.id }] } });
    const client = t.novoCliente(); await client.entrar(email, 'SenhaForte123'); return client;
  };
  const vera = await person('Vera R10', 'vera-r10@teste.local', limitedScope);
  const davi = await person('Davi R10', 'davi-r10@teste.local', limitedScope);
  const scoped = await person('Escopo R10', 'scope-r10@teste.local', funilOnly);
  const customerViewer = await person('Clientes R10', 'customers-r10@teste.local', customersOnly);
  const noValueViewer = await person('Propostas R10', 'proposals-r10@teste.local', proposalsNoValues);
  const contact = async (name) => ok('/api/contacts', { method: 'POST', body: { name, phone: `551199${Math.floor(Math.random() * 1e8)}` } });
  const ownContact = await contact('Cliente R10 Vera');
  const otherContact = await contact('Cliente R10 Davi');
  await ok(`/api/contacts/${ownContact.id}/vendedor`, { method: 'POST', body: { vendedor_id: (await ok('/api/auth/status', undefined, vera)).user.id, motivo: 'teste isolado R10' } });
  await ok(`/api/contacts/${otherContact.id}/vendedor`, { method: 'POST', body: { vendedor_id: (await ok('/api/auth/status', undefined, davi)).user.id, motivo: 'teste isolado R10' } });
  const order = async (contactId, item, items = [{ item_name: item, quantity: 1, unit_price: 12 }], client = t.api) => (await ok('/api/orders', { method: 'POST', body: { contact_id: contactId, customer_name: item, items }, }, client)).order;
  const ownOrder = await order(ownContact.id, 'R10 produto próprio', [{ item_name: 'R10 produto próprio', quantity: 3, unit_price: 12 }, { item_name: 'Camiseta segundo item R15', quantity: 1, unit_price: 15 }]);
  const otherOrder = await order(otherContact.id, 'R10 produto de outra pessoa');
  const ownProposal = await ok('/api/proposals', { method: 'POST', body: { contact_id: ownContact.id, title: 'R10 orçamento próprio', content_md: 'texto', amount: 120 } });
  const otherProposal = await ok('/api/proposals', { method: 'POST', body: { contact_id: otherContact.id, title: 'R10 orçamento alheio', content_md: 'texto', amount: 240 } });

  const workspace = await ok('/api/operations/workspace', undefined, vera);
  assert.ok(workspace.overdue.every((row) => row.id !== otherOrder.id));
  assert.ok(!workspace.artworkPending.some((row) => row.orderId === otherOrder.id));
  const list = await ok('/api/operations/orders?q=R10', undefined, vera);
  assert.ok(list.orders.some((row) => row.id === ownOrder.id));
  assert.ok(!list.orders.some((row) => row.id === otherOrder.id), 'listagem respeita alcance funil');
  const search = await ok('/api/operations/search?q=R10', undefined, vera);
  assert.ok((await ok('/api/operations/search?q=Camiseta%20segundo', undefined, vera)).orders.some((row) => row.id === ownOrder.id));
  assert.ok((await ok('/api/operations/orders?q=Camiseta%20segundo', undefined, vera)).orders.some((row) => row.id === ownOrder.id));
  const responsible = (await ok('/api/auth/status', undefined, vera)).user.id;
  for (let index = 0; index < 102; index++) {
    await ok('/api/orders', { method: 'POST', body: {
      contact_id: ownContact.id, responsible_id: responsible, production_priority: 'urgente', deadline_at: '2099-01-31',
      items: [{ item_name: 'Volume R15', quantity: 1, unit_price: 12 }],
    } });
  }
  const volume = `q=Volume%20R15&responsible=${responsible}&priority=urgente&payment=open&deadline=upcoming&from=2099-01-01&to=2099-01-31`;
  const pageTwo = await ok(`/api/operations/orders?${volume}&pageSize=50&page=2`, undefined, vera);
  const calendarTail = await ok(`/api/operations/orders?${volume}&pageSize=100&page=2`, undefined, vera);
  assert.equal(pageTwo.total, 102);
  assert.equal(pageTwo.orders.length, 50);
  assert.equal(calendarTail.orders.length, 2);
  assert.ok(search.orders.some((row) => row.id === ownOrder.id));
  assert.ok(!search.orders.some((row) => row.id === otherOrder.id));
  assert.ok(search.proposals.some((row) => row.id === ownProposal.proposal.id));
  assert.ok(!search.proposals.some((row) => row.id === otherProposal.proposal.id), 'busca respeita alcance de propostas');
  assert.ok(search.customers.some((row) => row.id === ownContact.id));
  assert.ok(!search.customers.some((row) => row.id === otherContact.id), 'busca respeita alcance de clientes');
  const restrictedSearch = await ok('/api/operations/search?q=R10', undefined, scoped);
  assert.deepEqual(restrictedSearch.proposals, [], 'não expõe propostas a cargo sem o módulo');
  assert.deepEqual(restrictedSearch.customers, [], 'não expõe lista de clientes a cargo sem o módulo');
  const customerSearch = await ok('/api/operations/search?q=Cliente%20R10', undefined, customerViewer);
  assert.deepEqual(customerSearch.orders, [], 'busca sem funil não lista pedidos');
  assert.deepEqual(customerSearch.proposals, [], 'busca sem propostas não lista orçamentos');
  assert.ok(customerSearch.customers.some((row) => row.id === ownContact.id), 'busca por clientes funciona com acesso apenas a clientes');
  const noValueSearch = await ok('/api/operations/search?q=R10%20orçamento%20próprio', undefined, noValueViewer);
  assert.equal(noValueSearch.proposals.find((row) => row.id === ownProposal.proposal.id)?.amount, null, 'busca oculta valor sem permissão');

  const lineId = ownOrder.items[0].id;
  const personalization = async (unitIndex) => (await ok(`/api/orders/${ownOrder.id}/lines/${lineId}/personalizations`, { method: 'POST', body: { unitIndex, specs: { cor: 'azul' } } })).personalization;
  const first = await personalization(1); const second = await personalization(2); const third = await personalization(3);
  const artwork = (personalizationId, observations) => ok(`/api/orders/${ownOrder.id}/lines/${lineId}/artwork-versions`, { method: 'POST', body: { personalizationId, observations } });
  const firstVersion = await artwork(first.id, 'primeira');
  await artwork(first.id, 'nova revisão');
  const approved = await ok(`/api/orders/${ownOrder.id}/artwork/${(await artwork(first.id, '3ª revisão')).artwork.id}/review`, { method: 'POST', body: { action: 'approved' } });
  assert.equal(approved.artwork.status, 'approved');
  await artwork(second.id, 'aguardando aprovação');
  const pendingFilter = await ok('/api/operations/orders?approval=pending', undefined, vera);
  assert.ok(pendingFilter.orders.some((row) => row.id === ownOrder.id), 'versão vigente pendente aparece');
  await ok(`/api/orders/${ownOrder.id}/artwork/${(await artwork(second.id, 'versão vigente rejeitada')).artwork.id}/review`, { method: 'POST', body: { action: 'rejected' } });
  const latestPendingFilter = await ok('/api/operations/orders?approval=pending', undefined, vera);
  assert.ok(!latestPendingFilter.orders.some((row) => row.id === ownOrder.id), 'rejeição na versão vigente exige retrabalho');
  const wsAfterReject = await ok('/api/operations/workspace', undefined, vera);
  assert.ok(wsAfterReject.artworkRejected.some((row) => row.orderId === ownOrder.id && row.versionId), 'fila de aprovação inclui versão atual com pedido para navegação');
  assert.ok(wsAfterReject.artworkToCreate.some((row) => row.personalizationId === third.id), 'personalização sem versão gera tarefa de arte');
  assert.ok(!wsAfterReject.artworkPending.some((row) => row.versionId === firstVersion.artwork.id), 'versão antiga não reaparece após versão nova aprovada');
  const staleOnlyOrder = await order(ownContact.id, 'R10 somente arte antiga');
  const staleOnlyLine = staleOnlyOrder.items[0].id;
  const staleOnlyPersonalization = (await ok(`/api/orders/${staleOnlyOrder.id}/lines/${staleOnlyLine}/personalizations`, { method: 'POST', body: { unitIndex: 1, specs: {} } })).personalization;
  const staleVersion = (await ok(`/api/orders/${staleOnlyOrder.id}/lines/${staleOnlyLine}/artwork-versions`, { method: 'POST', body: { personalizationId: staleOnlyPersonalization.id } })).artwork;
  const currentVersion = (await ok(`/api/orders/${staleOnlyOrder.id}/lines/${staleOnlyLine}/artwork-versions`, { method: 'POST', body: { personalizationId: staleOnlyPersonalization.id } })).artwork;
  await ok(`/api/orders/${staleOnlyOrder.id}/artwork/${currentVersion.id}/review`, { method: 'POST', body: { action: 'approved' } });
  const staleOnlyApprovalFilter = await ok('/api/operations/orders?approval=pending', undefined, vera);
  assert.ok(!staleOnlyApprovalFilter.orders.some((row) => row.id === staleOnlyOrder.id), 'versão antiga pendente não vence aprovação atual');
  assert.ok(staleVersion.status === 'pending');
  const canceledArtOrder = await order(ownContact.id, 'R10 arte cancelada');
  const canceledLine = canceledArtOrder.items[0].id;
  const canceledPersonalization = (await ok(`/api/orders/${canceledArtOrder.id}/lines/${canceledLine}/personalizations`, { method: 'POST', body: { unitIndex: 1, specs: {} } })).personalization;
  await ok(`/api/orders/${canceledArtOrder.id}/lines/${canceledLine}/artwork-versions`, { method: 'POST', body: { personalizationId: canceledPersonalization.id } });
  await ok('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: canceledArtOrder.id, toStage: 'cancelado' } });
  assert.ok(!(await ok('/api/operations/workspace', undefined, vera)).artworkPending.some((row) => row.orderId === canceledArtOrder.id), 'arte de pedido cancelado não permanece na fila ativa');

  const multi = await order(ownContact.id, 'R10 multi', [
    { item_name: 'R10 linha A', quantity: 1, unit_price: 5 },
    { item_name: 'R10 linha B', quantity: 1, unit_price: 6 },
  ]);
  await ok(`/api/orders/${multi.id}/production-exception`, { method: 'POST', body: { reason: 'Autorização isolada R10' } });
  let production = await ok(`/api/production/orders/${multi.id}/mode`, { method: 'PATCH', body: { mode: 'item', expectedVersion: multi.aggregate_version } });
  for (const line of multi.items) {
    production = await ok(`/api/production/orders/${multi.id}/lines/${line.id}/stage`, { method: 'PATCH', body: { toStage: 'preparo', expectedVersion: production.aggregate_version } });
  }
  production = await ok(`/api/production/orders/${multi.id}/lines/${multi.items[0].id}/stage`, { method: 'PATCH', body: { toStage: 'conferencia', expectedVersion: production.aggregate_version, override: true, overrideReason: 'Conferência do item R10' } });
  const inQuality = await ok('/api/operations/orders?stageSet=conferencia', undefined, vera);
  assert.ok(inQuality.orders.some((row) => row.id === multi.id), 'filtro por linha itemizada acha conferência sem sobrescrever a etapa do pedido');
  const qualitySummary = await ok('/api/operations/workspace', undefined, vera);
  assert.ok(qualitySummary.awaitingQuality.some((row) => row.id === multi.id));
  assert.ok(qualitySummary.remainingByProduct.some((item) => item.product === 'R10 linha A' && item.remaining === 1), 'formato restante por produto continua compatível');
  assert.ok(qualitySummary.remainingByCategory.some((item) => item.category === 'Avulsos' && item.remaining >= 2), 'linhas avulsas aparecem sob categoria fallback');
  const categorizedProductResult = await ok('/api/products', { method: 'POST', body: { name: 'R10 categoria real', category: 'R10 personalizados', item_type: 'service', price: 8 } });
  const categorizedProduct = categorizedProductResult.product || categorizedProductResult;
  await order(ownContact.id, 'R10 categoria real', [{ product_id: categorizedProduct.id, quantity: 2, unit_price: 8 }]);
  const categoryTotals = await ok('/api/operations/workspace', undefined, vera);
  assert.ok(categoryTotals.remainingByCategory.some((item) => item.category === 'R10 personalizados' && item.remaining === 2), 'soma por categoria usa o catálogo real');

  const pickupOrder = await order(ownContact.id, 'R10 retirada pendente');
  await ok(`/api/orders/${pickupOrder.id}/logistics`, { method: 'PATCH', body: { state: 'retirada' } });
  let beforePickup = await ok('/api/operations/workspace', undefined, vera);
  assert.ok(!beforePickup.awaitingPickup.some((row) => row.id === pickupOrder.id), 'retirada selecionada sem produção concluída não significa pronta');
  await ok(`/api/orders/${pickupOrder.id}/production-exception`, { method: 'POST', body: { reason: 'Autorização isolada R10' } });
  await ok(`/api/production/orders/${pickupOrder.id}/progress`, { method: 'POST', body: { lineId: pickupOrder.items[0].id, completedQty: 1, cancelledQty: 0 } });
  let latestOrder = (await ok(`/api/operations/orders?q=${pickupOrder.id}`, undefined, vera)).orders.find((row) => row.id === pickupOrder.id);
  let moved = await ok('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: pickupOrder.id, toStage: 'preparo', expectedVersion: latestOrder.aggregate_version, override: true, reopenCompleted: true } });
  await ok('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: pickupOrder.id, toStage: 'conferencia', expectedVersion: moved.entity.aggregate_version, override: true, overrideReason: 'Conferência de retirada R10' } });
  const readyForPickup = await ok('/api/operations/workspace', undefined, vera);
  assert.ok(readyForPickup.awaitingPickup.some((row) => row.id === pickupOrder.id), 'retirada aparece após concluir quantidade e conferência');

  const orphanOrder = await order(null, 'R10 balcão do Davi', [{ item_name: 'R10 item do balcão', quantity: 1, unit_price: 9 }], davi);
  const scopedWorkspace = await ok('/api/operations/workspace', undefined, vera);
  assert.ok(!scopedWorkspace.awaitingProduction.some((row) => row.orderId === orphanOrder.id), 'pedido avulso fica no alcance do responsável');
  const scopedSearch = await ok(`/api/operations/search?q=${encodeURIComponent(orphanOrder.customer_name)}`, undefined, vera);
  assert.ok(!scopedSearch.orders.some((row) => row.id === orphanOrder.id), 'busca não expõe pedido sem contato de outro responsável');
  console.log('R10 operations workspace and global search: PASS');
} finally { t.stop(); }
