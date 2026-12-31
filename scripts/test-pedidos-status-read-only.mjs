import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';

const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try{
  const ok=async(path,method='GET',body)=>{const r=await t.api(path,{method,body});assert.ok(r.status<300,r.text);return r.json;};
  const contact=await ok('/api/contacts','POST',{name:'Cliente ficticio status',phone:'5511999038421'});
  const fixture=async(name)=>{
    const {order}=await ok('/api/orders','POST',{contact_id:contact.id,customer_name:contact.name,items:[{item_name:name,quantity:2,unit_price:28}]});
    await ok(`/api/orders/${order.id}/production-exception`,'POST',{reason:'Fixture visual'});
    await ok(`/api/orders/${order.id}`,'PATCH',{op_stage:'em_producao'});
    return order;
  };
  const ready=await fixture('Caneca pronta ficticia'),pending=await fixture('Caneca pendente ficticia');
  let summary=await ok(`/api/production/orders/${ready.id}`);
  summary=await ok(`/api/production/orders/${ready.id}/progress`,'POST',{lineId:summary.lines[0].id,completedQty:2,expectedVersion:summary.aggregate_version});
  assert.equal(summary.order_stage,'concluido');
  await ok(`/api/orders/${ready.id}/logistics`,'PATCH',{state:'entregue'});
  await ok('/api/kanban/move','POST',{board:'operational',entityId:ready.id,toStage:'entrega',expectedVersion:summary.aggregate_version,override:true,reopenCompleted:true});
  await ok(`/api/orders/${ready.id}/logistics`,'PATCH',{state:'retirada'});
  const completed=await fixture('Caneca entregue ficticia');
  const completedSummary=await ok(`/api/production/orders/${completed.id}`);
  await ok(`/api/production/orders/${completed.id}/progress`,'POST',{lineId:completedSummary.lines[0].id,completedQty:2,expectedVersion:completedSummary.aggregate_version});
  await ok(`/api/orders/${completed.id}/logistics`,'PATCH',{state:'entregue'});
  summary=await ok(`/api/production/orders/${pending.id}`);
  await ok(`/api/production/orders/${pending.id}/mode`,'PATCH',{mode:'item',expectedVersion:summary.aggregate_version});
  const before=await ok(`/api/production/orders/${pending.id}`), evidence=atlasEvidenceDir(),failures=[];
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const cookie=t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}});
  for(const [width,theme] of [[1440,'light'],[390,'dark']]){
    const context=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
    await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await context.addCookies(cookie);
    const page=await context.newPage(),writes=[],errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(['PATCH','POST','PUT','DELETE'].includes(r.method())&&/\/(orders|kanban|production)(\/|$)/.test(new URL(r.url()).pathname))writes.push(new URL(r.url()).pathname);});
    await page.goto('/?tab=pedidos');await dismissOnboarding(page);
    const list=page.getByRole('region',{name:'Lista de pedidos'}),row=id=>list.locator('tbody tr').filter({hasText:id});
    await expect(row(ready.id)).toBeVisible();await expect(row(pending.id)).toBeVisible();await expect(row(completed.id)).toBeVisible();
    if(theme==='dark'){await page.locator('.atlas-dock').getByRole('button',{name:'Tema escuro'}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');}
    const geo=await row(ready.id).evaluate(el=>{const headers=[...el.closest('table').querySelectorAll('th')],cells=[...el.cells],vi=headers.findIndex(h=>/Valor|Total/.test(h.textContent)),si=headers.findIndex(h=>/Status|Etapa/.test(h.textContent)),stage=el.querySelector('.kb-order-stage'),log=el.querySelector('.kb-order-logistics-status')||el.querySelector('.kb-order-logistics'),v=cells[vi].getBoundingClientRect(),s=cells[si].getBoundingClientRect(),a=stage.getBoundingClientRect(),b=log?.getBoundingClientRect();return {labels:headers.map(h=>h.textContent),adjacent:si===vi+1&&Math.abs(v.right-s.left)<=1,headAlign:getComputedStyle(headers[vi]).textAlign,valueAlign:getComputedStyle(cells[vi]).textAlign,stageCenter:a.y+a.height/2,logisticsCenter:b?b.y+b.height/2:null,point:getComputedStyle(stage,'::before').backgroundColor,logistics:log?.textContent,selects:el.querySelectorAll('select').length};});
    console.log('ORDER_STATUS_GEOMETRY',JSON.stringify({width,theme,...geo}));
    if(!geo.adjacent||geo.headAlign!=='right'||geo.valueAlign!=='right'||!geo.labels.includes('Status')||geo.selects!==0||geo.logisticsCenter!==null||geo.logistics!==undefined)failures.push(width+': order list status/geometry');
    for(const [id,label] of [[ready.id,'Pronto / Envio'],[completed.id,'Concluído'],[pending.id,'Em produção']]){
      const status=row(id).locator('.atlas-order-stage-stack');
      const actual=(await status.innerText()).trim();
      const secondary=await status.locator('.kb-order-logistics-status').count();
      console.log('ORDER_STATUS_ONLY',JSON.stringify({width,label,actual,secondary}));
      if(secondary>0)console.log('RED_UI_ORDERS_SECONDARY_LOGISTICS',width,label);
      if(actual!==label||secondary!==0)failures.push(width+': secondary logistics present or wrong stage '+label);
    }
    assert.notEqual(geo.point,'rgba(0, 0, 0, 0)');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    await page.screenshot({path:join(evidence,`orders-status-${width}-${theme}.png`)});
    const open=async(id)=>{await row(id).getByRole('button',{name:'Abrir',exact:true}).click();const sheet=page.getByRole('dialog',{name:'Arquivos e arte do pedido'});await expect(sheet).toBeVisible();await expect(sheet.getByText('Atualizando.',{exact:true})).toHaveCount(0);await expect(sheet.locator('.kb-order-eyebrow')).toContainText(id);return sheet;};
    let sheet=await open(ready.id);const oldLogistics=sheet.getByRole('combobox',{name:'Logística do pedido '+ready.id});if(await oldLogistics.count()!==0){failures.push(width+': order sheet logistics mutable');await expect(oldLogistics).toHaveValue('retirada');}else await expect(sheet.getByText('Aguardando retirada',{exact:true})).toBeVisible();await sheet.getByRole('button',{name:'Fechar',exact:true}).click();
    sheet=await open(completed.id);const completedLogistics=sheet.getByRole('combobox',{name:'Logística do pedido '+completed.id});if(await completedLogistics.count()!==0){failures.push(width+': completed sheet logistics mutable');await expect(completedLogistics).toHaveValue('entregue');}else{console.log('COMPLETED_SHEET_LOGISTICS',await sheet.locator('.kb-order-logistics-status').allTextContents());await expect(sheet.locator('.kb-order-logistics-status')).toHaveText('Entregue');}await sheet.getByRole('button',{name:'Fechar',exact:true}).click();
    sheet=await open(pending.id);await sheet.getByRole('tab',{name:'Produção',exact:true}).click();if(await sheet.getByLabel('Etapa de produção de Caneca pendente ficticia').count()!==0||await sheet.getByRole('button',{name:'Salvar quantidades',exact:true}).count()!==0)failures.push(width+': order sheet production mutable');await sheet.getByRole('button',{name:'Fechar',exact:true}).click();
    await row(pending.id).getByRole('button',{name:'Duplicar',exact:true}).click();const form=page.locator('form.kb-new-order');await expect(form).toBeVisible();await expect(form.locator('.new-order-custom-name input')).toHaveValue('Caneca pendente ficticia');await form.getByRole('button',{name:'Fechar pedido',exact:true}).click();await form.getByRole('button',{name:'Descartar',exact:true}).click();await expect(form).toBeHidden();
    assert.deepEqual(writes,[],'Pedidos navigation and duplication draft cannot mutate status or create order');
    assert.equal((await ok(`/api/orders/${ready.id}/logistics`)).logistics.state,'retirada');assert.equal((await ok(`/api/orders/${completed.id}/logistics`)).logistics.state,'entregue');assert.equal((await ok(`/api/production/orders/${pending.id}`)).aggregate_version,before.aggregate_version);
    assert.deepEqual(errors,[]);await context.close();
  }
  const ctx=await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900},reducedMotion:'reduce'});await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await ctx.addCookies(cookie);const page=await ctx.newPage();await page.goto('/?tab=kanban');await dismissOnboarding(page);
  const card=id=>page.locator(`[data-entity-id="${id}"]`).first();await card(ready.id).click();let sheet=page.getByRole('dialog',{name:'Arquivos e arte do pedido'});const logistics=sheet.getByRole('combobox',{name:'Logística do pedido '+ready.id});await expect(logistics).toHaveValue('retirada');const change=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname===`/api/orders/${ready.id}/logistics`);await logistics.selectOption('entrega');assert.equal((await change).ok(),true);await expect(logistics).toHaveValue('entrega');assert.equal((await ok(`/api/orders/${ready.id}/logistics`)).logistics.state,'entrega');await sheet.getByRole('button',{name:'Fechar',exact:true}).click();
  await card(pending.id).click();await sheet.getByRole('tab',{name:'Produção',exact:true}).click();const stage=sheet.getByLabel('Etapa de produção de Caneca pendente ficticia');await expect(stage).toHaveValue('em_producao');const move=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname.includes(`/api/production/orders/${pending.id}/lines/`)&&new URL(r.url()).pathname.endsWith('/stage'));await stage.selectOption('fila_producao');assert.equal((await move).ok(),true);await expect(stage).toHaveValue('fila_producao');assert.equal((await ok(`/api/production/orders/${pending.id}`)).lines[0].production_stage,'fila_producao');await ctx.close();
  assert.deepEqual(failures,[],'RED_PEDIDOS_STATUS_READ_ONLY');
  console.log('GREEN_PEDIDOS_STATUS_READ_ONLY: table and sheet read-only; production persists logistics and stage; duplicate remains draft.');
}finally{await browser?.close();t.stop();}
