import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const t = await startTestServer();
const ok = async (path, init, client = t.api) => {
  const result = await client(path, init);
  assert.ok(result.status < 300, `${init?.method || 'GET'} ${path}: ${result.status} ${result.text}`);
  return result.json;
};
const pdf = async (path, client = t.api) => {
  const response = await fetch(`${t.base}${path}`, { headers: { Cookie: client.cookies(), Origin: t.base } });
  assert.equal(response.status, 200, `${path}: ${response.status}`);
  assert.match(response.headers.get('content-type') || '', /application\/pdf/);
  return Buffer.from(await response.arrayBuffer()).toString('latin1');
};

const readable = (pdf) => Array.from(pdf.matchAll(/\(((?:\\.|[^\\)])*)\) Tj ET/g), (match) => match[1]).join(' ');

try {
  const contact = await ok('/api/contacts', { method: 'POST', body: { name: 'Cliente PDF R11', phone: '5511999008111' } });
  const proposal = (await ok('/api/proposals', { method: 'POST', body: { contact_id: contact.id, title: 'Proposta negociada R11', content_md: 'Escopo comercial.', amount: 0 } })).proposal;
  await ok(`/api/proposals/${proposal.id}/itens`, { method: 'PUT', body: { itens: [
    { nome: 'Kit negociado R11', descricao: 'Impressão e acabamento', quantidade: 2, unidade: 'un', preco_unit_cents: 3450, desconto_cents: 200 },
  ] } });
  assert.equal(proposal.order_id || null, null, 'orçamento começa sem pedido convertido');
  const proposalPdf = await pdf(`/api/proposals/${proposal.id}/documents/quotation`);
  assert.match(proposalPdf, /Kit negociado R11/);
  assert.match(proposalPdf, /Impress.o e acabamento/);
  assert.match(proposalPdf, /Valor unit.rio: R\$ 34,50/);
  assert.match(proposalPdf, /Valor do or.amento: R\$ 67,00/);
  assert.doesNotMatch(proposalPdf, /Custo unit.rio|Notas internas|Valor recebido|Saldo a receber/);

  const order = (await ok('/api/orders', { method: 'POST', body: {
    initial_received_cents: 5000, payment_method: 'pix',
    customer_name: 'Cliente PDF R11', notes: 'NOTA_INTERNA_R11', deadline_at: '2027-01-10', expected_delivery_at: '2027-01-12', event_date: '2027-01-15', delivery_address: 'ENDERECO_INTERNO_R11', delivery_instructions: 'INSTRUCAO_ENTREGA_R11',
    items: [
      { item_name: 'Item interno R11', quantity: 2, unit_price: 91.23, unit_cost_cents: 1234, specification: 'Papel técnico R11; acabamento fosco', personalization: { cor: 'azul especial R11' } },
      ...Array.from({ length: 95 }, (_, i) => ({ item_name: `Linha longa R11 ${String(i).padStart(3, '0')}`, quantity: 1, unit_price: 1.01 })),
    ],
  } })).order;
  const line = order.items.find((item) => item.item_name === 'Item interno R11');
  const personalization = await ok(`/api/orders/${order.id}/lines/${line.id}/personalizations`, { method: 'POST', body: { unitIndex: 1, specs: { cor: 'azul especial R11', nome: 'MARCA_PERSONALIZACAO_R11' } } });
  assert.ok(personalization.personalization);
  await ok(`/api/orders/${order.id}/direct-costs`, { method: 'POST', body: { title: 'Frete fornecedor R11', amountCents: 500 } });
  const customerPdf = await pdf(`/api/orders/${order.id}/documents/service-order`);
  const orderQuotePdf = await pdf(`/api/orders/${order.id}/documents/quotation`);
  const internalPdf = await pdf(`/api/orders/${order.id}/documents/internal-service-order`);
  for (const content of [customerPdf, orderQuotePdf, internalPdf]) {
    assert.match(content, /D'ARTES/);
    assert.match(content, /Helvetica-Bold/);
    assert.ok(Number(content.match(/\/Count (\d+)/)?.[1]) > 1, 'PDF longo é paginado');
    assert.match(content, /Linha longa R11 094/);
    assert.match(content, /P.gina [0-9]+ de [0-9]+/);
  }
  assert.match(customerPdf, /R\$ 91,23/);
  assert.match(customerPdf, /Sinal combinado:/);
  assert.match(customerPdf, /Valor recebido: R\$ 50,00/);
  assert.match(customerPdf, /Saldo a receber: R\$ 228,41/);
  assert.doesNotMatch(orderQuotePdf, /Valor recebido|Saldo a receber/);
  assert.doesNotMatch(internalPdf, /Sinal combinado|Valor recebido|Saldo a receber/);
  assert.doesNotMatch(customerPdf, /R\$ 12,34|NOTA_INTERNA_R11|azul especial R11/);
  assert.doesNotMatch(orderQuotePdf, /R\$ 12,34|NOTA_INTERNA_R11/);
  assert.match(internalPdf, /Custo unit.rio: R\$ 12,34/);
  assert.match(internalPdf, /Custo total conhecido: R\$ 29,68/);
  assert.match(readable(internalPdf), /Especifica..o t.cnica.*Papel t.cnico R11/);
  assert.match(internalPdf, /Unidade 1.*MARCA_PERSONALIZACAO_R11/);
  assert.doesNotMatch(readable(internalPdf), /personalizationRequired|artworkApprovalRequired|\btrue\b|\bfalse\b/);
  assert.match(internalPdf, /NOTA_INTERNA_R11/);
  assert.match(internalPdf, /Prazo combinado: 10\/01\/2027/);
  assert.match(internalPdf, /Previs.o de entrega: 12\/01\/2027/);
  assert.match(internalPdf, /Data do evento: 15\/01\/2027/);
  assert.match(internalPdf, /ENDERECO_INTERNO_R11|INSTRUCAO_ENTREGA_R11/);
  assert.doesNotMatch(internalPdf, /R\$ 91,23|Total ao cliente/);

  const role = (await ok('/api/rede/cargos')).cargos.find((cargo) => cargo.nome === 'Vendedor');
  const { financeiro: _financeiro, ...modulesWithoutFinance } = role.permissoes.modulos;
  const restrictedRole = (await ok('/api/rede/cargos', { method: 'POST', body: { nome: 'R11 sem valores', icone: 'package', cor: '#2563eb', permissoes: { ...role.permissoes, modulos: { ...modulesWithoutFinance, funil: ['ver'] }, verValores: false } } })).cargo;
  const unitId = (await ok('/api/rede')).unidadeAtual.id;
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Pessoa R11', email: 'pdf-r11@teste.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unitId, cargoId: restrictedRole.id }] } });
  const limited = t.novoCliente(); await limited.entrar('pdf-r11@teste.local', 'SenhaForte123');
  assert.equal((await limited(`/api/orders/${order.id}/financial`)).status, 403);
  assert.equal((await limited(`/api/orders/${order.id}/direct-costs`, { method: 'POST', body: { title: 'Custo proibido', amountCents: 1234 } })).status, 403);
  assert.equal((await limited(`/api/orders/${order.id}/production-exception`, { method: 'POST', body: { reason: 'Exceção proibida' } })).status, 403);
  const visibleOrder = (await ok('/api/bootstrap', undefined, limited)).orders.find((entry) => entry.id === order.id);
  assert.equal(visibleOrder.financial, null);
  assert.equal(visibleOrder.items.find((entry) => entry.id === line.id).unit_cost_cents, null);
  const listedOrder = (await ok('/api/operations/orders', undefined, limited)).orders.find((entry) => entry.id === order.id);
  assert.equal(listedOrder.financial, null);
  assert.equal(listedOrder.items.find((entry) => entry.id === line.id).unit_cost_cents, null);
  const production = await ok(`/api/production/orders/${order.id}`, undefined, limited);
  assert.equal(production.lines.find((entry) => entry.id === line.id).unit_cost_cents, null);
  const safeQuote = await pdf(`/api/proposals/${proposal.id}/documents/quotation`, limited);
  assert.doesNotMatch(safeQuote, /R\$/);
  const safeOrderPdf = await pdf(`/api/orders/${order.id}/documents/service-order`, limited);
  assert.doesNotMatch(safeOrderPdf, /R\$|Valor recebido|Saldo a receber/);
  const productionSheet = await pdf(`/api/orders/${order.id}/documents/internal-service-order`, limited);
  assert.match(readable(productionSheet), /Papel t.cnico R11/);
  assert.match(productionSheet, /MARCA_PERSONALIZACAO_R11/);
  assert.doesNotMatch(productionSheet, /R\$|Custo total conhecido|Valor recebido|Saldo a receber/);

  const salesRole = (await ok('/api/rede/cargos', { method: 'POST', body: { nome: 'R11 venda sem financeiro', icone: 'package', cor: '#2563eb', permissoes: { ...role.permissoes, modulos: { ...modulesWithoutFinance, funil: ['ver'] }, verValores: true } } })).cargo;
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Pessoa Vendas R11', email: 'pdf-vendas-r11@teste.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unitId, cargoId: salesRole.id }] } });
  const sales = t.novoCliente(); await sales.entrar('pdf-vendas-r11@teste.local', 'SenhaForte123');
  const salesPdf = await pdf(`/api/orders/${order.id}/documents/service-order`, sales);
  assert.match(salesPdf, /R\$ 91,23/);
  assert.doesNotMatch(salesPdf, /Valor recebido|Saldo a receber|NOTA_INTERNA_R11|Custo unit.rio/);

  console.log('R11 native order and proposal PDFs: PASS');
} finally { t.stop(); }
