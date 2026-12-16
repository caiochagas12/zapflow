import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop } = await startTestServer();
const ok = async (path, init = {}) => {
  const r = await api(path, init);
  assert.ok(r.status < 300, `${init.method || 'GET'} ${path}: ${r.status} ${r.text}`);
  return r.json;
};

try {
  const contact = await ok('/api/contacts', { method: 'POST', body: { name: 'Cliente R02', phone: '5511999000001' } });
  const productA = (await ok('/api/catalog/v3/products', { method: 'POST', body: { name: 'R02 Produto A', item_type: 'service', category: 'R02', price: 30, cost: 10 } })).product;
  const productB = (await ok('/api/catalog/v3/products', { method: 'POST', body: { name: 'R02 Produto B', item_type: 'service', category: 'R02', price: 20, cost: 5 } })).product;

  const proposal = (await ok('/api/proposals', { method: 'POST', body: { contact_id: contact.id, title: 'Orçamento R02', amount: 0, content_md: 'Itens negociados.' } })).proposal;
  await ok(`/api/proposals/${proposal.id}/itens`, { method: 'PUT', body: { itens: [
    { product_id: productA.id, nome: productA.name, quantidade: 2, preco_unit_cents: 3000, desconto_cents: 0 },
    { product_id: productB.id, nome: productB.name, quantidade: 1, preco_unit_cents: 2000, desconto_cents: 0 },
  ] } });
  const moved = await ok(`/api/commercial/proposals/${proposal.id}/stage`, { method: 'PATCH', body: { stage: 'orcamento_enviado' } });
  assert.equal(moved.proposal.commercial_stage, 'orcamento_enviado');

  // Aceite mantém o fluxo de contrato existente; a conversão não cria um segundo financeiro.
  await ok(`/api/proposals/${proposal.id}/aceitar`, { method: 'POST', body: { canal: 'manual', quem: 'Cliente R02' } });
  const beforeEntries = (await ok('/api/finance/v3/entries')).entries;
  const converted = await ok(`/api/proposals/${proposal.id}/convert-order`, { method: 'POST' });
  assert.equal(converted.order.items.length, 2, 'conversão preserva todos os itens');
  assert.equal(converted.proposal.commercial_stage, 'venda_confirmada');
  assert.ok(converted.order.source_proposal_id === proposal.id);
  assert.equal(converted.order.payment_policy_enforced, 1);
  assert.equal(converted.order.deposit_required_cents, Math.ceil(Math.round(converted.order.total_amount * 100) / 2));
  const afterEntries = (await ok('/api/finance/v3/entries')).entries;
  assert.equal(afterEntries.length, beforeEntries.length, 'contrato aceito não ganha recebível duplicado pelo pedido');
  const noted = await ok(`/api/orders/${converted.order.id}`, { method: 'PATCH', body: { notes: 'Conferido pela operação' } });
  assert.equal(noted.total_amount, converted.order.total_amount);
  assert.equal(noted.items.length, 2);
  assert.equal((await ok('/api/finance/v3/entries')).entries.length, afterEntries.length, 'editar pedido de contrato não duplica recebível');

  const repeated = await ok(`/api/proposals/${proposal.id}/convert-order`, { method: 'POST' });
  assert.equal(repeated.deduplicated, true);
  const concurrent = await Promise.all([
    api(`/api/proposals/${proposal.id}/convert-order`, { method: 'POST' }),
    api(`/api/proposals/${proposal.id}/convert-order`, { method: 'POST' }),
  ]);
  assert.ok(concurrent.every((r) => r.status === 200));
  assert.equal(new Set(concurrent.map((r) => r.json.order.id)).size, 1);

  const lost = (await ok('/api/proposals', { method: 'POST', body: { contact_id: contact.id, title: 'Perdido R02', amount: 10, content_md: 'Sem fechamento.' } })).proposal;
  const lostResult = await ok(`/api/commercial/proposals/${lost.id}/stage`, { method: 'PATCH', body: { stage: 'perdido' } });
  assert.equal(lostResult.proposal.commercial_stage, 'perdido');
  assert.equal(lostResult.proposal.lost_reason, '');
  const reopened = await ok(`/api/proposals/${lost.id}`, { method: 'PATCH', body: { status: 'draft' } });
  assert.equal(reopened.proposal.commercial_stage, 'em_elaboracao');
  const direct = await ok(`/api/proposals/${lost.id}/convert-order`, { method: 'POST' });
  assert.equal(direct.proposal.contrato_id, null);
  assert.equal(direct.order.items.length, 1);
  assert.equal((await api(`/api/proposals/${lost.id}`, { method: 'PATCH', body: { doc_type: 'aviso' } })).status, 409);
  assert.equal((await api(`/api/commercial/proposals/${lost.id}/stage`, { method: 'PATCH', body: { stage: 'perdido' } })).status, 409);
  const directRetry = await ok(`/api/proposals/${lost.id}/convert-order`, { method: 'POST' });
  assert.equal(directRetry.order.id, direct.order.id);
  const history = await ok(`/api/commercial/proposals/${proposal.id}/history`);
  assert.ok(history.history.some((entry) => entry.to_stage === 'venda_confirmada'));

  console.log('✅ R02 comercial: itens, Kanban, aceite/contrato, conversão idempotente, financeiro sem duplicação e perda arquivada aprovados.');
} finally {
  stop();
}
