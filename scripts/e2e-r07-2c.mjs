import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const baseURL = process.env.E2E_BASE_URL || 'http://127.0.0.1:4184';
const stamp = Date.now();
const account = { name: 'R07.2c E2E', email: `r072c-${stamp}@example.test`, password: 'R07.2c-Synthetic-Only!' };
const results = {};
const fixturePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ baseURL, acceptDownloads: true });
const page = await context.newPage();

async function run(id, fn) {
  console.log(`START ${id}`);
  try { await fn(); results[id] = 'PASS'; }
  catch (error) { results[id] = `FAIL: ${error instanceof Error ? error.message : String(error)}`; }
  console.log(`${id} ${results[id]}`);
}

async function selectClient(p, name) {
  const combo = p.getByRole('combobox', { name: 'Cliente', exact: true }).first();
  await combo.fill(name);
  await p.getByRole('option', { name: new RegExp(name) }).first().click();
}

async function openOrderList(p) {
  await p.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
  const listButton = p.getByRole('button', { name: /^Lista \(/ }).first();
  await listButton.waitFor({ timeout: 8000 });
  await listButton.click();
  await p.getByLabel('Lista de pedidos').waitFor({ timeout: 8000 });
}

try {
  await page.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
  const install = page.getByRole('heading', { name: 'Vamos criar sua conta' });
  await install.waitFor({ timeout: 15000 }).catch(() => {});
  if (await install.count()) {
    await page.getByLabel('Seu nome', { exact: true }).fill(account.name);
    await page.getByLabel('E-mail de acesso', { exact: true }).fill(account.email);
    await page.getByLabel('Senha', { exact: true }).fill(account.password);
    await page.getByLabel('Repita a senha', { exact: true }).fill(account.password);
    await page.getByRole('button', { name: 'Continuar', exact: true }).click();
    await page.getByLabel('Nome da empresa', { exact: true }).fill('R07.2c Synthetic');
    await page.getByLabel('Segmento', { exact: true }).fill('E2E');
    await page.getByLabel('O que a empresa faz', { exact: true }).fill('Fixture sintético');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Criar conta e entrar', exact: true }).click();
  }
  await dismissOnboarding(page);

  const products = [];
  while (products.length < 2) {
    const response = await page.request.post('/api/products', { data: { name: `Produto E2E ${products.length + 1}`, category: 'E2E', price: 25 + products.length, item_type: 'service', track_stock: false } });
    const createdProduct = await response.json();
    assert.ok(response.ok(), JSON.stringify(createdProduct));
    products.push(createdProduct.product || createdProduct);
  }
  const contact = await (await page.request.post('/api/contacts', { data: { name: 'Cliente R07.2c', phone: `5511999${String(stamp).slice(-7)}` } })).json();
  const order = await (await page.request.post('/api/orders', { data: { contact_id: contact.id, customer_name: contact.name, items: products.slice(0, 2).map((p, i) => ({ product_id: p.id, quantity: i + 1, specification: `Spec ${i + 1}` })) } })).json();
  console.log(`FIXTURES ${JSON.stringify({ contact, order })}`);
  assert.equal(order.ok, true, JSON.stringify(order));
  const orderId = order.order.id;
  console.log(`SETUP ${orderId}`);

  await run('E01', async () => {
    await page.goto('/?tab=proposals', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Gerar com IA', exact: true }).click();
    await page.getByRole('button', { name: 'Escrever manual', exact: true }).click();
    await selectClient(page, contact.name);
    await page.locator('input[placeholder*="Prestação"]').fill('Orçamento E01');
    await page.locator('input[type="number"]').fill('123.45');
    await page.locator('textarea').fill('Proposta sintética E01');
    await page.getByRole('button', { name: 'Salvar e abrir Folha A4', exact: true }).click();
    await page.getByRole('heading', { name: 'Orçamento E01', exact: true }).waitFor();
    await page.getByRole('tab', { name: 'Folha A4', selected: true }).waitFor();
    await page.getByRole('button', { name: 'Preenchido', exact: true }).click();
    await page.locator('.guia-sheet-a4 [contenteditable="true"]').first().waitFor();
  });

  await run('E02', async () => {
    await page.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Registrar pedido', exact: true }).click();
    await page.getByRole('textbox', { name: 'Nome do cliente', exact: true }).fill('Cliente E02');
    const lines = page.locator('select[aria-label^="Produto do item"]');
    await lines.nth(0).selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Adicionar item', exact: true }).click();
    await lines.nth(1).selectOption({ index: 2 });
    await page.getByLabel('Quantidade do item 2', { exact: true }).fill('2');
    await page.getByRole('button', { name: 'Lançar pedido', exact: true }).click();
    await page.getByText('Cliente E02', { exact: true }).waitFor();
  });

  await run('E03', async () => {
    await page.goto('/?tab=cash', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
    assert.match(await page.locator('body').innerText(), /Financeiro/);
    assert.doesNotMatch(await page.locator('body').innerText(), /Falha ao carregar|Erro interno/);
  });

  await run('E04', async () => {
    await page.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Ver pedidos').first().click();
    await page.waitForTimeout(1500);
    const cancel = page.getByTitle(/Cancelar pedido/).first();
    await cancel.click();
    await page.waitForTimeout(500);
    const saved = await (await page.request.get('/api/bootstrap')).json();
    assert.equal(saved.orders.some((item) => item.op_stage === 'cancelado'), true);
  });

  await run('E05', async () => {
    await openOrderList(page);
    await page.getByRole('button', { name: 'Abrir', exact: true }).first().click();
    await page.getByRole('tab', { name: 'Arquivos e arte', exact: true }).click();
    await page.getByRole('dialog', { name: 'Arquivos e arte do pedido' }).getByText('Personalizações', { exact: true }).waitFor();
  });

  await run('E06', async () => {
    const drawer = page.getByRole('dialog', { name: 'Arquivos e arte do pedido' });
    await drawer.locator('input[type="file"]').nth(0).setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: fixturePng });
    await drawer.getByText('fixture.png', { exact: true }).waitFor();
    await drawer.getByLabel('Unidade', { exact: true }).fill('1');
    await drawer.getByLabel('Texto', { exact: true }).fill('Nome E2E');
    await drawer.getByRole('button', { name: 'Adicionar personalização' }).click();
    await drawer.getByText('Unidade 1: {"texto":"Nome E2E"}', { exact: true }).waitFor();
  });

  await run('E07', async () => {
    const drawer = page.getByRole('dialog', { name: 'Arquivos e arte do pedido' });
    await drawer.getByLabel('Destino da arte').selectOption({ label: 'Unidade 1 · Nome E2E' });
    await drawer.locator('input[type="file"]').nth(1).setInputFiles({ name: 'artwork.png', mimeType: 'image/png', buffer: fixturePng });
    await drawer.getByText(/v\d+ · Aguardando aprovação/).waitFor();
    await drawer.getByRole('button', { name: 'Aprovar', exact: true }).click();
    await drawer.getByText(/v\d+ · Aprovada/).waitFor();
    await drawer.getByRole('button', { name: 'Fechar' }).click();
  });

  await run('E08', async () => {
    await page.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
    await page.getByText(contact.name, { exact: true }).first().waitFor();
    const card = page.getByRole('article').filter({ hasText: contact.name }).first();
    let requested = '';
    const onRequest = (request) => { if (request.url().includes('/documents/')) requested = request.url(); };
    context.on('request', onRequest);
    for (const [title, suffix] of [['Abrir orçamento para impressão', 'quotation'], ['Abrir ordem de serviço — cliente', 'service-order'], ['Abrir ordem de serviço — interna', 'internal-service-order']]) {
      requested = '';
      let requestUrl = '';
      const popup = context.waitForEvent('page');
      await card.getByTitle(title).click();
      const child = await popup;
      requestUrl = child.url() || requested;
      assert.match(requestUrl, new RegExp(`/documents/${suffix}$`));
      const response = await context.request.get(requestUrl);
      assert.equal(response.status(), 200);
      assert.match(response.headers()['content-type'] || '', /application\/pdf/);
      await child.close();
    }
    context.off('request', onRequest);
  });

  await run('E09', async () => {
    await openOrderList(page);
    const beforeOrders = (await (await page.request.get('/api/bootstrap')).json()).orders;
    const source = beforeOrders.find((item) => item.id === orderId);
    assert.ok(source);
    const before = beforeOrders.map((item) => item.id);
    await page.locator('tbody tr').filter({ hasText: orderId }).getByRole('button', { name: 'Duplicar' }).click();
    await page.waitForFunction(async (ids) => {
      const data = await (await fetch('/api/bootstrap')).json();
      return data.orders.some((item) => !ids.includes(item.id));
    }, before);
    const after = (await (await page.request.get('/api/bootstrap')).json()).orders;
    const copies = after.filter((item) => !before.includes(item.id));
    assert.equal(copies.length, 1);
    assert.notEqual(copies[0].id, source.id);
    assert.equal(copies[0].total_amount, source.total_amount);
    assert.equal(copies[0].items_count, source.items_count);
    assert.deepEqual(after.find((item) => item.id === source.id), source);
  });

  await run('E10', async () => {
    await openOrderList(page);
    const row = page.locator('tbody tr').filter({ hasText: orderId }).first();
    const state = row.locator('select');
    await state.selectOption('retirada');
    await page.waitForTimeout(700);
    const saved = await (await page.request.get('/api/operations/orders?page=1&pageSize=100')).json();
    assert.equal(saved.orders.find((item) => item.id === orderId)?.logistics_state, 'retirada');
  });

  await run('E11', async () => {
    await openOrderList(page);
    const list = page.getByRole('region', { name: 'Lista de pedidos' });
    const search = list.getByRole('textbox', { name: 'Buscar pedidos' });
    await search.fill(contact.name);
    const filtered = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/operations/orders' && url.searchParams.get('q') === contact.name;
    });
    await search.press('Enter');
    assert.ok((await filtered).ok());
    await list.getByText(contact.name, { exact: true }).first().waitFor();
  });

  await run('E12', async () => {
    await page.goto('/?tab=mesa', { waitUntil: 'domcontentloaded' });
    await page.getByText('Minha bancada', { exact: true }).waitFor();
    await page.getByRole('button', { name: /Atrasados/ }).click().catch(() => {});
  });

  await run('E13', async () => {
    const second = await context.newPage();
    await second.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
    await page.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Ver pedidos').first().click();
    await second.getByLabel('Ver pedidos').first().click();
    const firstMove = page.getByTitle(/Cancelar pedido/).first();
    await firstMove.click();
    const staleMove = second.getByTitle(/Cancelar pedido/).first();
    await staleMove.click();
    await second.getByText(/alterado|atualize/i).waitFor({ timeout: 5000 });
    await second.close();
  });

  await run('E14', async () => {
    const mobile = await browser.newContext({ baseURL, storageState: await context.storageState(), viewport: { width: 390, height: 844 }, acceptDownloads: true });
    const mp = await mobile.newPage();
    await mp.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
    await mp.getByRole('button', { name: 'Registrar pedido', exact: true }).click();
    await mp.getByRole('button', { name: 'Adicionar item', exact: true }).click();
    assert.equal(await mp.locator('select[aria-label^="Produto do item"]').count(), 2);
    await mp.getByRole('button', { name: 'Remover item 2', exact: true }).click();
    assert.equal(await mp.locator('select[aria-label^="Produto do item"]').count(), 1);
    await mobile.close();
  });

  const ok = Object.values(results).every((x) => x === 'PASS');
  console.log(JSON.stringify({ ok, baseURL, results, orderId }));
  if (!ok) process.exitCode = 1;
} finally {
  await browser.close();
}
