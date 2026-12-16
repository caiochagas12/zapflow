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
  const contact = await ok('/api/contacts', { method: 'POST', body: { name: 'Fixture E2E proposta PDF', phone: '5511999001111' } });
  const proposal = (await ok('/api/proposals', { method: 'POST', body: { contact_id: contact.id, title: 'Proposta E2E PDF R11', content_md: 'Escopo público E2E.', amount: 0 } })).proposal;
  await ok(`/api/proposals/${proposal.id}/itens`, { method: 'PUT', body: { itens: [{ nome: 'Produto negociado E2E', descricao: 'Especificação de proposta', quantidade: 2, unidade: 'un', preco_unit_cents: 2100, desconto_cents: 100 }] } });

  const context = await browser.newContext({ baseURL: t.base });
  const cookies = t.api.cookies().split('; ').filter(Boolean).map((part) => {
    const i = part.indexOf('='); return { name: part.slice(0, i), value: part.slice(i + 1), url: t.base };
  });
  await context.addCookies(cookies);
  const page = await context.newPage();
  await page.goto('/?tab=proposals', { waitUntil: 'domcontentloaded' });
  const dialog = page.locator('.nv');
  const skip = dialog.getByRole('button', { name: 'Pular', exact: true });
  if (await dialog.count()) { await skip.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {}); if (await skip.count()) await skip.click({ force: true }); }
  await page.getByText(proposal.title, { exact: true }).first().click();
  const responsePromise = new Promise((resolve) => {
    const listener = (response) => {
      if (response.url().includes(`/api/proposals/${proposal.id}/documents/quotation`)) { context.off('response', listener); resolve(response); }
    };
    context.on('response', listener);
  });
  await page.getByRole('button', { name: /Orçamento PDF/ }).click();
  const response = await responsePromise;
  assert.equal(response.status(), 200);
  assert.match(response.headers()['content-type'] || '', /application\/pdf/);
  const downloaded = await context.request.get(response.url());
  assert.equal(downloaded.status(), 200);
  assert.match((await downloaded.body()).toString('latin1'), /Produto negociado E2E/);
  await context.close();
  console.log('R11 proposal PDF browser download: PASS');
} finally { await browser.close(); t.stop(); }
