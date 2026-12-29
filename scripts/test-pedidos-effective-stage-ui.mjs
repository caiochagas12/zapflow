import { join as atlasEvidenceJoin } from 'node:path';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
const atlasEvidence=atlasEvidenceDir();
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
  const createdQueue=await ok('/api/orders',{method:'POST',body:{contact_id:contact.id,customer_name:'EVAL Fila',items:[{item_name:'EVAL fila',quantity:1,unit_price:12}]}});await ok(`/api/orders/${createdQueue.order.id}/production-exception`,{method:'POST',body:{reason:'EVAL fixture'}});await ok(`/api/orders/${createdQueue.order.id}`,{method:'PATCH',body:{op_stage:'fila_producao'}});
  const ready=(await ok('/api/orders',{method:'POST',body:{contact_id:contact.id,customer_name:'EVAL Pronto',items:[{item_name:'EVAL pronto',quantity:2,unit_price:10}]}})).order;await ok(`/api/orders/${ready.id}/production-exception`,{method:'POST',body:{reason:'EVAL fixture'}});await ok(`/api/orders/${ready.id}`,{method:'PATCH',body:{op_stage:'em_producao'}});const prodReady=await ok(`/api/production/orders/${ready.id}`);const readyDone=await ok(`/api/production/orders/${ready.id}/progress`,{method:'POST',body:{lineId:prodReady.lines[0].id,completedQty:2,expectedVersion:prodReady.aggregate_version}});await ok(`/api/orders/${ready.id}/logistics`,{method:'PATCH',body:{state:'entregue'}});await ok('/api/kanban/move',{method:'POST',body:{board:'operational',entityId:ready.id,toStage:'entrega',expectedVersion:readyDone.aggregate_version,override:true,reopenCompleted:true}});assert.equal((await ok(`/api/production/orders/${ready.id}`)).order_stage,'entrega');
  const cancelled=(await ok('/api/orders',{method:'POST',body:{contact_id:contact.id,customer_name:'EVAL Cancelado',items:[{item_name:'EVAL cancelado',quantity:1,unit_price:10}]}})).order;await ok('/api/kanban/move',{method:'POST',body:{board:'operational',entityId:cancelled.id,toStage:'cancelado'}});
  const ids=['','fila_producao','em_producao','entrega','concluido'];const labels=['Todos','Fila de produção','Em produção','Pronto','Concluído'];
  const all=await ok('/api/operations/orders?pageSize=50');assert.ok(all.stageCounts&&Number.isSafeInteger(all.stageTotal));assert.equal(all.stageTotal,all.total);assert.equal(Object.values(all.stageCounts).reduce((a,b)=>a+b,0),all.stageTotal);assert.ok(all.stageCounts.concluido>=1);assert.ok(all.stageCounts.entrega>=1);assert.ok(!all.orders.some(o=>o.id===cancelled.id));
  for(const [width,height,reduce] of [[1440,900,'no-preference'],[1323,900,'no-preference'],[390,844,'no-preference'],[390,844,'reduce']]){
    const context=await browser.newContext({baseURL:t.base,viewport:{width,height},reducedMotion:reduce});await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(part=>{const i=part.indexOf('=');return {name:part.slice(0,i),value:part.slice(i+1),url:t.base}}));const page=await context.newPage();await page.goto('/?tab=pedidos');await page.locator('.atlas-order-list').waitFor();await page.locator('.nv').waitFor({state:'visible',timeout:3000}).catch(()=>{});if(await page.locator('.nv').count())await page.getByRole('button',{name:'Pular',exact:true}).click({force:true}).catch(()=>{});await page.locator('.nv').waitFor({state:'hidden'});const group=page.locator('.atlas-order-status');await expect(group.locator('button').first()).toContainText(String(all.stageTotal));await page.waitForTimeout(900);
    const shownLabels=await group.locator('button').evaluateAll(els=>els.map(el=>{const clone=el.cloneNode(true);clone.querySelectorAll('small').forEach(s=>s.remove());return clone.textContent.trim()}));assert.deepEqual(shownLabels,labels);const tabs=group.locator('button');const counts=await tabs.evaluateAll(els=>els.map(el=>Number(el.querySelector('small')?.textContent)));assert.deepEqual(counts,[all.stageTotal,...ids.slice(1).map(id=>all.stageCounts[id]??0)]);
    const header=await page.locator('.atlas-order-table thead th').allTextContents();assert.deepEqual(header,['Pedido','Cliente','Total','Etapa','Prazo','Ações']);assert.equal(await page.locator('.atlas-order-table tbody tr').first().locator('td').count(),header.length);
    const activeRow=page.locator('.atlas-order-table tbody tr').filter({hasText:order.order.id});await expect(activeRow.locator('.kb-order-logistics')).toHaveCount(0);
    await activeRow.getByRole('button',{name:'Abrir',exact:true}).click();const sheet=page.getByRole('dialog',{name:'Arquivos e arte do pedido'});await expect(sheet).toBeVisible();const detailSelect=sheet.getByRole('combobox',{name:'Logística do pedido '+order.order.id});await expect(detailSelect).toBeDisabled();await sheet.getByRole('button',{name:'Fechar',exact:true}).click();await expect(sheet).toHaveCount(0);
    const queueRow=page.locator('.atlas-order-table tbody tr').filter({hasText:createdQueue.order.id});await queueRow.getByRole('button',{name:'Abrir',exact:true}).click();const qs=sheet.getByRole('combobox',{name:'Logística do pedido '+createdQueue.order.id});await expect(qs).toBeEnabled();
    const refused=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname==='/api/orders/'+createdQueue.order.id+'/logistics');await qs.selectOption('entregue');assert.equal((await refused).status(),409);assert.notEqual((await ok('/api/orders/'+createdQueue.order.id+'/logistics')).logistics.state,'entregue');
    await sheet.getByRole('button',{name:'Fechar',exact:true}).click();await expect(sheet).toHaveCount(0);
    const geom=()=>group.locator('.atlas-order-overlay').evaluate(el=>{const c=getComputedStyle(el);return{l:parseFloat(c.getPropertyValue('--atlas-pill-left')),r:parseFloat(c.getPropertyValue('--atlas-pill-right')),duration:c.transitionDuration}});const start=await geom();
    for(let index=1;index<ids.length;index++){
      const id=ids[index];const api=await ok(`/api/operations/orders?stage=${id}&pageSize=50&sort=created_desc`);const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/operations/orders'&&new URL(r.url()).searchParams.get('stage')===id);await tabs.nth(index).click();assert.equal(await tabs.nth(index).getAttribute('aria-pressed'),'true');if(index===1&&reduce==='no-preference'){await page.waitForTimeout(60);const mid=await geom();assert.equal(mid.duration,'0.55s, 0.36s, 0s, 0s');assert.ok(mid.l>start.l&&mid.r<start.r);await page.screenshot({path:atlasEvidenceJoin(atlasEvidence,`stage-motion-${width}.png`)});}await response;await expect(page.locator('.atlas-order-table tbody tr')).toHaveCount(api.orders.length);const rendered=await page.locator('.atlas-order-table tbody .kb-order-id').allTextContents();assert.deepEqual(rendered,api.orders.map(o=>o.id));assert.equal(await tabs.nth(index).locator('small').innerText(),String(api.stageCounts[id]??0));if(id==='em_producao')assert.ok(!rendered.includes(completedOrder.order.id));if(id==='concluido')assert.ok(rendered.includes(completedOrder.order.id));if(id==='entrega'){assert.ok(rendered.includes(ready.id));const rr=page.locator('.atlas-order-table tbody tr').filter({hasText:ready.id});const logistics=rr.locator('.atlas-order-stage-stack .kb-order-logistics');await expect(logistics).toBeVisible();for(const target of ['retirada','entrega']){const response=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname==='/api/orders/'+ready.id+'/logistics');await logistics.selectOption(target);assert.ok((await response).ok());await expect(logistics).toHaveValue(target);assert.equal((await ok('/api/orders/'+ready.id+'/logistics')).logistics.state,target);}}if(id==='concluido'){const rr=page.locator('.atlas-order-table tbody tr').filter({hasText:completedOrder.order.id});await expect(rr.locator('.atlas-order-stage-stack .kb-order-logistics')).toHaveValue('entregue');}
    }
    const search=page.getByRole('searchbox',{name:'Buscar pedidos'});await expect(search).toBeVisible();
    assert.equal(await page.locator('.atlas-order-advanced').count(),0);assert.equal(await page.locator('.atlas-order-results').count(),0);assert.equal(await page.getByRole('button',{name:'Aplicar filtros',exact:true}).count(),0);
    if(width>=1323){const a=await group.boundingBox(),b=await search.boundingBox();assert.ok(Math.abs((a.y+a.height/2)-(b.y+b.height/2))<5,'abas e busca alinhadas na mesma faixa');assert.ok(b.x>a.x+a.width);}
    for(const query of ['E2E UI','5511999009191','E2E item concluído',completedOrder.order.id,'ZZZ inexistente','']){
      const response=page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/api/operations/orders'&&u.searchParams.get('stage')==='concluido'&&u.searchParams.get('q')===query;});await search.fill(query);const result=await(await response).json();await expect(page.locator('.atlas-order-table tbody tr')).toHaveCount(result.orders.length);assert.deepEqual(await page.locator('.atlas-order-table tbody .kb-order-id').allTextContents(),result.orders.map(o=>o.id));assert.equal(await tabs.nth(4).getAttribute('aria-pressed'),'true');if(query==='ZZZ inexistente')assert.equal(result.total,0);else assert.ok(result.orders.some(o=>o.id===completedOrder.order.id),'busca encontra pedido concluído: '+query);
    }
    await page.waitForTimeout(300);await page.screenshot({path:atlasEvidenceJoin(atlasEvidence,`orders-search-${width}-${reduce}.png`)});
    const surface=page.locator('.atlas-order-table.table-wrap');const light=await surface.evaluate(el=>getComputedStyle(el).backgroundColor);assert.notEqual(light,'rgba(0, 0, 0, 0)');
    await page.locator('.atlas-dock').getByRole('button',{name:'Tema escuro'}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');await expect(page.locator('html')).not.toHaveClass(/atlas-theme-transition/,{timeout:3000});
    assert.equal(await surface.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');assert.notEqual(await surface.locator('thead th').first().evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');assert.equal(await surface.locator('tbody td').first().evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
    await page.screenshot({path:atlasEvidenceJoin(atlasEvidence,`orders-dark-transparent-${width}-${reduce}.png`)});await page.locator('.atlas-dock').getByRole('button',{name:'Tema claro'}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','light');assert.equal(await surface.evaluate(el=>getComputedStyle(el).backgroundColor),light);
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);assert.equal(overflow,false);console.log('PASS_EFFECTIVE_STAGE_UI',JSON.stringify({width,reduce,labels,counts}));await context.close();
  }

 const rede=await ok('/api/rede');const role=(await ok('/api/rede/cargos',{method:'POST',body:{nome:'EVAL Pedidos leitura',icone:'package',cor:'#2563eb',permissoes:{modulos:{funil:['ver'],clientes:['ver']},alcance:{funil:'unidade',clientes:'unidade'},verValores:false,nivel:4}}})).cargo;
 await ok('/api/rede/pessoas',{method:'POST',body:{nome:'EVAL leitura',email:'pedidos-leitura@fixture.test',senha:'SenhaForte123',acessos:[{tipo:'unidade',alvoId:rede.unidadeAtual.id,cargoId:role.id}]}});
 const restricted=t.novoCliente();assert.equal((await restricted.entrar('pedidos-leitura@fixture.test','SenhaForte123')).status,200);
 const ctx=await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900},reducedMotion:'reduce'});await ctx.addCookies(restricted.cookies().split('; ').filter(Boolean).map(part=>{const i=part.indexOf('=');return {name:part.slice(0,i),value:part.slice(i+1),url:t.base}}));const page=await ctx.newPage();await page.goto('/?tab=pedidos');await page.locator('.atlas-order-list').waitFor();await page.locator('.nv').waitFor({state:'visible',timeout:3000}).catch(()=>{});if(await page.locator('.nv').count())await page.getByRole('button',{name:'Pular',exact:true}).click({force:true}).catch(()=>{});await page.locator('.nv').waitFor({state:'hidden'});const readOnly=page.locator('.atlas-order-table tbody tr').filter({hasText:ready.id});await expect(readOnly.locator('.kb-order-logistics')).toBeDisabled();await expect(readOnly.getByRole('button',{name:'Duplicar',exact:true})).toBeDisabled();assert.equal(await page.locator('.atlas-order-table thead th').getByText('Total',{exact:true}).count(),0);
 await readOnly.getByRole('button',{name:'Abrir',exact:true}).click();await expect(page.getByRole('dialog',{name:'Arquivos e arte do pedido'}).getByRole('combobox',{name:'Logística do pedido '+ready.id})).toBeDisabled();
 const deny=await restricted('/api/orders/'+ready.id+'/logistics',{method:'PATCH',body:{state:'retirada'}});assert.equal(deny.status,403);assert.equal((await ok('/api/orders/'+ready.id+'/logistics')).logistics.state,'entrega');await ctx.close();console.log('PASS_LOGISTICS_ACL');
} finally {await browser.close();t.stop();}