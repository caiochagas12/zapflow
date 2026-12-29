import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t = await startTestServer();
let browser;
try {
  const api = async (path, method = 'GET', body) => {
    const r = await t.api(path, { method, body });
    assert.ok(r.status < 300, r.text);
    return r.json;
  };
  const name = 'Cliente fixture frontend';
  const changed = 'Cliente fixture atualizado';
  const title = 'Fixture orcamento frontend';
  const contact = await api('/api/contacts', 'POST', { name: 'Cliente pedido fixture', phone: '5511999003810' });
  await api('/api/proposals', 'POST', { contact_id: contact.id, title, amount: 0, content_md: 'Fixture' });
  const order = (await api('/api/orders', 'POST', {
    contact_id: contact.id, customer_name: contact.name, items: [{ item_name: 'Item fixture', quantity: 1, unit_price: 10 }],
  })).order;
  await api('/api/kanban/move', 'POST', { board: 'operational', entityId: order.id, toStage: 'preparo' });
  browser = await chromium.launch(process.platform === 'win32' ? { channel: 'chrome', headless: true } : { headless: true });
  const context = await browser.newContext({ baseURL: t.base, viewport: { width: 1440, height: 900 } });
  await context.route('**/*', r => new URL(r.request().url()).origin === t.base ? r.continue() : r.abort());
  await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(pair => {
    const i = pair.indexOf('=');
    return { name: pair.slice(0, i), value: pair.slice(i + 1), url: t.base };
  }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/?tab=mesa');
  await dismissOnboarding(page);
  const workbench = page.getByRole('region', { name: 'Painel operacional' });
  await expect(workbench).toBeVisible();
  for (const label of ['Fila de produção', 'Pendências de arte', 'Produção por categoria', 'Próximas entregas']) {
    await expect(workbench.getByRole('heading', { name: label, exact: true })).toBeVisible();
  }
  await expect(workbench.getByRole('columnheader', { name: 'Ação' })).toHaveCount(1);
  await expect(workbench.getByRole('row').filter({ hasText: 'Item fixture' }).getByRole('cell', { name: 'Preparação', exact: true })).toBeVisible();
  await expect(workbench.locator('.dbk-pending-list').getByRole('button', { name: /Aprovação pendente/ })).toBeVisible();
  await expect(workbench.getByRole('button', { name: /Conferência e embalagem/ })).toBeVisible();
  await workbench.getByLabel('Buscar pedido, cliente ou produto').fill(title);
  await workbench.getByRole('button', { name: 'Buscar', exact: true }).click();
  await expect(workbench.getByRole('button', { name: 'Orçamento - ' + title })).toBeVisible();
  console.log('PASS: rótulos, pesquisa e etapa da bancada.');

  await page.goto('/?tab=customers');
  await page.getByRole('button', { name: 'Novo cliente' }).click();
  const form = page.getByRole('dialog', { name: 'Novo cliente' });
  await form.getByLabel('Nome', { exact: true }).fill(name);
  await form.getByLabel('WhatsApp').fill('5511999003811');
  await form.getByRole('button', { name: 'Cadastrar' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  const registered = (await api('/api/contacts')).find(c => c.name === name && c.phone === '5511999003811');
  assert.ok(registered?.id, 'cadastro persistiu com ID e telefone');
  await page.getByRole('button', { name: 'Editar cliente' }).click();
  await page.getByLabel('Nome / Razão Social', { exact: true }).fill(changed);
  await page.getByRole('button', { name: 'Salvar alterações' }).click();
  await expect(page.getByRole('heading', { name: changed, exact: true })).toBeVisible();
  assert.equal((await api('/api/contacts')).find(c => c.id === registered.id)?.name, changed, 'edicao persistiu no mesmo contato');
  await page.getByRole('button', { name: 'Voltar para Clientes' }).click();
  await expect(page.getByRole('row', { name: new RegExp(contact.name) })).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(changed) })).toHaveCount(0);
  const buyerOrder = (await api('/api/orders', 'POST', {
    contact_id: registered.id, customer_name: changed, items: [{ item_name: 'Compra fixture', quantity: 1, unit_price: 10 }],
  })).order;
  assert.equal(buyerOrder.contact_id, registered.id, 'compra vinculada ao contato editado');
  await page.reload({waitUntil:'domcontentloaded'});
  await page.getByRole('row', { name: new RegExp(changed) }).click();
  await expect(page.getByRole('heading', { name: changed, exact: true })).toBeVisible();
  console.log('PASS: cadastro, edição e ficha ativa 360.');

  const rede = await api('/api/rede');
  await api('/api/rede/unidades', 'POST', { empresaId: rede.empresaAtual.id, nome: 'Filial fixture frontend' });
  await page.evaluate(() => {
    sessionStorage.setItem('zf-entrada', 'central');
    sessionStorage.setItem('zf-central-aba', 'financeiro');
  });
  await page.reload();
  const table = page.getByRole('region', { name: 'Financeiro por unidade' });
  await expect(table).toBeVisible();
  await expect(table.getByText('Filial fixture frontend', { exact: true })).toBeVisible();
  await expect(page.getByText('Fluxo de caixa', { exact: true })).toBeVisible();
  await expect(page.locator('.fr svg').first()).toBeVisible();
  assert.deepEqual(errors, []);
  console.log('PASS: financeiro multiempresa e gráficos ativos.');
} finally {
  await browser?.close();
  t.stop();
}
