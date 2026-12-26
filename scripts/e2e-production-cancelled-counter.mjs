import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t = await startTestServer();
const browser = await chromium.launch({ channel: 'chrome' });
const pageErrors = [];

async function api(path, options) {
  const response = await t.api(path, options);
  assert.ok(response.status < 300, response.text);
  return response.json;
}

async function openOrder(page, customerName) {
  const card = page.locator('.lead-card').filter({ hasText: customerName });
  await expect(card).toBeVisible();
  await card.click();
  return page.getByRole('dialog', { name: 'Arquivos e arte do pedido' });
}

try {
  const customerName = `Cliente cancelamento contador ${Date.now()}`;
  const itemName = `Item cancelamento contador ${Date.now()}`;
  const orderedQty = 3;
  const created = await api('/api/orders', {
    method: 'POST',
    body: { customer_name: customerName, notes: 'Confirmando: 3 unidades via PIX', items: [{ item_name: itemName, quantity: orderedQty, unit_price: 10, specification: 'Logo à esquerda da alça' }] },
  });
  const order = created.order;
  await api(`/api/orders/${order.id}/production-exception`, { method: 'POST', body: { reason: 'Cenário Chromium isolado' } });
  await api('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: order.id, toStage: 'preparo' } });
  await api('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: order.id, toStage: 'em_producao', override: true, overrideReason: 'Cenário Chromium isolado' } });

  const context = await browser.newContext({ baseURL: t.base });
  await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map((pair) => {
    const index = pair.indexOf('=');
    return { name: pair.slice(0, index), value: pair.slice(index + 1), url: t.base };
  }));
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
  await dismissOnboarding(page);
  if (!page.url().includes('tab=kanban')) await page.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });

  const orderCard = page.locator('.lead-card').filter({ hasText: customerName });
  await expect(orderCard).toContainText(`3× ${itemName}`);
  await expect(orderCard).not.toContainText(/Confirmando:|Logo à esquerda/);
  if (process.env.EVAL_CARD_SCREENSHOT) await orderCard.screenshot({ path: process.env.EVAL_CARD_SCREENSHOT });
  let drawer = await openOrder(page, customerName);
  await drawer.getByRole('tab', { name: 'Ficha técnica' }).click();
  await expect(drawer.locator('textarea').first()).toHaveValue('Logo à esquerda da alça');
  await drawer.getByRole('tab', { name: 'Produção', exact: true }).click();
  await drawer.getByRole('button', { name: 'Controlar etapas por item', exact: true }).click();

  const line = drawer.locator('.kb-item-production > div').filter({ has: page.getByText(itemName, { exact: true }) });
  const stageSelect = line.getByLabel(`Etapa de produção de ${itemName}`);
  await expect(stageSelect).toBeVisible();
  const increaseCancelled = line.getByRole('button', { name: `Aumentar cancelados de ${itemName}` });
  for (let count = 0; count < orderedQty; count += 1) await increaseCancelled.click();
  await expect(line.getByLabel('Cancelados', { exact: true })).toHaveValue(String(orderedQty));
  const saved = page.waitForResponse((response) => response.url().includes(`/api/production/orders/${order.id}/progress`) && response.request().method() === 'POST');
  await line.getByRole('button', { name: 'Salvar quantidades', exact: true }).click();
  assert.equal((await saved).status(), 200);
  await expect(line.getByText('Cancelado', { exact: true })).toBeVisible();
  await expect(line.getByText('Pronto', { exact: true })).toHaveCount(0);
  await expect(stageSelect).toHaveCount(0);

  await drawer.getByRole('tab', { name: 'Itens', exact: true }).click();
  const itemDetails = drawer.getByRole('region', { name: 'Detalhes dos itens do pedido' });
  const item = itemDetails.locator('article').filter({ has: page.getByText(itemName, { exact: true }) });
  await expect(item.getByText('Cancelado', { exact: true })).toBeVisible();
  await expect(item.getByText('Pronto', { exact: true })).toHaveCount(0);

  await drawer.getByRole('button', { name: 'Fechar', exact: true }).click();
  drawer = await openOrder(page, customerName);
  await drawer.getByRole('tab', { name: 'Produção', exact: true }).click();
  const reopenedLine = drawer.locator('.kb-item-production > div').filter({ has: page.getByText(itemName, { exact: true }) });
  await expect(reopenedLine.getByText('Cancelado', { exact: true })).toBeVisible();
  await expect(reopenedLine.getByText('Pronto', { exact: true })).toHaveCount(0);
  await expect(reopenedLine.getByLabel(`Etapa de produção de ${itemName}`)).toHaveCount(0);
  assert.deepEqual(pageErrors, []);
  console.log('Production cancellation counter: PASS');
} finally {
  await browser.close();
  t.stop();
}
