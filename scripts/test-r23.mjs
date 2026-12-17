import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop } = await startTestServer();
try {
  const productResult = await api('/api/catalog/v3/products', { method: 'POST', body: { name: 'Camisa R23', item_type: 'physical', category: 'Vestuário', price: 80, cost: 20, stock: 10, unit: 'un' } });
  assert.equal(productResult.status, 201);
  const product = productResult.json.product;
  const created = await api('/api/orders', { method: 'POST', body: { customer_name: 'Teste R23', items: [{ product_id: product.id, item_name: product.name, quantity: 2, unit_price_cents: 7500, specification: 'Cor: Azul · Tamanho: M · Material: Algodão · Estampa: Logo', supplier: 'Fornecedor restrito', acquisition_cost_cents: 1800 }] } });
  assert.equal(created.status, 200);
  const line = created.json.order.items[0];
  assert.equal(line.unit_price_cents, 7500, 'preço negociado pode divergir do catálogo');
  assert.equal(line.unit_cost_cents, 1800, 'custo unitário escolhido prevalece sobre estoque/catálogo');
  assert.match(line.composition_json, /Cor: Azul/);
  assert.equal(line.supplier, undefined, 'fornecedor não aparece no retorno operacional');
  const financial = await api(`/api/orders/${created.json.order.id}/financial`);
  assert.equal(financial.status, 200);
  assert.equal(financial.json.lines[0].supplier, 'Fornecedor restrito', 'fornecedor privado reaparece no painel financeiro');
  assert.equal(financial.json.lines[0].unit_cost_cents, 1800);

  const noCost = await api('/api/orders', { method: 'POST', body: { customer_name: 'Teste R23 sem custo', items: [{ item_name: 'Camisa sem custo', quantity: 1, unit_price_cents: 8000, specification: 'Cor: preta' }] } });
  assert.equal(noCost.status, 200);
  assert.equal(noCost.json.order.items[0].cost_status, 'unknown', 'custo ausente mantém fallback sem confirmar zero');
  const fallbackCost = await api('/api/orders', { method: 'POST', body: { customer_name: 'Teste R23 fallback R11', items: [{ item_name: 'Linha custo fallback', quantity: 1, unit_price_cents: 5000, unit_cost_cents: 1234 }] } });
  assert.equal(fallbackCost.status, 200);
  assert.equal(fallbackCost.json.order.items[0].unit_cost_cents, 1234, 'unit_cost_cents legado continua aceito');
  console.log('R23 PASS: preço por pedido, especificação, custo escolhido, fornecedor privado por linha e custo ausente');
} finally {
  stop();
}
