import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { chromium, expect } from '@playwright/test';
import sharp from 'sharp';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const evidence = process.env.ZAPFLOW_CATALOG_PHOTO_EVIDENCE_DIR;
if (evidence) fs.mkdirSync(evidence, { recursive: true });
const capture = (page, name) => evidence ? page.screenshot({ path: path.join(evidence, name + '.png') }) : Promise.resolve();
const server = await startTestServer();
const browser = await chromium.launch({ headless: true });
const route = '/api/catalog/v3/products';
const create = async (name, extra = {}) => {
  const r = await server.api(route, { method: 'POST', body: { name, price: 28, ...extra } });
  assert.equal(r.status, 201);
  return r.json.product;
};
const get = async (id) => (await server.api(route + '/' + id)).json.product;
const file = async (color) => ({
  name: color + '.png',
  mimeType: 'image/png',
  buffer: await sharp({ create: { width: 40, height: 32, channels: 3, background: color } }).png().toBuffer(),
});
const legacyUrl = 'https://legacy.photo.fixture/caneca.png';
const open = async (client, width, legacyBytes) => {
  const context = await browser.newContext({ baseURL: server.base, viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  await context.route('**/*', r => new URL(r.request().url()).origin === server.base ? r.continue() : r.abort());
  if (legacyBytes) await context.route(legacyUrl, r => r.fulfill({ contentType: 'image/png', body: legacyBytes }));
  await context.addInitScript(() => {
    const revoke = URL.revokeObjectURL.bind(URL);
    window.__revokedPhotoUrls = [];
    URL.revokeObjectURL = url => { window.__revokedPhotoUrls.push(url); revoke(url); };
  });
  await context.addCookies(client.cookies().split('; ').filter(Boolean).map(part => {
    const i = part.indexOf('=');
    return { name: part.slice(0, i), value: part.slice(i + 1), url: server.base };
  }));
  const page = await context.newPage();
  await page.goto('/?tab=catalog');
  await dismissOnboarding(page);
  if (!page.url().includes('tab=catalog')) await page.goto('/?tab=catalog');
  await page.locator('.atlas-catalog-card').first().waitFor();
  return { page, context };
};
const dialog = page => page.getByRole('dialog', { name: 'Cadastro de item' });
const card = (page, name) => page.locator('.atlas-catalog-card').filter({ hasText: name });
const edit = async (page, name) => {
  await card(page, name).getByRole('button', { name: 'Editar ' + name }).click();
  await expect(dialog(page)).toBeVisible();
  return dialog(page);
};
const preview = d => d.getByRole('img', { name: 'Prévia da foto do produto' });
const readyImage = async img => {
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate(el => el.complete && el.naturalWidth > 0)).toBe(true);
};
const confirm = async (page, d) => {
  const request = page.waitForResponse(r => r.request().method() === 'PUT' && /\/api\/catalog\/v3\/products\/[^/]+\/photo$/.test(new URL(r.url()).pathname));
  await d.getByRole('button', { name: /Salvar alterações|Criar item/ }).click();
  const response = await request;
  assert.ok(response.ok());
  assert.ok(response.request().headers()['x-zapflow-unidade'], 'foto deve carregar o contexto explícito da unidade');
  await expect(d).toHaveCount(0);
};

try {
  const name = 'Caneca Foto EVAL';
  const p = await create(name);
  const red = await file('red');
  const blue = await file('blue');
  const { page, context } = await open(server.api, 1440);
  let photoWrites = 0;
  let productPatches = 0;
  page.on('request', req => {
    const pathname = new URL(req.url()).pathname;
    if (req.method() === 'PUT' && pathname.endsWith('/photo')) photoWrites++;
    if (req.method() === 'PATCH' && pathname === route + '/' + p.id) productPatches++;
  });
  let d = await edit(page, name);
  await expect(d.getByLabel('Selecionar foto do produto')).toHaveCount(1, { timeout: 3000 });
  await d.getByLabel('Selecionar foto do produto').setInputFiles({ name: 'arquivo.txt', mimeType: 'text/plain', buffer: Buffer.from('não é foto') });
  await expect(d.getByRole('alert')).toContainText('JPEG, PNG ou WebP');
  assert.equal(photoWrites, 0);
  const chooser = page.waitForEvent('filechooser');
  await d.getByRole('button', { name: 'Selecionar foto', exact: true }).click();
  await (await chooser).setFiles(red);
  await readyImage(preview(d));
  assert.equal(photoWrites, 0);
  assert.equal((await get(p.id)).photo_url, '');
  const previewUrl = await preview(d).getAttribute('src');
  assert.match(previewUrl, /^blob:/);
  const revoked = url => page.evaluate(src => window.__revokedPhotoUrls.includes(src), url);
  assert.equal(await revoked(previewUrl), false);
  await d.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect.poll(() => revoked(previewUrl)).toBe(true);
  assert.equal(photoWrites, 0);
  assert.equal((await get(p.id)).photo_url, '');
  d = await edit(page, name);
  await d.getByLabel('Selecionar foto do produto').setInputFiles(red);
  await readyImage(preview(d));
  await expect(d.getByText('red.png', { exact: true })).toBeVisible();
  await expect(d.getByRole('button', { name: 'Trocar foto' })).toBeVisible();
  await capture(page, 'photo-desktop-preview');
  await confirm(page, d);
  const firstUrl = (await get(p.id)).photo_url;
  assert.ok(firstUrl);
  await readyImage(card(page, name).getByRole('img', { name, exact: true }));
  await page.reload();
  await readyImage(card(page, name).getByRole('img', { name, exact: true }));
  assert.equal(photoWrites, 1);
  assert.equal(productPatches, 0, 'editar apenas a foto não deve regravar produto, estoque ou variantes');
  await capture(page, 'photo-desktop-card');
  console.log('PASS_CATALOG_PHOTO_UI_DESKTOP');
  await context.close();

  const mobile = await open(server.api, 390);
  const mp = mobile.page;
  d = await edit(mp, name);
  await readyImage(preview(d));
  await d.getByLabel('Selecionar foto do produto').setInputFiles(blue);
  await readyImage(preview(d));
  assert.equal((await get(p.id)).photo_url, firstUrl);
  await expect(d.getByText('blue.png', { exact: true })).toBeVisible();
  await capture(mp, 'photo-mobile-preview');
  await confirm(mp, d);
  const secondUrl = (await get(p.id)).photo_url;
  assert.notEqual(secondUrl, firstUrl);
  d = await edit(mp, name);
  await d.getByRole('button', { name: 'Remover foto local' }).click();
  await expect(preview(d)).toHaveCount(0);
  assert.equal((await get(p.id)).photo_url, secondUrl);
  await confirm(mp, d);
  assert.equal((await get(p.id)).photo_url, '');
  assert.equal(await mp.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  console.log('PASS_CATALOG_PHOTO_UI_MOBILE');
  await mobile.context.close();

  const createView = await open(server.api, 1440);
  const cp = createView.page;
  let newPosts = 0;
  let retryPatches = 0;
  cp.on('request', req => {
    const p = new URL(req.url()).pathname;
    if (req.method() === 'POST' && p === route) newPosts++;
    if (req.method() === 'PATCH' && p.startsWith(route + '/')) retryPatches++;
  });
  await cp.locator('.atlas-catalog').getByRole('button', { name: 'Novo item', exact: true }).click();
  d = dialog(cp);
  const name2 = 'Novo item com foto EVAL';
  await d.getByLabel('Nome do item').fill(name2);
  await d.getByLabel('Preço de venda (R$)', { exact: true }).fill('28');
  await d.getByLabel('Selecionar foto do produto').setInputFiles(red);
  await readyImage(preview(d));
  let failOnce = true;
  await cp.route('**/api/catalog/v3/products/*/photo', r => {
    if (failOnce && r.request().method() === 'PUT') {
      failOnce = false;
      return r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Foto recusada no EVAL' }) });
    }
    return r.continue();
  });
  await d.getByRole('button', { name: 'Criar item', exact: true }).click();
  await expect(d.getByRole('alert')).toContainText('Item salvo');
  const products = (await server.api(route)).json.products.filter(v => v.name === name2);
  assert.equal(products.length, 1);
  assert.equal(products[0].photo_url, '');
  await confirm(cp, d);
  const after = (await server.api(route)).json.products.filter(v => v.name === name2);
  assert.equal(after.length, 1);
  assert.equal(after[0].id, products[0].id);
  assert.equal(newPosts, 1);
  assert.equal(retryPatches, 0, 'retentativa apenas de foto não reenvia atributos do produto salvo');
  assert.ok(after[0].photo_url);
  await readyImage(card(cp, name2).getByRole('img', { name: name2, exact: true }));
  console.log('PASS_CATALOG_PHOTO_UI_PARTIAL_RETRY');
  await createView.context.close();

  const fallbackProduct = await create('Item com URL legada', { image_url: legacyUrl });
  const legacy = await open(server.api, 1440, red.buffer);
  const lp = legacy.page;
  const legacyImg = () => card(lp, fallbackProduct.name).getByRole('img', { name: fallbackProduct.name, exact: true });
  await readyImage(legacyImg());
  assert.equal(await legacyImg().getAttribute('src'), legacyUrl);
  d = await edit(lp, fallbackProduct.name);
  await d.getByLabel('Selecionar foto do produto').setInputFiles(blue);
  await confirm(lp, d);
  await readyImage(legacyImg());
  await expect(legacyImg()).toHaveAttribute('src', /^blob:/);
  d = await edit(lp, fallbackProduct.name);
  await d.getByRole('button', { name: 'Remover foto local' }).click();
  await readyImage(preview(d));
  assert.equal(await preview(d).getAttribute('src'), legacyUrl);
  await confirm(lp, d);
  assert.equal((await get(fallbackProduct.id)).image_url, legacyUrl);
  await readyImage(legacyImg());
  await expect(legacyImg()).toHaveAttribute('src', legacyUrl);
  console.log('PASS_CATALOG_PHOTO_UI_LEGACY');
  await legacy.context.close();

  const rede = (await server.api('/api/rede')).json;
  const role = (await server.api('/api/rede/cargos')).json.cargos.find(c => c.nome === 'Recepcionista');
  const created = await server.api('/api/rede/pessoas', { method: 'POST', body: { nome: 'Recepção Foto EVAL', email: 'recepcao@photo-ui.fixture', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: rede.unidadeAtual.id, cargoId: role.id }] } });
  assert.equal(created.status, 200);
  const reader = server.novoCliente();
  assert.equal((await reader.entrar('recepcao@photo-ui.fixture', 'SenhaForte123')).status, 200);
  const readonly = await open(reader, 1440);
  const readCard = card(readonly.page, name2);
  await readyImage(readCard.getByRole('img', { name: name2, exact: true }));
  assert.equal(await readCard.getByRole('button', { name: 'Editar ' + name2 }).count(), 0);
  assert.equal(await readonly.page.getByLabel('Selecionar foto do produto').count(), 0);
  console.log('PASS_CATALOG_PHOTO_UI_ACL');
  await readonly.context.close();
} finally {
  await browser.close();
  server.stop();
}
