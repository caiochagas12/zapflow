import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t = await startTestServer();
const browser = await chromium.launch();
try {
  const api = async (path, options) => { const response = await t.api(path, options); assert.ok(response.status < 300, response.text); return response.json; };
  const customer = `Itens E2E ${Date.now()}`;
  const { order } = await api('/api/orders', { method: 'POST', body: { customer_name: customer, items: [{ item_name: 'Item base E2E', quantity: 1, unit_price_cents: 1000 }, { item_name: 'Item mantido', quantity: 1, unit_price_cents: 1000 }] } });
  await api(`/api/orders/${order.id}/payment`, { method: 'POST', body: { amountCents: 2000, amount: 20, method: 'pix', description: 'Pedido quitado para E2E' } });
  const context = await browser.newContext({ baseURL: t.base });
  await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(pair => { const i = pair.indexOf('='); return { name: pair.slice(0, i), value: pair.slice(i + 1), url: t.base }; }));
  const page = await context.newPage(); await page.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' }); await dismissOnboarding(page);
  const list = page.getByRole('region', { name: 'Lista de pedidos' });
  if (!await list.getByRole('textbox', { name: 'Buscar pedidos' }).count()) await page.getByRole('button', { name: /^Lista \(/ }).click();
  const row = list.getByRole('row', { name: new RegExp(customer) }); await row.getByRole('button', { name: 'Abrir', exact: true }).click(); await page.getByRole('tab', { name: 'Itens', exact: true }).click();
  const items = page.locator('.kb-order-exchanges');
  await items.getByRole('button', { name: 'Excluir item Item base E2E' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancelar' }).click(); await expect(items.getByText('Item base E2E')).toBeVisible();
  await items.getByRole('button', { name: 'Excluir item Item base E2E' }).click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir item' }).click(); await expect(items.locator('.koe-lines').getByText('Item base E2E')).toHaveCount(0);
  await items.getByRole('button', { name: 'Adicionar item' }).click(); await items.getByRole('button', { name: 'Avulso' }).click(); await items.getByLabel('Nome do item').fill('Avulso E2E'); await items.getByLabel('Preço unitário').fill('15');
  await expect(items).toContainText('A receber após adicionar: R$ 5,00'); await items.getByRole('button', { name: 'Adicionar item' }).last().click(); await expect(items).toContainText('Avulso E2E');
  await page.getByRole('button', { name: 'Fechar', exact: true }).click(); await row.getByRole('button', { name: 'Abrir', exact: true }).click(); await page.getByRole('tab', { name: 'Itens', exact: true }).click(); await expect(page.locator('.kb-order-exchanges')).toContainText('Avulso E2E');
  const saved = await api(`/api/orders/${order.id}/exchanges`); assert.equal(saved.exchanges.length, 2); assert.ok(saved.exchanges.some(e => e.action === 'remove')); assert.ok(saved.exchanges.some(e => e.action === 'add'));
  console.log('Order item removal, addition, history and reopen: PASS'); await context.close();
} finally { await browser.close(); t.stop(); }
