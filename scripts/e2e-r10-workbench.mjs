import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const t = await startTestServer();
const ok = async (path, init) => {
  const result = await t.api(path, init);
  assert.ok(result.status < 300, `${init?.method || 'GET'} ${path}: ${result.status} ${result.text}`);
  return result.json;
};
const browser = await chromium.launch({ headless: true });
try {
  const contact = await ok('/api/contacts', { method: 'POST', body: { name: 'Fixture E2E bancada', phone: '5511999001010' } });
  const makeOrder = async (name, extra = {}) => (await ok('/api/orders', { method: 'POST', body: { contact_id: contact.id, customer_name: name, expected_delivery_at: '2020-01-01', items: [{ item_name: name, quantity: 1, unit_price: 10 }], ...extra } })).order;
  const overdue = await makeOrder('E2E atrasado ativo');
  const overdueCanceled = await makeOrder('E2E atrasado cancelado');
  const overdueComplete = await makeOrder('E2E atrasado concluído');
  const pickupReady = await makeOrder('E2E retirada pronta', { logistics_state: 'retirada' });
  const pickupUnready = await makeOrder('E2E retirada pendente', { logistics_state: 'retirada' });
  const mixedOrder = await makeOrder('E2E etapas independentes', { items: [
    { item_name: 'E2E item em preparo', quantity: 1, unit_price: 10 },
    { item_name: 'E2E item recebido', quantity: 1, unit_price: 10 },
  ] });
  const lineInPrep = mixedOrder.items.find((line) => line.item_name === 'E2E item em preparo');
  const lineReceived = mixedOrder.items.find((line) => line.item_name === 'E2E item recebido');
  await ok(`/api/orders/${mixedOrder.id}/production-exception`, { method: 'POST', body: { reason: 'fixture E2E isolada' } });
  const individual = await ok(`/api/production/orders/${mixedOrder.id}/mode`, { method: 'PATCH', body: { mode: 'item', expectedVersion: mixedOrder.aggregate_version } });
  await ok(`/api/production/orders/${mixedOrder.id}/lines/${lineInPrep.id}/stage`, { method: 'PATCH', body: { toStage: 'preparo', expectedVersion: individual.aggregate_version } });
  await ok('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: overdueCanceled.id, toStage: 'cancelado' } });
  await ok(`/api/orders/${overdueComplete.id}/production-exception`, { method: 'POST', body: { reason: 'fixture E2E isolada' } });
  await ok(`/api/production/orders/${overdueComplete.id}/progress`, { method: 'POST', body: { lineId: overdueComplete.items[0].id, completedQty: 1, cancelledQty: 0 } });
  await ok(`/api/orders/${pickupReady.id}/production-exception`, { method: 'POST', body: { reason: 'fixture E2E isolada' } });
  await ok(`/api/production/orders/${pickupReady.id}/progress`, { method: 'POST', body: { lineId: pickupReady.items[0].id, completedQty: 1, cancelledQty: 0 } });
  for (const id of [overdueComplete.id, pickupReady.id]) {
    await ok('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: id, toStage: 'preparo' } });
    await ok('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: id, toStage: 'conferencia', override: true, overrideReason: 'conferência fixture' } });
  }
  await ok('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: overdueComplete.id, toStage: 'concluido', override: true, overrideReason: 'conclusão fixture' } });
  assert.equal((await t.api(`/api/operations/orders?q=${overdueComplete.id}`)).json.orders[0]?.op_stage, 'concluido', 'fixture de conclusão realmente concluída');

  const context = await browser.newContext({ baseURL: t.base });
  const cookies = t.api.cookies().split('; ').filter(Boolean).map((part) => {
    const i = part.indexOf('='); return { name: part.slice(0, i), value: part.slice(i + 1), url: t.base };
  });
  await context.addCookies(cookies);
  const page = await context.newPage();
  await page.goto('/?tab=mesa', { waitUntil: 'domcontentloaded' });
  const dismissWelcome = async () => {
    const dialog = page.locator('.nv');
    const skip = dialog.getByRole('button', { name: 'Pular', exact: true });
    if (await dialog.count()) { await skip.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {}); if (await skip.count()) await skip.click({ force: true }); }
  };
  await page.locator('.nv').waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
  await dismissWelcome();
  const reviewDir = process.env.BANCADA_REVIEW_DIR;
  const awaitWorkbenchReady = async () => {
    await page.getByRole('heading', { name: 'Minha bancada' }).waitFor({ state: 'visible', timeout: 15000 });
    // The workspace and its catalog sources are loaded asynchronously; wait for both
    // before capturing or interacting with any of the filter buttons.
    await page.waitForFunction(() => {
      const workbench = [...document.querySelectorAll('section')].find((el) => el.textContent?.includes('Minha bancada'));
      const sources = document.querySelector('[data-testid="catalog-sources"], [aria-label="Fontes"]');
      return Boolean(workbench && workbench.textContent && sources);
    }, { timeout: 15000 }).catch(() => {});
  };
  if (reviewDir) {
    await mkdir(reviewDir, { recursive: true });
    for (const viewport of [{ name: 'desktop', width: 1600, height: 950 }, { name: 'mobile', width: 390, height: 844 }]) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto('/?tab=mesa', { waitUntil: 'domcontentloaded' });
      await page.locator('.nv').waitFor({ state: 'visible', timeout: 1500 }).catch(() => {});
      await dismissWelcome();
      await awaitWorkbenchReady();
      await page.screenshot({ path: path.join(reviewDir, `minha-bancada-${viewport.name}.png`), fullPage: true });
    }
    await page.setViewportSize({ width: 1600, height: 950 });
    await page.goto('/?tab=mesa', { waitUntil: 'domcontentloaded' });
    await dismissWelcome();
  }
  const listRows = () => page.locator('section[aria-label="Lista de pedidos"] tbody tr');
  const listRequests = [];
  page.on('request', (request) => { if (request.url().includes('/api/operations/orders?')) listRequests.push(request.url()); });
  const openIndicator = async (label) => {
    await page.goto('/?tab=mesa', { waitUntil: 'domcontentloaded' });
    await page.locator('.nv').waitFor({ state: 'visible', timeout: 1500 }).catch(() => {});
    await dismissWelcome();
    await awaitWorkbenchReady();
    const indicator = page.getByRole('button', { name: new RegExp(label) }).first();
    await indicator.waitFor({ timeout: 15000 });
    await indicator.click();
    await page.locator('section[aria-label="Lista de pedidos"]').waitFor({ timeout: 15000 });
    await page.waitForFunction(() => document.querySelector('section[aria-label="Lista de pedidos"] tbody')?.children.length > 0 || document.querySelector('section[aria-label="Lista de pedidos"] .muted')?.textContent === '0 resultado(s)');
  };

  await openIndicator('Atrasados');
  assert.ok(listRequests.some((url) => new URL(url).searchParams.get('deadline') === 'overdue'), `clique atrasados envia filtro: ${listRequests.join(' | ')}`);
  const overdueNames = await listRows().allTextContents();
  assert.ok(overdueNames.some((row) => row.includes(overdue.id)), 'clique em atrasados abre a lista filtrada');
  assert.ok(!overdueNames.some((row) => row.includes(overdueCanceled.id) || row.includes(overdueComplete.id)), `atrasados não lista pedidos cancelados/concluídos: ${JSON.stringify({ overdueNames, canceled: overdueCanceled.id, complete: overdueComplete.id })}`);

  await openIndicator('Aguardando retirada');
  const pickupNames = await listRows().allTextContents();
  assert.ok(pickupNames.some((row) => row.includes(pickupReady.id)), 'clique em retirada abre lista de pedidos prontos');
  assert.ok(!pickupNames.some((row) => row.includes(pickupUnready.id)), 'retirada pendente só entra após produção e conferência');
  assert.ok(!pickupNames.some((row) => row.includes(overdueCanceled.id)), 'retirada exclui cancelados');
  await openIndicator('Atrasados');
  const mixedRow = page.locator('section[aria-label="Lista de pedidos"] tbody tr').filter({ hasText: mixedOrder.id });
  await mixedRow.getByRole('button', { name: 'Abrir' }).click();
  await page.getByRole('tab', { name: 'Produção', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Arquivos e arte do pedido' });
  const firstStage = drawer.getByLabel('Etapa de produção de E2E item em preparo');
  const secondStage = drawer.getByLabel('Etapa de produção de E2E item recebido');
  await firstStage.waitFor(); await secondStage.waitFor();
  assert.equal(await firstStage.inputValue(), 'preparo');
  assert.equal(await secondStage.inputValue(), 'recebido');
  const stageMove = page.waitForResponse((response) => response.url().includes(`/api/production/orders/${mixedOrder.id}/lines/${lineReceived.id}/stage`) && response.request().method() === 'PATCH');
  await secondStage.selectOption('preparo');
  assert.equal((await (await stageMove).json()).ok, true, 'seletor da linha salva a etapa individual');
  await page.getByRole('button', { name: 'Fechar', exact: true }).click();
  await openIndicator('Atrasados');
  await page.locator('section[aria-label="Lista de pedidos"] tbody tr').filter({ hasText: mixedOrder.id }).getByRole('button', { name: 'Abrir' }).click();
  await page.getByRole('tab', { name: 'Produção', exact: true }).click();
  assert.equal(await page.getByRole('dialog', { name: 'Arquivos e arte do pedido' }).getByLabel('Etapa de produção de E2E item recebido').inputValue(), 'preparo', 'etapa individual persiste no recarregamento do painel');
  await context.close();
  console.log('R10 workbench indicator navigation: PASS');
} finally { await browser.close(); t.stop(); }
