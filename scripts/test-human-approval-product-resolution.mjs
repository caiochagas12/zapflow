import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') throw new Error('Use o banco em memória.');

const { db, uid } = await import('../server/db.mjs');
const { redeDb } = await import('../server/rede.mjs');
await import('../server/auth-security.mjs');
const { createCatalogProduct, listCatalogProducts } = await import('../server/catalog-v3.mjs');
const { processIncomingMessage, leaksInternalPrompt } = await import('../server/ai.mjs');
const { decideApproval, getApproval, registerApprovalRequest, validateApprovalRequest } = await import('../server/human-approval.mjs');
const { continueAfterHumanApproval } = await import('../server/inbound.mjs');
const { ligarIaSimulada } = await import('./lib/ia-simulada.mjs');

if (!redeDb.prepare('SELECT 1 FROM auth_users WHERE dono = 1 AND ativo = 1').get()) {
  const ownerId = uid('usr');
  const now = new Date().toISOString();
  redeDb.prepare("INSERT INTO auth_users (id, name, email, role, password_hash, dono, ativo, created_at, updated_at) VALUES (?, 'Dono Teste', ?, 'admin', 'x', 1, 1, ?, ?)")
    .run(ownerId, `${ownerId}@teste.local`, now, now);
}

const product = createCatalogProduct({
  name: 'Caneca personalizada',
  category: 'Personalizados',
  description: 'Caneca personalizada por sublimação',
  price: 22,
  cost: 10,
  stock: 100,
  track_stock: true,
  item_type: 'physical',
  unit: 'un',
});
const similarProduct = createCatalogProduct({
  name: 'Caneca personalizada premium',
  category: 'Personalizados',
  description: 'Caneca premium por sublimação',
  price: 35,
  cost: 16,
  stock: 100,
  track_stock: true,
  item_type: 'physical',
  unit: 'un',
});
const owner = redeDb.prepare('SELECT id, name FROM auth_users WHERE dono = 1 AND ativo = 1 LIMIT 1').get();
const agent = db.prepare('SELECT id, name FROM agents WHERE active = 1 LIMIT 1').get();
const ownerReq = { authType: 'session', authUser: owner };

const contactId = uid('cnt');
const now = new Date().toISOString();
db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'Cliente Canecas', '5581999999999', 'novo', 'geral', 0, '{}', ?, ?)")
  .run(contactId, now, now);

function clientMessage(body, offsetMs) {
  db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'client', ?, '{}', ?)")
    .run(uid('msg'), contactId, body, new Date(Date.now() + offsetMs).toISOString());
}

let turn = 0;
const ai = ligarIaSimulada({ resposta: (body) => {
  turn += 1;
  assert.match(body.system, new RegExp(`\\[productId: ${product.id}\\]`));
  assert.equal(turn, 1, 'a cotação do catálogo não chama o modelo; ele só é chamado para o pedido de desconto');
  assert.match(JSON.stringify(body.messages), /Ficam R\$ 220,00 no total\./);
  return JSON.stringify({
    kind: 'approval_request',
    category: 'discount',
    summary: 'Cliente pediu desconto para 10 canecas personalizadas.',
    orderId: null,
    productId: product.id,
    original: { quantity: 10 },
    requested: { amount: 20, currency: 'BRL', quantity: 10 },
    replacesApprovalId: null,
  });
} });

try {
  clientMessage('Quanto ficam 10 canecas personalizadas?', 0);
  const identification = await processIncomingMessage(contactId, 'Quanto ficam 10 canecas personalizadas?', { live: true });
  assert.equal(identification.replyText, 'Ficam R$ 220,00 no total.', 'usa somente o produto citado; não soma a variação premium nem acrescenta detalhes ao preço');

  clientMessage('Consegue um desconto para as 10?', 2_000);
  const discount = await processIncomingMessage(contactId, 'Consegue um desconto para as 10?', { live: true });
  assert.ok(discount.approvalRequested);
  assert.match(discount.replyText, /ainda não está confirmada/i);
  assert.doesNotMatch(discount.replyText, new RegExp(product.id));
  assert.doesNotMatch(discount.replyText, new RegExp(similarProduct.id));

  const approval = getApproval(discount.approvalRequested, contactId);
  assert.equal(approval.request.productId, product.id);
  assert.equal(approval.original.productId, product.id);
  assert.equal(approval.requested.productId, product.id);
  assert.equal(approval.original.amount, 22);
  assert.equal(approval.requested.amount, 20);
  assert.equal(ai.chamadas.length, 1, 'preço vindo do catálogo não chama o LLM; só o pedido de desconto usa o modelo');
  assert.equal(leaksInternalPrompt(`Use o produto ${product.id}`, null, [product.id]), true);

  const invented = validateApprovalRequest({
    kind: 'approval_request',
    category: 'discount',
    summary: 'Cliente pediu desconto para um produto inexistente.',
    productId: 'prd_inventado_pelo_modelo',
    original: {},
    requested: { amount: 20 },
  }, listCatalogProducts());
  assert.equal(invented.ok, false);
  assert.match(invented.error, /produto válido do catálogo/i);

  const foreignObject = validateApprovalRequest({
    kind: 'approval_request',
    category: 'discount',
    summary: 'Cliente pediu desconto para produto de outra unidade.',
    productId: 'prd_outra_unidade',
    original: {},
    requested: { amount: 20 },
  }, [{ id: 'prd_outra_unidade', name: 'Caneca personalizada', price: 22 }]);
  assert.equal(foreignObject.ok, false);
  assert.match(foreignObject.error, /produto válido do catálogo/i);

  const staleProduct = createCatalogProduct({ name: 'Produto sujeito a alteração', category: 'Teste', description: 'Fictício', price: 40, cost: 10, stock: 10, track_stock: true, item_type: 'physical', unit: 'un' });
  const staleContact = uid('cnt');
  const staleNow = new Date().toISOString();
  db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'Cliente preço obsoleto', ?, 'novo', 'geral', 0, '{}', ?, ?)").run(staleContact, `558199${Date.now().toString().slice(-7)}`, staleNow, staleNow);
  db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'client', 'Quero desconto no produto sujeito a alteração', '{}', ?)").run(uid('msg'), staleContact, staleNow);
  const staleRequest = registerApprovalRequest({ contactId: staleContact, agent, products: listCatalogProducts(), contract: { kind: 'approval_request', category: 'discount', summary: 'Cliente pediu desconto para produto sujeito a alteração.', productId: staleProduct.id, original: {}, requested: { amount: 35 } } });
  assert.equal(staleRequest.ok, true);
  db.prepare('UPDATE products SET price = ? WHERE id = ?').run(45, staleProduct.id);
  assert.throws(() => decideApproval({ contactId: staleContact, approvalId: staleRequest.approval.id, action: 'approve', expectedVersion: staleRequest.approval.version, body: {}, req: ownerReq }), (error) => error.code === 'CATALOGO_OBSOLETO');
  assert.deepEqual(getApproval(staleRequest.approval.id), staleRequest.approval, 'rejeição de catálogo obsoleto não modifica a decisão pendente');

  const disabledProduct = createCatalogProduct({ name: 'Produto desativado após pedido', category: 'Teste', description: 'Fictício', price: 30, cost: 8, stock: 10, track_stock: true, item_type: 'physical', unit: 'un' });
  const disabledContact = uid('cnt');
  db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'Cliente produto desativado', ?, 'novo', 'geral', 0, '{}', ?, ?)").run(disabledContact, `558198${Date.now().toString().slice(-7)}`, staleNow, staleNow);
  db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'client', 'Quero desconto no produto desativado', '{}', ?)").run(uid('msg'), disabledContact, staleNow);
  const disabledRequest = registerApprovalRequest({ contactId: disabledContact, agent, products: listCatalogProducts(), contract: { kind: 'approval_request', category: 'discount', summary: 'Cliente pediu desconto para produto desativado.', productId: disabledProduct.id, original: {}, requested: { amount: 25 } } });
  db.prepare('UPDATE products SET active = 0 WHERE id = ?').run(disabledProduct.id);
  assert.throws(() => decideApproval({ contactId: disabledContact, approvalId: disabledRequest.approval.id, action: 'approve', expectedVersion: disabledRequest.approval.version, body: {}, req: ownerReq }), (error) => error.code === 'CATALOGO_OBSOLETO');
  assert.deepEqual(getApproval(disabledRequest.approval.id), disabledRequest.approval, 'rejeição de catálogo obsoleto não modifica a decisão pendente');

  const removedProduct = createCatalogProduct({ name: 'Produto removido após pedido', category: 'Teste', description: 'Fictício', price: 28, cost: 7, stock: 10, track_stock: true, item_type: 'physical', unit: 'un' });
  const removedContact = uid('cnt');
  db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'Cliente produto removido', ?, 'novo', 'geral', 0, '{}', ?, ?)").run(removedContact, `558197${Date.now().toString().slice(-7)}`, staleNow, staleNow);
  db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'client', 'Quero desconto no produto removido', '{}', ?)").run(uid('msg'), removedContact, staleNow);
  const removedRequest = registerApprovalRequest({ contactId: removedContact, agent, products: listCatalogProducts(), contract: { kind: 'approval_request', category: 'discount', summary: 'Cliente pediu desconto para produto removido.', productId: removedProduct.id, original: {}, requested: { amount: 23 } } });
  db.prepare('DELETE FROM products WHERE id = ?').run(removedProduct.id);
  assert.throws(() => decideApproval({ contactId: removedContact, approvalId: removedRequest.approval.id, action: 'approve', expectedVersion: removedRequest.approval.version, body: {}, req: ownerReq }), (error) => error.code === 'CATALOGO_OBSOLETO');
  assert.deepEqual(getApproval(removedRequest.approval.id), removedRequest.approval, 'rejeição de catálogo obsoleto não modifica a decisão pendente');

  const continuedProduct = createCatalogProduct({ name: 'Produto alterado após aprovação', category: 'Teste', description: 'Fictício', price: 50, cost: 12, stock: 10, track_stock: true, item_type: 'physical', unit: 'un' });
  const continuedContact = uid('cnt');
  db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'Cliente continuação obsoleta', ?, 'novo', 'geral', 0, '{}', ?, ?)").run(continuedContact, `558196${Date.now().toString().slice(-7)}`, staleNow, staleNow);
  db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'client', 'Quero desconto no produto alterado', '{}', ?)").run(uid('msg'), continuedContact, staleNow);
  const continuedRequest = registerApprovalRequest({ contactId: continuedContact, agent, products: listCatalogProducts(), contract: { kind: 'approval_request', category: 'discount', summary: 'Cliente pediu desconto para produto alterado.', productId: continuedProduct.id, original: {}, requested: { amount: 45 } } });
  const continuedApproval = decideApproval({ contactId: continuedContact, approvalId: continuedRequest.approval.id, action: 'approve', expectedVersion: continuedRequest.approval.version, body: {}, req: ownerReq });
  db.prepare('UPDATE products SET price = ? WHERE id = ?').run(55, continuedProduct.id);
  const approvedMessages = db.prepare('SELECT COUNT(*) n FROM messages WHERE contact_id=?').get(continuedContact).n;
  const approvedCalls = ai.chamadas.length;
  let transportCalls = 0;
  const transport = async () => { transportCalls++; return { sent: true }; };
  const assertStale = async () => {
    const continuation = await continueAfterHumanApproval(continuedApproval.id, transport);
    assert.equal(continuation.stale, true);
    assert.equal(continuation.ok, false);
    assert.equal(transportCalls, 0, 'oferta obsoleta não chega ao transporte');
    assert.equal(ai.chamadas.length, approvedCalls, 'oferta obsoleta não gera novo turno no modelo');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM messages WHERE contact_id=?').get(continuedContact).n, approvedMessages);
    const state = getApproval(continuedApproval.id);
    assert.equal(state.status, 'approved');
    assert.equal(state.continuationStatus, 'stale');
    assert.equal(state.version, continuedApproval.version);
    assert.deepEqual(state.decision, continuedApproval.decision);
    assert.equal(state.consumedAt, null);
    assert.equal(state.continuationAttempts, continuedApproval.continuationAttempts);
  };
  await assertStale();
  await assertStale();
  db.prepare('UPDATE products SET price = ? WHERE id = ?').run(50, continuedProduct.id);
  await assertStale();
} finally {
  ai.desligar();
}

console.log('OK Human Approval: produto real preservado entre turnos e ID inventado recusado');
