import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const baseURL = process.env.E2E_BASE_URL || 'http://127.0.0.1:4184';
const stamp = Date.now();
const account = {
  name: 'R07.2a E2E',
  email: `r072a-${stamp}@example.test`,
  password: 'R07.2a-Synthetic-Only!',
};

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ baseURL, acceptDownloads: true });
const page = await context.newPage();

try {
  await page.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
  const installHeading = page.getByRole('heading', { name: 'Vamos criar sua conta' });
  await installHeading.waitFor({ timeout: 15000 }).catch(() => {});
  if (await installHeading.count()) {
    await page.getByLabel('Seu nome', { exact: true }).fill(account.name);
    await page.getByLabel('E-mail de acesso', { exact: true }).fill(account.email);
    await page.getByLabel('Senha', { exact: true }).fill(account.password);
    await page.getByLabel('Repita a senha', { exact: true }).fill(account.password);
    await page.getByRole('button', { name: 'Continuar', exact: true }).click();
    await page.getByLabel('Nome da empresa', { exact: true }).fill('R07.2a Synthetic');
    await page.getByLabel('Segmento', { exact: true }).fill('E2E');
    await page.getByLabel('O que a empresa faz', { exact: true }).fill('Fixture sintético para validação');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Criar conta e entrar', exact: true }).click();
  }

  await page.request.post('/api/system/onboarding/complete', { data: { skipped: true } });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  const firstAccountDialog = page.locator('div.nv.pc');
  const firstAccountSkip = firstAccountDialog.locator('button').filter({ hasText: 'Pular' }).first();
  if (await firstAccountSkip.count()) await firstAccountSkip.click({ force: true });
  await page.getByRole('button', { name: 'Registrar pedido', exact: true }).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Registrar pedido', exact: true }).click();
  await page.getByRole('textbox', { name: 'Nome do cliente', exact: true }).fill('Cliente E2E Sintético');
  const product = page.locator('select').last();
  await product.selectOption({ label: 'Landing Page de Alta Conversão (R$ 1.990,00 · Ilimitado)' });
  await page.getByRole('button', { name: 'Lançar pedido', exact: true }).click();
  await page.getByText('Cliente E2E Sintético', { exact: true }).waitFor();

  const card = page.getByRole('article').filter({ hasText: 'Cliente E2E Sintético' });
  let pdfRequestUrl = '';
  context.on('request', (request) => { if (request.url().includes('/documents/quotation')) pdfRequestUrl = request.url(); });
  const popupPromise = context.waitForEvent('page');
  await card.getByRole('button', { name: 'Abrir orçamento para impressão', exact: true }).click();
  const pdf = await popupPromise;
  await pdf.waitForLoadState('domcontentloaded').catch(() => {});
  await page.waitForTimeout(500);
  const pdfUrl = pdf.url() || pdfRequestUrl;
  assert.match(pdfUrl, /\/api\/orders\/[^/]+\/documents\/quotation$/);
  const pdfResponse = await context.request.get(pdfUrl);
  assert.equal(pdfResponse.status(), 200);
  assert.match(pdfResponse.headers()['content-type'] || '', /application\/pdf/);

  const mobile = await browser.newContext({ baseURL, storageState: await context.storageState(), viewport: { width: 390, height: 844 } });
  const mobilePage = await mobile.newPage();
  await mobilePage.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
  await mobilePage.getByRole('heading', { name: 'Funil', exact: true }).waitFor();
  await mobile.close();

  console.log(JSON.stringify({ ok: true, baseURL, syntheticLogin: true, pdfDownload: true, mobileViewport: true }));
} finally {
  await browser.close();
}
