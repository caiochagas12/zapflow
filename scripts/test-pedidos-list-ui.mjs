import assert from 'node:assert/strict';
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
  const contact = await ok('/api/contacts', { method: 'POST', body: { name: 'E2E UI Pedidos', phone: '5511999009191' } });
  const order = await ok('/api/orders', { method: 'POST', body: {
    contact_id: contact.id,
    customer_name: 'E2E UI Pedidos',
    items: [{ item_name: 'E2E item visual', quantity: 2, unit_price: 12 }],
  } });

  const context = await browser.newContext({ baseURL: t.base, viewport: { width: 1440, height: 900 } });
  const cookies = t.api.cookies().split('; ').filter(Boolean).map((part) => {
    const i = part.indexOf('='); return { name: part.slice(0, i), value: part.slice(i + 1), url: t.base };
  });
  await context.addCookies(cookies);
  const page = await context.newPage();
  await page.goto('/?tab=pedidos', { waitUntil: 'domcontentloaded' });
  await page.locator('.nv').waitFor({ state: 'visible', timeout: 1500 }).catch(() => {});
  const welcome = page.locator('.nv');
  if (await welcome.count()) await welcome.getByRole('button', { name: 'Pular', exact: true }).click({ force: true }).catch(() => {});

  const list = page.locator('section[aria-label="Lista de pedidos"]');
  const row = list.locator('tbody tr').filter({ hasText: order.order.id });
  await row.waitFor({ state: 'visible', timeout: 15000 });
  assert.equal(await list.getByText('Buscar', { exact: true }).count(), 1, 'campo de busca tem rótulo visível');
  assert.equal(await row.locator('.kb-order-stage').innerText(), 'Recebido', 'etapa interna aparece com rótulo humano');
  assert.equal(await row.locator('.kb-order-id').count(), 1, 'identificador usa apresentação compacta');

  const desktopGeometry = await list.locator('.table-wrap').evaluate((wrap) => {
    const table = wrap.querySelector('table');
    const select = wrap.querySelector('tbody select');
    return {
      wrapWidth: wrap.clientWidth,
      tableWidth: table.getBoundingClientRect().width,
      background: getComputedStyle(select).backgroundColor,
      surface: getComputedStyle(wrap).backgroundColor,
      radius: parseFloat(getComputedStyle(select).borderTopLeftRadius),
      minHeight: parseFloat(getComputedStyle(select).minHeight),
    };
  });
  assert.ok(desktopGeometry.tableWidth >= desktopGeometry.wrapWidth - 1, `tabela preenche a lista: ${JSON.stringify(desktopGeometry)}`);
  assert.equal(desktopGeometry.background, desktopGeometry.surface, `seletor acompanha o tema: ${JSON.stringify(desktopGeometry)}`);
  assert.ok(desktopGeometry.radius >= 8, `seletor usa controles do sistema: ${JSON.stringify(desktopGeometry)}`);
  assert.ok(desktopGeometry.minHeight >= 34, `seletor tem alvo de toque legível: ${JSON.stringify(desktopGeometry)}`);

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileGeometry = await list.locator('.table-wrap').evaluate((wrap) => ({
    pageWidth: document.documentElement.clientWidth,
    bodyWidth: document.body.scrollWidth,
    wrapWidth: wrap.clientWidth,
    contentWidth: wrap.scrollWidth,
  }));
  assert.ok(mobileGeometry.bodyWidth <= mobileGeometry.pageWidth + 1, `página não ganha rolagem horizontal: ${JSON.stringify(mobileGeometry)}`);
  assert.ok(mobileGeometry.contentWidth > mobileGeometry.wrapWidth, `rolagem horizontal fica contida na tabela: ${JSON.stringify(mobileGeometry)}`);
  await context.close();
  console.log('Pedidos list UI desktop/mobile: PASS');
} finally {
  await browser.close();
  t.stop();
}
