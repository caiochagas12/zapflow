import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t = await startTestServer();
const browser = await chromium.launch();

const errors = [];

async function api(path, options, client = t.api) {
  const response = await client(path, options);
  assert.ok(response.status < 300, response.text);
  return response.json;
}

async function session(client = t.api) {
  const context = await browser.newContext({ baseURL: t.base });
  await context.addCookies(client.cookies().split('; ').filter(Boolean).map((pair) => {
    const i = pair.indexOf('=');
    return { name: pair.slice(0, i), value: pair.slice(i + 1), url: t.base };
  }));
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
  await dismissOnboarding(page);
  if (!page.url().includes('tab=kanban')) await page.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
  return page;
}

try {
  const physical = `Produto físico R25 ${Date.now()}`;
  const customer = `Cliente R25 ${Date.now()}`;
  const product = await api('/api/products', { method: 'POST', body: { name: physical, price: 80, category: 'Camisetas', item_type: 'physical', track_stock: false } });
  const physicalProduct = product.product || product;
  const makeOrder = (name, extra = {}) => api('/api/orders', { method: 'POST', body: { customer_name: name, items: [{ item_name: name, quantity: 1, unit_price: 10 }], ...extra } });
  const overdue = await makeOrder('Pedido atrasado R25', { deadline_at: '2020-01-01' });
  const production = await makeOrder('Pedido produção R25');
  await api(`/api/orders/${production.order.id}/production-exception`, { method: 'POST', body: { reason: 'Fixture em produção' } });
  await api('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: production.order.id, toStage: 'preparo' } });
  await api('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: production.order.id, toStage: 'em_producao', override: true, overrideReason: 'Fixture em produção' } });
  const multi = await api('/api/orders', { method: 'POST', body: { customer_name: 'Pedido multitem detalhes R25', items: [
    { item_name: 'Agenda', quantity: 4, unit_price: 20 },
    { item_name: 'Caneca', quantity: 2, unit_price: 15 },
  ] } });
  await api(`/api/orders/${multi.order.id}/production-exception`, { method: 'POST', body: { reason: 'Fixture multitem' } });
  await api(`/api/production/orders/${multi.order.id}/progress`, { method: 'POST', body: { lineId: multi.order.items[0].id, completedQty: 1, cancelledQty: 1 } });
  await api('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: multi.order.id, toStage: 'preparo' } });
  const pickup = await makeOrder('Retirada pronta R25', { logistics_state: 'retirada' });
  await api(`/api/orders/${pickup.order.id}/production-exception`, { method: 'POST', body: { reason: 'fixture E2E' } });
  await api(`/api/production/orders/${pickup.order.id}/progress`, { method: 'POST', body: { lineId: pickup.order.items[0].id, completedQty: 1, cancelledQty: 0 } });
  for (const stage of ['preparo', 'conferencia', 'entrega']) await api('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: pickup.order.id, toStage: stage, ...(stage !== 'preparo' ? { override: true, overrideReason: 'Fixture validada' } : {}) } });
  const today = new Date().toLocaleDateString('en-CA');
  const page = await session();
  const multiCard = page.locator('.lead-card').filter({ hasText: 'Pedido multitem detalhes R25' });
  await expect(multiCard).toBeVisible();
  await multiCard.click();
  const productionDrawer = page.getByRole('dialog', { name: 'Arquivos e arte do pedido' });
  await expect(productionDrawer).toContainText('Detalhes do pedido');
  await expect(productionDrawer.getByRole('tab', { name: 'Itens' })).toHaveAttribute('aria-selected', 'true');
  const itemDetails = page.getByRole('region', { name: 'Detalhes dos itens do pedido' });
  await expect(itemDetails).toBeVisible();
  await expect(itemDetails).toContainText('Agenda');
  await expect(itemDetails).toContainText('4 unidades');
  await expect(itemDetails).toContainText('Feitos: 1');
  await expect(itemDetails).toContainText('Cancelados: 1');
  await expect(itemDetails).toContainText('Pendentes: 2');
  await expect(itemDetails).toContainText('Caneca');
  await expect(itemDetails).toContainText('2 unidades');
  await productionDrawer.getByRole('tab', { name: 'Produção' }).click();
  await expect(productionDrawer.getByRole('region', { name: 'Detalhes dos itens do pedido' })).toBeHidden();
  await expect(productionDrawer.getByText('Controlar etapas por item')).toBeVisible();
  await productionDrawer.getByRole('tab', { name: 'Itens' }).click();
  for (const viewport of [{ name: 'desktop', width: 1600, height: 1000 }, { name: 'mobile', width: 390, height: 844 }]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const box = await productionDrawer.boundingBox();
    const metrics = await productionDrawer.locator('.kb-order-sheet-body').evaluate((el) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    console.log(`${viewport.name}: dialog=${JSON.stringify(box)} body=${JSON.stringify(metrics)}`);
    if (process.env.TEMP) await page.screenshot({ path: `${process.env.TEMP}/pedido-${viewport.name}.png`, fullPage: true });
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
  }
  await page.setViewportSize({ width: 1600, height: 950 });
  await page.getByRole('button', { name: 'Fechar' }).click();
  await page.getByRole('button', { name: 'Registrar pedido' }).click();
  await page.getByLabel('Nome do cliente').fill(customer);
  await page.getByLabel('Produto do item 1').selectOption({ label: physical });
  await page.getByLabel('Preço do item 1').fill('67.50');
  await page.getByLabel('Especificação').fill('Camisa personalizada para evento');
  await page.getByLabel('Personalização').check();
  await page.getByLabel('Aprovação de arte').check();
  await page.getByLabel('Prazo combinado').fill(today);
  await page.getByLabel('Recebido agora').fill('33.75');
  const posted = page.waitForResponse((r) => r.url().endsWith('/api/orders') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Lançar pedido' }).click();
  const { order } = await (await posted).json();
  assert.ok(order?.id);
  const financial = await api(`/api/orders/${order.id}/financial`);
  assert.equal(financial.revenueCents, 6750);

  const cards = [
    { title: 'Atrasados', filter: ['deadline', 'overdue'], customer: 'Pedido atrasado R25' },
    { title: 'Entregas de hoje', filter: ['deadline', 'today'], customer },
    { title: /Em produção:/, filter: ['stageSet', 'em_producao'], customer: 'Pedido produção R25' },
    { title: 'Aguardando retirada', filter: ['logistics', 'retirada'], customer: 'Retirada pronta R25' },
  ];
  for (const card of cards) {
    const pendingRequest = page.waitForRequest((request) => request.url().includes('/api/operations/orders?'));
    await page.getByRole('button', { name: card.title }).click();
    const listRequest = await pendingRequest;
    assert.equal(new URL(listRequest.url()).searchParams.get(card.filter[0]), card.filter[1]);
    const list = page.getByRole('region', { name: 'Lista de pedidos' });
    await expect(list).toBeVisible();
    await expect(list.getByRole('button', { name: 'Remover filtro da bancada' })).toBeVisible();
    await expect(list.getByRole('row', { name: new RegExp(card.customer) })).toBeVisible();
  }
  assert.deepEqual(errors, []);
  console.log('R22–R25 physical product order, negotiated price, shirt customization, financial record, and production-card filters: PASS');
} finally {
  await browser.close();
  t.stop();
}
