import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { startTestServer } from './lib/servidor-de-teste.mjs';

assert.ok(process.argv[2], 'Informe um diretório de destino para as amostras fictícias.');
const destination = path.resolve(process.argv[2]);
const t = await startTestServer();
const ok = async (url, init) => {
  const response = await t.api(url, init);
  assert.ok(response.status < 300, `${init?.method || 'GET'} ${url}: ${response.status} ${response.text}`);
  return response.json;
};
const savePdf = async (url, filename) => {
  const response = await fetch(`${t.base}${url}`, { headers: { Cookie: t.api.cookies(), Origin: t.base } });
  assert.equal(response.status, 200, `${url}: ${response.status}`);
  assert.match(response.headers.get('content-type') || '', /application\/pdf/);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  await writeFile(path.join(destination, filename), bytes);
};
const names = 'Alice André Beatriz Breno Caio Camila Diana Daniel Elisa Felipe Gabriela Heitor Isabela João Júlia Luís Marina Mateus Natália Otávio Paula Rafael Renata Samuel Sofia Tiago Valéria Vinícius Yasmin Zélia'.split(' ');

try {
  await mkdir(destination, { recursive: true });
  const contact = await ok('/api/contacts', { method: 'POST', body: { name: 'Turma Horizonte 2027 (fictícia)', phone: '5511999008111' } });
  const { proposal } = await ok('/api/proposals', { method: 'POST', body: { contact_id: contact.id, title: 'Personalizados para formatura 2027', content_md: 'Proposta fictícia para conferir a apresentação do orçamento.', amount: 0 } });
  await ok(`/api/proposals/${proposal.id}/itens`, { method: 'PUT', body: { itens: [
    { nome: 'Camiseta personalizada — Formatura 2027', descricao: 'Estampa azul no peito e nome nas costas.', quantidade: 30, unidade: 'un', preco_unit_cents: 5000, desconto_cents: 5000 },
    { nome: 'Caneca de cerâmica — 325 ml', descricao: 'Sublimação em duas faces.', quantidade: 12, unidade: 'un', preco_unit_cents: 3500 },
  ] } });
  await savePdf(`/api/proposals/${proposal.id}/documents/quotation`, '00-Proposta.pdf');
  const { order } = await ok('/api/orders', { method: 'POST', body: {
    customer_name: 'Turma Horizonte 2027 (fictícia)', delivery_address: 'Rua das Amostras, 120 - Jardim Modelo',
    delivery_instructions: 'Entregar na recepção entre 9h e 12h.', logistics_state: 'entrega', notes: 'Separar por tamanho e conferir a grafia antes da prensagem.',
    deadline_at: '2027-01-14', expected_delivery_at: '2027-01-15', event_date: '2027-01-16',
    discount_cents: 5000, freight_cents: 3000, initial_received_cents: 95000, payment_method: 'pix',
    items: [
      { item_name: 'Camiseta personalizada - Formatura 2027', quantity: 30, unit_price_cents: 5000, unit_cost_cents: 2200, specification: 'Malha branca. Estampa azul no peito e nome nas costas.', personalization_required: true },
      { item_name: 'Caneca de cerâmica - 325 ml', quantity: 12, unit_price_cents: 3500, unit_cost_cents: 1400, specification: 'Sublimação em duas faces. Embalar individualmente.' },
    ],
  } });
  const financial = await ok(`/api/orders/${order.id}/financial`);
  assert.equal(financial.receivedCents, 95000);
  assert.equal(financial.outstandingCents, 95000);
  assert.equal(financial.directCostCents, 82800);
  const camiseta = order.items.find((item) => item.item_name.startsWith('Camiseta'));
  assert.ok(camiseta);
  for (let i = 0; i < names.length; i++) {
    await ok(`/api/orders/${order.id}/lines/${camiseta.id}/personalizations`, { method: 'POST', body: { unitIndex: i + 1, specs: { nome: names[i], tamanho: ['P', 'M', 'G'][i % 3] } } });
  }
  await savePdf(`/api/orders/${order.id}/documents/quotation`, '01-Orcamento.pdf');
  await savePdf(`/api/orders/${order.id}/documents/service-order`, '02-OS-Cliente.pdf');
  await savePdf(`/api/orders/${order.id}/documents/internal-service-order`, '03-OS-Interna.pdf');
  console.log(`PDFs gerados em ${destination}`);
} finally { t.stop(); }
