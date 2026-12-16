import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const server = await startTestServer();
let browser;
try {
  const api = async (path, method = 'GET', body) => {
    const response = await server.api(path, { method, body });
    assert.ok(response.status < 300, response.text);
    return response.json;
  };
  const title = 'Canecas personalizadas';
  const contact = await api('/api/contacts', 'POST', { name: 'Cliente DARTES', phone: '5511999000001' });
  const { proposal } = await api('/api/proposals', 'POST', { contact_id: contact.id, title, amount: 0, content_md: 'Orçamento comercial.' });
  const path = `/api/proposals/${proposal.id}`;
  const stagePath = `/api/commercial/proposals/${proposal.id}`;
  await api(`${path}/itens`, 'PUT', { itens: [{ nome: 'Caneca', quantidade: 2, preco_unit_cents: 3000 }] });
  assert.equal(proposal.commercial_stage, 'novo_orcamento');

  browser = await chromium.launch();
  const context = await browser.newContext({ baseURL: server.base });
  await context.addCookies(server.api.cookies().split('; ').filter(Boolean).map((cookie) => {
    const separator = cookie.indexOf('=');
    return { name: cookie.slice(0, separator), value: cookie.slice(separator + 1), url: server.base };
  }));
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/?tab=mesa');
  await dismissOnboarding(page);
  const menu = page.getByRole('navigation', { name: 'Menu principal' });
  const open = async (name, tab) => {
    await menu.getByTitle(name, { exact: true }).click();
    await expect(page).toHaveURL(new RegExp('tab=' + tab + '(&|$)'));
  };
  await open('Minha Bancada', 'mesa');
  await expect(page.locator('.mz-operacao-resumo')).toBeVisible();
  await open('Produção', 'kanban');
  await expect(page.locator('.funil-op-grade')).toBeVisible();
  await open('Pedidos', 'pedidos');
  await expect(page.getByRole('region', { name: 'Lista de pedidos' })).toBeVisible();
  await open('Calendário', 'calendario');
  await expect(page.getByRole('region', { name: 'Calendário de entregas' })).toBeVisible();
  await expect(page.locator('.funil-op-grade')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('grid')).toBeVisible();
  await open('Financeiro', 'cash');
  await open('Orçamentos', 'proposals');
  const board = page.getByRole('region', { name: 'Kanban comercial de orçamentos' });
  await expect(board.locator('.proposal-kanban-column strong').filter({ hasText: /^(Novo orçamento|Em elaboração|Orçamento enviado|Aguardando pagamento|Venda confirmada)$/ })).toHaveCount(5);
  const move = board.getByLabel(`Mover ${title}`);
  for (const stage of ['em_elaboracao', 'orcamento_enviado', 'aguardando_pagamento']) {
    await move.selectOption(stage);
    await expect(move).toHaveValue(stage);
    await expect(move).toBeEnabled();
  }

  page.once('dialog', (dialog) => dialog.dismiss());
  await move.selectOption('perdido');
  await expect(move).toHaveValue('aguardando_pagamento');
  assert.equal((await api(`${stagePath}/history`)).history.some((entry) => entry.to_stage === 'perdido'), false);
  page.once('dialog', (dialog) => dialog.accept('Sem retorno'));
  await move.selectOption('perdido');
  await expect(board.getByText(title)).toHaveCount(0);
  for (const [suffix, method, body] of [
    ['/aceitar', 'POST', { canal: 'manual' }],
    ['/convert-order', 'POST'],
    ['/send', 'POST'],
    ['', 'PATCH', { status: 'accepted' }],
    ['', 'PATCH', { title: 'Alteração indevida' }],
  ]) {
    assert.equal((await server.api(path + suffix, { method, body })).status, 409, suffix || JSON.stringify(body));
  }

  await page.getByRole('tab', { name: 'Arquivo de perdidos' }).click();
  const search = page.getByPlaceholder('Buscar título, cliente ou motivo');
  await search.fill('inexistente');
  await expect(page.getByText('Nenhum orçamento perdido encontrado.')).toBeVisible();
  await search.fill('sem retorno');
  const archive = page.getByRole('region', { name: 'Orçamentos perdidos' });
  await expect(archive.getByText(/Cliente DARTES · /)).toBeVisible();
  const saved = (await api('/api/bootstrap')).proposals.find((item) => item.id === proposal.id);
  assert.ok(saved.lost_at);
  await archive.getByRole('button', { name: title, exact: true }).click();
  await expect(page.getByText(/Arquivado em .*Sem retorno/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cliente aceitou' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Reabrir', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Cliente aceitou' })).toBeVisible();
  assert.equal((await api(`${path}/detalhe`)).itens.length, 1);
  await page.getByRole('button', { name: 'Cliente aceitou' }).click();
  await page.getByRole('button', { name: 'Aceitar e gerar contrato' }).click();
  const createOrder = page.getByRole('button', { name: 'Criar pedido' });
  await expect(createOrder).toBeVisible();
  assert.equal((await server.api(`${stagePath}/stage`, { method: 'PATCH', body: { stage: 'perdido' } })).status, 409);
  await createOrder.click();
  await expect(page.getByRole('button', { name: 'Pedido criado' })).toBeDisabled();
  const repeated = await api(`${path}/convert-order`, 'POST');
  assert.equal(repeated.deduplicated, true);
  assert.equal(repeated.order.items.length, 1);
  assert.equal((await server.api(`${stagePath}/stage`, { method: 'PATCH', body: { stage: 'perdido' } })).status, 409);
  const history = (await api(`${stagePath}/history`)).history;
  assert.ok(history.some((entry) => entry.to_stage === 'perdido' && entry.reason === 'Sem retorno'));
  assert.ok(history.some((entry) => entry.from_stage === 'perdido' && entry.to_stage === 'em_elaboracao'));
  await page.getByRole('button', { name: 'Voltar', exact: true }).click();
  await search.clear();
  await page.getByRole('tab', { name: 'Kanban comercial' }).click();
  await expect(board.locator('.proposal-kanban-column').filter({ hasText: 'Venda confirmada' }).getByRole('button', { name: title })).toBeVisible();
  assert.deepEqual(pageErrors, []);
  console.log('Esteira comercial DARTES validada em Chromium e via API.');
} finally {
  await browser?.close();
  server.stop();
}
