import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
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
  await ok(`/api/orders/${order.order.id}/production-exception`, { method: 'POST', body: { reason: 'EVAL fixture' } });
  await ok(`/api/orders/${order.order.id}`, { method: 'PATCH', body: { op_stage: 'em_producao' } });
  const pendingProduction = await ok(`/api/production/orders/${order.order.id}/progress`, { method: 'POST', body: { lineId: order.order.items[0].id, completedQty: 0 } });
  const prematureDelivery = await t.api(`/api/orders/${order.order.id}/logistics`, { method: 'PATCH', body: { state: 'entregue' } });
  assert.equal(prematureDelivery.status, 409, 'entrega não pode ser registrada enquanto há produção pendente');
  const activeList = await ok('/api/operations/orders?sort=created_desc');
  assert.equal(activeList.orders.find((item) => item.id === order.order.id)?.logistics_display_state, 'em_andamento', 'logística deriva Em andamento enquanto há produção ativa');

  await new Promise((resolve) => setTimeout(resolve, 25));
  const completedOrder = await ok('/api/orders', { method: 'POST', body: {
    contact_id: contact.id,
    customer_name: 'E2E UI Concluído',
    items: [{ item_name: 'E2E item concluído', quantity: 2, unit_price: 12 }],
  } });
  await ok(`/api/orders/${completedOrder.order.id}/production-exception`, { method: 'POST', body: { reason: 'EVAL fixture' } });
  await ok(`/api/orders/${completedOrder.order.id}`, { method: 'PATCH', body: { op_stage: 'em_producao' } });
  const completedProduction = await ok(`/api/production/orders/${completedOrder.order.id}`);
  const completedLine = completedProduction.lines[0];
  const finished = await ok(`/api/production/orders/${completedOrder.order.id}/progress`, { method: 'POST', body: { lineId: completedLine.id, completedQty: 2, expectedVersion: completedProduction.aggregate_version } });
  assert.equal(finished.complete, true, 'resumo produtivo confirma que todas as unidades foram concluídas');
  assert.equal(finished.order_stage, 'concluido', 'resumo compartilha a etapa efetiva com Pedidos');
  assert.equal(finished.lines[0].production_stage, 'concluido', 'linha concluída aparece na etapa Concluído da Produção');
  const delivered = await t.api(`/api/orders/${completedOrder.order.id}/logistics`, { method: 'PATCH', body: { state: 'entregue' } });
  assert.ok(delivered.status < 300, `produção concluída permite entrega: ${delivered.text}`);
  const productData = await ok('/api/bootstrap');
  assert.ok(productData.products.length, 'o catálogo de teste fornece opções de busca');
  const searchableProduct = productData.products[0];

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
  const completedRow = list.locator('tbody tr').filter({ hasText: completedOrder.order.id });
  await row.waitFor({ state: 'visible', timeout: 15000 });
  await completedRow.waitFor({ state: 'visible', timeout: 15000 });
  await expect(list.getByRole('searchbox',{name:'Buscar pedidos'})).toBeVisible();
  assert.equal(await row.locator('.kb-order-stage').innerText(), 'Em produção', 'etapa em produção aparece com rótulo humano');
  assert.equal(await row.locator('.kb-order-stage.is-producing').count(), 1, `produção usa estado visual âmbar; classe atual: ${await row.locator('.kb-order-stage').getAttribute('class')}`);
  assert.equal(await completedRow.locator('.kb-order-stage').innerText(), 'Concluído', 'quantidades concluídas alinham a etapa visual com Produção');
  assert.equal(await completedRow.locator('.kb-order-stage.is-complete').count(), 1, 'conclusão usa estado visual verde');
  await expect(row.locator('.kb-order-logistics')).toHaveCount(0);
  await row.getByRole('button',{name:'Abrir',exact:true}).click();
  const sheet=page.getByRole('dialog',{name:'Arquivos e arte do pedido'});
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('combobox',{name:'Logística do pedido '+order.order.id})).toHaveCount(0);
  await expect(sheet.locator('.kb-order-logistics-status')).toHaveText('Em andamento');
  await expect(sheet.getByText('Atualizando.',{exact:true})).toHaveCount(0);
  await sheet.getByRole('button',{name:'Fechar',exact:true}).click();
  await expect(sheet).toHaveCount(0);
  await expect(completedRow.locator('.atlas-order-stage-stack')).toHaveText('Concluído');
  await expect(completedRow.locator('.kb-order-logistics-status')).toHaveCount(0);
  assert.equal((await ok(`/api/orders/${completedOrder.order.id}/logistics`)).logistics.state,'entregue','pedido concluído mantém estado logístico persistido');
  await completedRow.getByRole('button',{name:'Abrir',exact:true}).click();
  await expect(sheet.getByText('Atualizando.',{exact:true})).toHaveCount(0);
  await expect(sheet.locator('.kb-order-eyebrow')).toContainText(completedOrder.order.id);
  await expect(sheet.locator('.kb-order-logistics-status')).toHaveText('Entregue');
  await sheet.getByRole('button',{name:'Fechar',exact:true}).click();
  assert.equal(await row.locator('.kb-order-deadline').innerText(), '—', 'prazo ausente aparece como travessão');
  assert.equal(await row.locator('.kb-order-deadline.is-empty').count(), 1, 'travessão recebe tratamento visual discreto');
  const statusColors = await list.evaluate((root) => Object.fromEntries(['.is-producing', '.is-complete'].map((selector) => [selector, getComputedStyle(root.querySelector(selector)).color])));
  assert.notEqual(statusColors['.is-producing'], statusColors['.is-complete'], `etapas têm cores distintas: ${JSON.stringify(statusColors)}`);
  const dark=await page.locator('html').getAttribute('data-theme')==='dark';
  assert.equal(statusColors['.is-complete'],dark?'rgb(85, 216, 138)':'rgb(34, 115, 92)','concluído renderiza verde adequado ao tema');
  assert.equal(statusColors['.is-producing'],dark?'rgb(246, 189, 85)':'rgb(154, 100, 6)','produção renderiza âmbar adequado ao tema');
  const firstOrderId = await list.locator('tbody tr').first().locator('.kb-order-id').innerText();
  assert.equal(firstOrderId, completedOrder.order.id, 'pedido mais recente aparece no topo');
  assert.equal(await row.locator('.kb-order-id').count(), 1, 'identificador usa apresentação compacta');

  const desktopGeometry = await list.locator('.table-wrap').evaluate((wrap) => {
    const table = wrap.querySelector('table');
    const status = wrap.querySelector('tbody .atlas-order-stage-stack');
    return {
      wrapWidth: wrap.clientWidth,
      tableWidth: table.getBoundingClientRect().width,
      display: getComputedStyle(status).display,
      surface: getComputedStyle(wrap).backgroundColor,
      align: getComputedStyle(status).alignItems,
      selectors: wrap.querySelectorAll('tbody select').length,
    };
  });
  assert.ok(desktopGeometry.tableWidth >= desktopGeometry.wrapWidth - 1, `tabela preenche a lista: ${JSON.stringify(desktopGeometry)}`);
  assert.equal(desktopGeometry.display, 'flex', `status ocupa linha única: ${JSON.stringify(desktopGeometry)}`);
  assert.equal(desktopGeometry.align, 'center', `status alinhado: ${JSON.stringify(desktopGeometry)}`);
  assert.equal(desktopGeometry.selectors,0, `lista sem seleção de status: ${JSON.stringify(desktopGeometry)}`);

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileGeometry = await list.locator('.table-wrap').evaluate((wrap) => ({
    pageWidth: document.documentElement.clientWidth,
    bodyWidth: document.body.scrollWidth,
    wrapWidth: wrap.clientWidth,
    contentWidth: wrap.scrollWidth,
  }));
  assert.ok(mobileGeometry.bodyWidth <= mobileGeometry.pageWidth + 1, `página não ganha rolagem horizontal: ${JSON.stringify(mobileGeometry)}`);
  assert.ok(mobileGeometry.contentWidth > mobileGeometry.wrapWidth, `rolagem horizontal fica contida na tabela: ${JSON.stringify(mobileGeometry)}`);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByRole('button', { name: /Novo pedido|Registrar pedido/ }).first().click();
  const orderForm = page.locator('form.kb-new-order');
  await orderForm.waitFor({ state: 'visible' });
  assert.equal(await orderForm.getAttribute('role'), 'dialog', 'formulário expõe semântica de janela de diálogo');
  assert.equal(await orderForm.getAttribute('aria-modal'), 'true', 'janela modal identifica o fundo como inativo');
  const modalGeometry = await orderForm.evaluate((form) => {
    const rect = form.getBoundingClientRect();
    return { position: getComputedStyle(form.parentElement).position, centerX: Math.abs(rect.left + rect.width / 2 - innerWidth / 2), centerY: Math.abs(rect.top + rect.height / 2 - innerHeight / 2), viewportWidth: innerWidth, bodyOverflow: getComputedStyle(document.body).overflow };
  });
  assert.equal(modalGeometry.position, 'fixed', `formulário abre como janela sobre a tela: ${JSON.stringify(modalGeometry)}`);
  assert.ok(modalGeometry.centerX < 3, `janela fica centralizada horizontalmente: ${JSON.stringify(modalGeometry)}`);
  assert.equal(modalGeometry.bodyOverflow, 'hidden', 'rolagem do fundo fica bloqueada enquanto a janela está aberta');
  assert.equal(await orderForm.locator('.new-order-summary').count(), 1, 'resumo financeiro fica visível ao lado do formulário');
  assert.equal(await orderForm.locator('.new-order-section h3').allTextContents().then((titles) => titles.join('|')), 'Cliente|Produto|Prazo e produção|Entrega', 'campos ficam agrupados na hierarquia aprovada');
  const customerControls = await orderForm.evaluate((form) => {
    const field = form.querySelector('.new-order-client-fields>label:first-child .busca-cli-campo');
    const register = form.querySelector('.new-order-register');
    const fieldBox = field.getBoundingClientRect();
    const registerBox = register.getBoundingClientRect();
    return { fieldWidth: fieldBox.width, fieldHeight: fieldBox.height, registerWidth: registerBox.width, registerHeight: registerBox.height, placeholderAlign: getComputedStyle(field).textAlign, placeholderWeight: getComputedStyle(field, '::placeholder').fontWeight, registerFontSize: getComputedStyle(register).fontSize };
  });
  assert.ok(Math.abs(customerControls.fieldWidth - customerControls.registerWidth) <= 1 && Math.abs(customerControls.fieldHeight - customerControls.registerHeight) <= 1, `busca e cadastro novo têm dimensões iguais: ${JSON.stringify(customerControls)}`);
  assert.equal(customerControls.placeholderAlign, 'center', `placeholder de cliente é centralizado: ${JSON.stringify(customerControls)}`);
  assert.ok(Number(customerControls.placeholderWeight) <= 300, `placeholder usa peso leve: ${JSON.stringify(customerControls)}`);
  assert.equal(customerControls.registerFontSize, '12px', `ação de cadastro mantém tamanho do placeholder: ${JSON.stringify(customerControls)}`);
  const productSection = orderForm.locator('.new-order-section').filter({ has: page.getByRole('heading', { name: 'Produto', exact: true }) });
  assert.equal(await productSection.locator('p').count(), 0, 'texto auxiliar de produto foi removido');
  assert.doesNotMatch(await productSection.innerText(), /Personalização|Aprovação de arte/, 'opções de personalização e aprovação de arte não aparecem');
  assert.equal(await orderForm.getByText('Prazo vazio não gera alerta de atraso.', { exact: true }).count(), 0, 'aviso de prazo vazio foi removido');
  assert.equal(await orderForm.getByText('Observações internas', { exact: true }).count(), 0, 'campo de detalhes internos foi removido');
  const instructionWidth = await orderForm.locator('.new-order-instructions input').evaluate((input) => input.getBoundingClientRect().width);
  assert.ok(instructionWidth >= 400, `instruções de entrega ocupam uma linha larga: ${instructionWidth}px`);
  const formColumns = await orderForm.locator('.new-order-columns').evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length);
  assert.equal(formColumns, 2, `formulário usa duas colunas no desktop: ${formColumns}`);
  const customerSearch = page.getByRole('combobox', { name: 'Cliente' });
  await customerSearch.click();
  assert.equal(await page.getByRole('listbox').count(), 0, 'focar na busca de cliente não despeja a lista inteira');
  assert.equal(await customerSearch.getAttribute('aria-expanded'), 'false', 'busca de cliente só expande após digitação');
  await customerSearch.fill('E2E UI Pedidos');
  const customerOption = page.getByRole('option', { name: /E2E UI Pedidos/ });
  await customerOption.waitFor({ state: 'visible' });
  const matchingCustomerOptions = customerSearch.locator('..').getByRole('option');
  const matchingCustomers = await matchingCustomerOptions.allTextContents();
  assert.ok(matchingCustomers.some((text) => text.startsWith('E2E UI Pedidos')), `a busca digitada encontra o cliente correspondente: ${JSON.stringify(matchingCustomers)}`);
  assert.ok(matchingCustomers.length < productData.contacts.length, `a busca reduz a lista completa de clientes (${matchingCustomers.length}/${productData.contacts.length})`);
  await customerOption.click();
  assert.equal(await customerSearch.getAttribute('placeholder'), 'E2E UI Pedidos', 'cliente selecionado fica visível no campo');
  assert.equal(await page.getByRole('listbox').count(), 0, 'selecionar cliente fecha a lista de resultados');
  const productSearch = page.getByRole('combobox', { name: 'Produto do item 1' });
  await productSearch.waitFor({ state: 'visible' });
  const searchGeometry = await productSearch.evaluate((input) => ({ width: input.getBoundingClientRect().width, field: input.closest('.kb-order-product-field')?.getBoundingClientRect().width, grid: input.closest('.r08-line') ? getComputedStyle(input.closest('.r08-line')).gridTemplateColumns : null, span: input.closest('.kb-order-product-field') ? getComputedStyle(input.closest('.kb-order-product-field')).gridColumn : null }));
  assert.ok(searchGeometry.width >= 190, `campo de busca tem largura útil para digitar: ${JSON.stringify(searchGeometry)}`);
  await productSearch.click();
  assert.equal(await page.getByRole('listbox').count(), 0, 'focar na busca não despeja o catálogo inteiro');
  await productSearch.fill(searchableProduct.name.slice(0, Math.min(4, searchableProduct.name.length)));
  const productOption = page.getByRole('option', { name: new RegExp(searchableProduct.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first();
  await productOption.waitFor({ state: 'visible' });
  await productOption.click();
  assert.equal(await productSearch.getAttribute('placeholder'), searchableProduct.name, 'produto escolhido fica visível na busca');
  assert.equal(await page.getByRole('spinbutton', { name: 'Preço do item 1' }).inputValue(), String(searchableProduct.price), 'seleção do resultado preenche o preço base');
  const expectedTotal = (searchableProduct.price).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  assert.equal((await orderForm.locator('.new-order-total strong').innerText()).replace(/\s/g, ' '), expectedTotal.replace(/\s/g, ' '), 'resumo recalcula o total após escolher produto');
  await page.setViewportSize({ width: 390, height: 844 });
  const formMobile = await orderForm.evaluate((form) => ({ bodyWidth: document.body.scrollWidth, pageWidth: document.documentElement.clientWidth, columns: getComputedStyle(form.querySelector('.new-order-columns')).gridTemplateColumns.split(' ').length }));
  assert.ok(formMobile.bodyWidth <= formMobile.pageWidth + 1, `formulário não estoura a largura no celular: ${JSON.stringify(formMobile)}`);
  assert.equal(formMobile.columns, 1, `resumo empilha abaixo do formulário no celular: ${JSON.stringify(formMobile)}`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await orderForm.getByRole('button', { name: 'Cancelar' }).click();
  const discardDialog = page.getByRole('alertdialog', { name: 'Descartar pedido? As informações serão perdidas' });
  await discardDialog.waitFor({ state: 'visible' });
  assert.equal((await discardDialog.locator('p').innerText()).trim(), 'Descartar pedido? As informações serão perdidas', 'confirmação explica que os dados serão perdidos');
  const discardLayout = await discardDialog.evaluate((dialog) => {
    const actions = dialog.querySelector('.new-order-confirm-actions');
    const buttons = [...actions.querySelectorAll('button')];
    return { textAlign: getComputedStyle(dialog).textAlign, justify: getComputedStyle(actions).justifyContent, gap: parseFloat(getComputedStyle(actions).columnGap), heights: buttons.map((button) => button.getBoundingClientRect().height), centers: buttons.map((button) => button.getBoundingClientRect().left + button.getBoundingClientRect().width / 2) };
  });
  assert.equal(discardLayout.textAlign, 'center', `mensagem fica centralizada: ${JSON.stringify(discardLayout)}`);
  assert.equal(discardLayout.justify, 'center', `ações ficam centralizadas: ${JSON.stringify(discardLayout)}`);
  assert.ok(discardLayout.gap >= 12, `há espaço confortável entre os botões: ${JSON.stringify(discardLayout)}`);
  assert.ok(discardLayout.heights.every((height) => height >= 42), `botões têm altura consistente: ${JSON.stringify(discardLayout)}`);
  assert.ok(discardLayout.centers[1] > discardLayout.centers[0], `ordem dos botões fica alinhada: ${JSON.stringify(discardLayout)}`);
  const hoverBeam = discardDialog.locator('[data-slot="border-beam"][data-reveal="hover"]');
  const hoverRing = hoverBeam.locator('[data-slot="border-beam-ring"]');
  assert.equal(await hoverRing.evaluate((ring) => getComputedStyle(ring).opacity), '0', 'raio de hover começa oculto');
  assert.equal(await hoverRing.evaluate((ring) => getComputedStyle(ring).animationPlayState), 'paused', 'animação só roda durante interação');
  await hoverBeam.hover();
  await page.waitForFunction(() => {
    const ring = document.querySelector('[role="alertdialog"] [data-slot="border-beam"][data-reveal="hover"] [data-slot="border-beam-ring"]');
    return ring && getComputedStyle(ring).opacity === '1' && getComputedStyle(ring).animationPlayState === 'running';
  });
  const pressBeam = discardDialog.locator('[data-slot="border-beam"][data-reveal="press"]');
  await pressBeam.hover();
  assert.equal(await pressBeam.locator('[data-slot="border-beam-ring"]').evaluate((ring) => getComputedStyle(ring).opacity), '0', 'raio de press não aparece só com hover');
  const pressBox = await pressBeam.boundingBox();
  assert.ok(pressBox, 'ação de continuar tem área visível para pressionar');
  await page.mouse.move(pressBox.x + pressBox.width / 2, pressBox.y + pressBox.height / 2);
  await page.mouse.down();
  assert.equal(await pressBeam.locator('[data-slot="border-beam-ring"]').evaluate((ring) => getComputedStyle(ring).animationPlayState), 'running', 'raio de press aparece enquanto a ação está pressionada');
  await page.mouse.up();
  await discardDialog.waitFor({ state: 'detached' });
  const orderResponsePromise = page.waitForResponse((response) => response.url().endsWith('/api/orders') && response.request().method() === 'POST');
  await orderForm.getByRole('button', { name: 'Cadastrar pedido', exact: true }).click();
  const orderResponse = await orderResponsePromise;
  assert.ok(orderResponse.status() < 300, `cadastro visual grava o pedido: ${orderResponse.status()}`);
  const createdOrder = await orderResponse.json();
  const successMessage = orderForm.getByRole('status');
  await successMessage.waitFor({ state: 'visible' });
  assert.equal((await successMessage.innerText()).trim(), 'Pedido cadastrado com sucesso.', 'confirmação aparece após gravar');
  const successButton = orderForm.getByRole('button', { name: 'Pedido cadastrado', exact: true });
  await expect(successButton).toHaveCSS('background-color', 'rgb(27, 91, 62)', { timeout: 800 });
  const persistedOrders = await ok('/api/operations/orders?sort=created_desc');
  assert.ok(persistedOrders.orders.some((item) => item.id === createdOrder.order.id), 'pedido permanece salvo e disponível na lista operacional');
  await orderForm.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: /Novo pedido|Registrar pedido/ }).first().click();
  const discardForm = page.locator('form.kb-new-order');
  await discardForm.waitFor({ state: 'visible' });
  await discardForm.getByRole('button', { name: 'Cancelar' }).click();
  const discardDialogAfterSuccess = page.getByRole('alertdialog', { name: 'Descartar pedido? As informações serão perdidas' });
  await discardDialogAfterSuccess.waitFor({ state: 'visible' });
  await discardDialogAfterSuccess.getByRole('button', { name: 'Descartar' }).click();
  await discardForm.waitFor({ state: 'detached' });
  assert.notEqual(await page.locator('body').evaluate((body) => getComputedStyle(body).overflow), 'hidden', 'fechar o formulário libera a rolagem da página');

  await context.close();
  console.log('Pedidos list UI/state alignment desktop/mobile: PASS');
} finally {
  await browser.close();
  t.stop();
}
