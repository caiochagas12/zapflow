import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t = await startTestServer();
const browser = await chromium.launch();
const pageErrors = [];
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
async function api(path, options, client = t.api) {
  const result = await client(path, options);
  assert.ok(result.status < 300, result.text);
  return result.json;
}

async function session(client) {
  const context = await browser.newContext({ baseURL: t.base });
  await context.addCookies(client.cookies().split('; ').filter(Boolean).map((pair) => {
    const index = pair.indexOf('=');
    return { name: pair.slice(0, index), value: pair.slice(index + 1), url: t.base };
  }));
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
  await dismissOnboarding(page);
  if (!page.url().includes('tab=kanban')) await page.goto('/?tab=kanban', { waitUntil: 'domcontentloaded' });
  return page;
}

async function openList(page, query) {
  const list = page.getByRole('region', { name: 'Lista de pedidos' });
  if (!await list.getByRole('textbox', { name: 'Buscar pedidos' }).count()) {
    await page.getByRole('button', { name: /^Lista \(/ }).click();
  }
  await list.getByRole('textbox', { name: 'Buscar pedidos' }).fill(query);
  await list.getByRole('button', { name: 'Aplicar filtros' }).click();
  return list.getByRole('row', { name: new RegExp(query) });
}

try {
  const customerName = 'Cliente DARTES R17';
  const caneca = 'Caneca R17';
  const camiseta = 'Camiseta R17';
  for (const [name, price] of [[caneca, 30], [camiseta, 50]]) {
    await api('/api/products', { method: 'POST', body: { name, price, category: 'DARTES', item_type: 'service', track_stock: false } });
  }
  const page = await session(t.api);
  await page.getByRole('main').getByRole('button', { name: 'Editar', exact: true }).click();
  await page.getByText('Modelo de checklist por produto', { exact: true }).click();
  await page.getByLabel('Produto do checklist', { exact: true }).selectOption({ label: caneca });
  await page.getByLabel('Nome do checklist').fill('Acabamento DARTES');
  await page.getByLabel('Tarefas, uma por linha').fill('Conferir acabamento');
  await page.getByRole('button', { name: 'Criar modelo' }).click();
  await expect(page.getByText('Modelo disponível para novos pedidos.')).toBeVisible();
  await page.getByRole('button', { name: 'Fechar', exact: true }).click();
  await page.getByRole('button', { name: 'Registrar pedido' }).click();
  await page.getByLabel('Nome do cliente').fill(customerName);
  await page.getByLabel('Produto do item 1').selectOption({ label: caneca });
  await page.getByLabel('Quantidade do item 1').fill('2');
  await page.getByRole('button', { name: 'Adicionar item' }).click();
  await page.getByLabel('Produto do item 2').selectOption({ label: camiseta });
  await page.getByLabel('Quantidade do item 2').fill('2');
  await page.locator('.r08-line').nth(1).getByLabel('Personalização').check();
  await page.locator('.r08-line').nth(1).getByLabel('Aprovação de arte').check();
  await page.getByLabel('Recebido agora').fill('25');
  await page.getByLabel('Notas internas').fill('NOTA_PRIVADA_DARTES_R17');
  const created = page.waitForResponse((response) => response.url().endsWith('/api/orders') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Lançar pedido' }).click();
  const { order } = await (await created).json();
  assert.ok(order?.id);

  let row = await openList(page, customerName);
  await row.getByRole('combobox').selectOption('entregue');
  await expect(page.getByText(/Aprovação de arte pendente/)).toBeVisible();
  await row.getByRole('button', { name: 'Abrir', exact: true }).click();
  await page.getByRole('tab', { name: 'Produção', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Arquivos e arte do pedido' });
  const first = drawer.locator('.kb-item-production > div').filter({ has: page.getByText(caneca, { exact: true }) });
  const second = drawer.locator('.kb-item-production > div').filter({ has: page.getByText(camiseta, { exact: true }) });
  await drawer.getByRole('button', { name: 'Controlar etapas por item' }).click();
  const stage = (name) => drawer.getByLabel(`Etapa de produção de ${name}`);
  const move = async (name, value) => {
    await page.getByRole('tab', { name: 'Produção', exact: true }).click();
    await stage(name).selectOption(value);
    await expect(stage(name)).toBeEnabled();
    await expect(stage(name)).toHaveValue(value);
  };
  await stage(caneca).selectOption('preparo');
  await expect(page.getByText(/sinal acordado ainda não foi recebido/)).toBeVisible();
  await page.getByRole('tab', { name: 'Financeiro', exact: true }).click();
  await drawer.getByLabel('Motivo da exceção de sinal').fill('Pedido autorizado pela gestão');
  await drawer.getByRole('button', { name: 'Autorizar produção sem sinal' }).click();
  await expect(drawer.getByText(/Pedido autorizado pela gestão/)).toBeVisible();
  await drawer.getByLabel('Descrição do custo').fill('Embalagem especial');
  await drawer.getByLabel('Valor do custo (R$)').fill('15');
  await drawer.getByRole('button', { name: 'Lançar custo direto' }).click();
  await expect(drawer.getByText(/Embalagem especial/)).toBeVisible();
  await page.getByRole('tab', { name: 'Produção', exact: true }).click();
  await move(caneca, 'preparo');
  await move(camiseta, 'preparo');
  await move(caneca, 'aprovacao');
  await move(camiseta, 'aprovacao');
  await move(caneca, 'fila_producao');
  const card = (stageId) => page.locator(`.funil-op-grade [data-stage-id="${stageId}"] article[data-entity-id="${order.id}"]`);
  await expect(card('fila_producao')).toContainText(caneca);
  await expect(card('fila_producao')).not.toContainText(camiseta);
  await expect(card('aprovacao')).toContainText(camiseta);
  await expect(card('aprovacao')).toHaveAttribute('draggable', 'false');
  await expect(page.locator(`.funil-op-grade article[data-entity-id="${order.id}"] .lead-valor`)).toHaveCount(1);
  await stage(camiseta).selectOption('fila_producao');
  await expect(stage(camiseta)).toBeEnabled();
  await expect(stage(camiseta)).toHaveValue('aprovacao');
  await page.getByRole('tab', { name: 'Arquivos e arte', exact: true }).click();
  await drawer.getByLabel('Item dos arquivos', { exact: true }).selectOption({ label: camiseta });
  for (const [unit, name] of [[1, 'Ana'], [2, 'Bia']]) {
    await drawer.getByLabel('Unidade', { exact: true }).fill(String(unit));
    await drawer.getByLabel('Texto', { exact: true }).fill(name);
    await drawer.getByRole('button', { name: 'Adicionar personalização' }).click();
    await expect(drawer.getByText(`Unidade ${unit}: {"texto":"${name}"}`, { exact: true })).toBeVisible();
  }
  const upload = async (unit, name) => {
    await page.getByRole('tab', { name: 'Arquivos e arte', exact: true }).click();
    await drawer.getByLabel('Destino da arte').selectOption({ label: `Unidade ${unit} · ${name}` });
    await drawer.getByLabel('Enviar nova arte').setInputFiles({ name: `arte-${name}.png`, mimeType: 'image/png', buffer: png });
    const pending = drawer.locator('.card-row').filter({ hasText: new RegExp(`Unidade ${unit} / v\\d+ · Aguardando aprovação`) }).last();
    await expect(pending).toBeVisible();
    return pending;
  };
  await (await upload(1, 'Ana')).getByRole('button', { name: 'Aprovar' }).click();
  await expect(drawer.getByText(/Unidade 1.*Aprovada/)).toBeVisible();
  await (await upload(2, 'Bia')).getByRole('button', { name: 'Pedir revisão' }).click();
  await expect(drawer.getByText(/Unidade 2.*Revisão solicitada/)).toBeVisible();
  await (await upload(2, 'Bia')).getByRole('button', { name: 'Aprovar' }).click();
  await expect(drawer.getByText(/Unidade 2.*Aprovada/)).toBeVisible();
  await page.getByRole('tab', { name: 'Produção', exact: true }).click();
  await move(camiseta, 'fila_producao');
  await expect(card('aprovacao')).toHaveCount(0);
  await expect(card('fila_producao')).toContainText(camiseta);
  page.once('dialog', (dialog) => dialog.accept('Falta de material'));
  await drawer.getByRole('button', { name: 'Registrar bloqueio' }).click();
  await expect(drawer.getByText('Falta de material', { exact: true })).toBeVisible();
  await stage(caneca).selectOption('em_producao');
  await expect(page.getByText(/Resolva os bloqueios/)).toBeVisible();
  await drawer.getByRole('button', { name: 'Resolver bloqueio' }).click();
  await expect(drawer.getByText('Falta de material', { exact: true })).toHaveCount(0);
  page.once('dialog', (dialog) => dialog.accept('Conferência antecipada autorizada'));
  await move(caneca, 'conferencia');
  await move(caneca, 'em_producao');
  await move(caneca, 'conferencia');
  await move(camiseta, 'em_producao');
  await move(camiseta, 'conferencia');
  const checklist = first.getByRole('checkbox', { name: 'Conferir acabamento' });
  await checklist.click();
  await expect(checklist).toBeChecked();
  await checklist.click();
  await expect(checklist).not.toBeChecked();
  await checklist.click();
  await expect(checklist).toBeChecked();
  const progress = async (line, value, remaining) => {
    await line.getByLabel('Produzidos').fill(String(value));
    await line.getByRole('button', { name: 'Salvar quantidades' }).click();
    await expect(line.getByText(`${remaining} pendentes de 2`)).toBeVisible();
  };
  await progress(first, 2, 0);
  await progress(second, 1, 1);
  await (await upload(2, 'Bia')).getByRole('button', { name: 'Aprovar' }).waitFor();
  await page.getByRole('tab', { name: 'Produção', exact: true }).click();
  await second.getByLabel('Produzidos').fill('2');
  await second.getByRole('button', { name: 'Salvar quantidades' }).click();
  await expect(page.getByText(/Aprovação de arte pendente/)).toBeVisible();
  await page.getByRole('tab', { name: 'Arquivos e arte', exact: true }).click();
  await drawer.locator('.card-row').filter({ hasText: /Unidade 2.*Aguardando aprovação/ }).getByRole('button', { name: 'Aprovar' }).click();
  await expect(drawer.locator('.card-row').filter({ hasText: /Unidade 2.*Aguardando aprovação/ })).toHaveCount(0);
  await drawer.getByRole('button', { name: 'Fechar' }).click();
  await page.reload({ waitUntil: 'domcontentloaded' });
  row = await openList(page, customerName);
  await row.getByRole('combobox').selectOption('entregue');
  await expect(page.getByText(/ainda possui quantidade pendente/)).toBeVisible();
  await row.getByRole('button', { name: 'Abrir', exact: true }).click();
  await page.getByRole('tab', { name: 'Produção', exact: true }).click();
  await expect(first.getByText('0 pendentes de 2')).toBeVisible();
  await expect(second.getByText('1 pendentes de 2')).toBeVisible();
  await expect(checklist).toBeChecked();
  await progress(second, 2, 0);
  for (const name of [caneca, camiseta]) await move(name, 'entrega');
  await drawer.getByRole('button', { name: 'Fechar' }).click();
  await row.getByRole('combobox').selectOption('entregue');
  await expect(row.getByRole('combobox')).toHaveValue('entregue');
  assert.equal((await api(`/api/orders/${order.id}/logistics`)).logistics.state, 'entregue');
  const finance = await api(`/api/orders/${order.id}/financial`);
  assert.equal(finance.receivedCents, 2500);
  assert.equal(finance.outstandingCents, 13500);
  assert.equal(finance.directCosts[0].amount_cents, 1500);
  assert.equal(finance.exceptionHistory[0].reason, 'Pedido autorizado pela gestão');
  const looseSale = await api('/api/orders', { method: 'POST', body: { customer_name: 'Avulso R21', items: [{ item_name: 'Avulso R21', quantity: 1, unit_price_cents: 10000 }] } });
  const looseRow = await openList(page, 'Avulso R21');
  await looseRow.getByRole('button', { name: 'Abrir', exact: true }).click();
  await page.getByRole('tab', { name: 'Financeiro', exact: true }).click();
  const orderFinance = page.getByRole('heading', { name: 'Financeiro do pedido' }).locator('..');
  await orderFinance.getByLabel('Custo unitário (R$)').fill('0');
  await orderFinance.getByRole('button', { name: 'Registrar custo' }).click();
  await orderFinance.getByLabel('Descrição do custo').fill('Custo direto R21');
  await orderFinance.getByLabel('Valor do custo (R$)').fill('40');
  await orderFinance.getByRole('button', { name: 'Lançar custo direto' }).click();
  await expect(orderFinance.getByText('60%', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Ficha técnica', exact: true }).click();
  const looseTechnical = page.getByRole('region', { name: 'Ficha técnica do pedido' });
  await expect(looseTechnical).toBeVisible();
  await looseTechnical.getByRole('textbox', { name: 'Avulso R21' }).fill('Impressão frente e verso');
  await looseTechnical.getByRole('button', { name: 'Salvar especificação' }).click();
  const looseTechnicalData = await api(`/api/orders/${looseSale.order.id}/technical`);
  const looseLineId = Object.keys(looseTechnicalData.specs)[0];
  assert.equal(looseTechnicalData.specs[looseLineId], 'Impressão frente e verso');
  await page.getByRole('button', { name: 'Fechar' }).last().click();
  const readPDF = async (kind) => {
    const response = await page.request.get(`/api/orders/${order.id}/documents/${kind}`);
    assert.equal(response.status(), 200);
    return (await response.body()).toString('latin1');
  };
  const internalPDF = await readPDF('internal-service-order');
  assert.match(internalPDF, /Ana/);
  assert.match(internalPDF, /Bia/);
  assert.match(internalPDF, /NOTA_PRIVADA_DARTES_R17/);
  for (const type of ['quotation', 'service-order']) {
    assert.doesNotMatch(await readPDF(type), /NOTA_PRIVADA_DARTES_R17|Embalagem especial|Custo unit.rio|Custo total/);
  }

  const roles = await api('/api/rede/cargos');
  const seller = roles.cargos.find((role) => role.nome === 'Vendedor').permissoes;
  const { financeiro: _financeiro, ...modules } = seller.modulos;
  const restricted = (await api('/api/rede/cargos', { method: 'POST', body: { nome: 'Produção R17', icone: 'package', cor: '#2563eb', permissoes: { ...seller, modulos: { ...modules, funil: ['ver'] }, verValores: false } } })).cargo;
  const attendantRole = (await api('/api/rede/cargos', { method: 'POST', body: { nome: 'Atendimento R21', icone: 'handshake', cor: '#2563eb', permissoes: { ...seller, modulos: { ...modules, funil: ['ver'], propostas: ['ver'] }, verValores: false } } })).cargo;
  const unitId = (await api('/api/rede')).unidadeAtual.id;
  await api('/api/rede/pessoas', { method: 'POST', body: { nome: 'Produção R17', email: 'producao-r17@example.test', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unitId, cargoId: restricted.id }] } });
  await api('/api/rede/pessoas', { method: 'POST', body: { nome: 'Atendimento R21', email: 'atendimento-r21@example.test', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unitId, cargoId: attendantRole.id }] } });
  const restrictedClient = t.novoCliente();
  const login = await restrictedClient.entrar('producao-r17@example.test', 'SenhaForte123');
  assert.equal(login.status, 200, login.text);
  const restrictedPage = await session(restrictedClient);
  const main = restrictedPage.getByRole('main');
  await expect(main).toBeVisible();
  if (!await restrictedPage.getByRole('button', { name: /^Lista \(/ }).count()) {
    await restrictedPage.getByRole('button', { name: /Funil & Pedidos/ }).click();
  }
  const restrictedRow = await openList(restrictedPage, customerName);
  await restrictedRow.getByRole('button', { name: 'Abrir', exact: true }).click();
  await restrictedPage.getByRole('tab', { name: 'Produção', exact: true }).click();
  await expect(restrictedPage.getByText('Conferir acabamento', { exact: true })).toBeVisible();
  await expect(restrictedPage.getByText('Financeiro do pedido', { exact: true })).toHaveCount(0);
  await expect(restrictedPage.getByLabel('Descrição do custo')).toHaveCount(0);
  const productionTechnical = restrictedPage.getByRole('region', { name: 'Ficha técnica do pedido' });
  await expect(productionTechnical.getByRole('button', { name: 'Salvar especificação' })).toHaveCount(0);
  assert.equal((await restrictedClient(`/api/orders/${looseSale.order.id}/lines/${looseLineId}/technical`, { method: 'PATCH', body: { specification: 'Tentativa de produção' } })).status, 403);
  assert.equal((await restrictedClient(`/api/orders/${order.id}/financial`)).status, 403);
  const attendantClient = t.novoCliente();
  const attendantLogin = await attendantClient.entrar('atendimento-r21@example.test', 'SenhaForte123');
  assert.equal(attendantLogin.status, 200, attendantLogin.text);
  const attendantPage = await session(attendantClient);
  await expect(attendantPage.getByRole('button', { name: 'Orçamentos' })).toBeVisible();
  await attendantPage.getByRole('button', { name: 'Orçamentos' }).click();
  await expect(attendantPage).toHaveURL(/tab=proposals/);
  await expect(attendantPage.getByRole('button', { name: 'Financeiro', exact: true })).toHaveCount(0);
  assert.equal((await attendantClient(`/api/orders/${looseSale.order.id}/lines/${looseLineId}/technical`, { method: 'PATCH', body: { specification: 'Tentativa de atendimento' } })).status, 403);
  assert.equal((await attendantClient(`/api/orders/${looseSale.order.id}/financial`)).status, 403);
  assert.equal((await attendantClient(`/api/orders/${looseSale.order.id}/lines/${(await api(`/api/orders/${looseSale.order.id}/financial`)).lines[0].id}/unit-cost`, { method: 'PATCH', body: { unitCostCents: 0 } })).status, 403);
  assert.deepEqual(pageErrors, []);
  console.log('R21 DARTES multi-item workflow, production profile, proposals access and financial restrictions: PASS');
} finally {
  await browser.close();
  t.stop();
}
