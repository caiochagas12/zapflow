import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
const t=await startTestServer();
let browser;
const api=async(path,init)=>{
  const r=await t.api(path,init);
  assert.ok(r.status<300,`${path}: ${r.status} ${r.text}`);
  return r.json;
};
async function fixture(name,itemMode=false,delivered=false){
  const {order}=await api('/api/orders',{method:'POST',body:{customer_name:name,items:[{item_name:'Caneca fictícia',quantity:2,unit_price:20},...(itemMode?[{item_name:'Adesivo fictício',quantity:1,unit_price:5}]:[])]}});
  await api(`/api/orders/${order.id}/production-exception`,{method:'POST',body:{reason:'EVAL fictício'}});
  await api('/api/kanban/move',{method:'POST',body:{board:'operational',entityId:order.id,toStage:'em_producao',override:true}});
  let p=await api(`/api/production/orders/${order.id}`);
  if(itemMode) p=await api(`/api/production/orders/${order.id}/mode`,{method:'PATCH',body:{mode:'item',expectedVersion:p.aggregate_version}});
  for(const l of p.lines) p=await api(`/api/production/orders/${order.id}/progress`,{method:'POST',body:{lineId:l.id,completedQty:itemMode&&l.item_name==='Adesivo fictício'?0:l.ordered_qty,cancelledQty:itemMode&&l.item_name==='Adesivo fictício'?l.ordered_qty:0,expectedVersion:p.aggregate_version}});
  assert.equal(p.order_stage,'concluido');
  if(delivered) await api(`/api/orders/${order.id}/logistics`,{method:'PATCH',body:{state:'entregue',recipient:'Pessoa fictícia'}});
  return {order,p};
}
try{
  const delivered=await fixture('EVAL Reabrir entregue',false,true);
  const itemized=await fixture('EVAL Reabrir itemizado',true,false);
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const context=await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900}});
  await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:t.base};}));
  const page=await context.newPage();
  const pageErrors=[];
  page.on('pageerror',err=>pageErrors.push(err.message));
  await page.goto('/?tab=kanban',{waitUntil:'domcontentloaded'});
  await dismissOnboarding(page);
  if(!page.url().includes('tab=kanban')) await page.goto('/?tab=kanban',{waitUntil:'domcontentloaded'});
  const card=(order,stage)=>page.locator(`[data-stage-id="${stage}"] [data-entity-id="${order.id}"]`);
  const drop=async(order,stage,confirm)=>{
    const src=card(order,'concluido');
    await expect(src).toBeVisible({timeout:10000});
    const target=page.locator(`[data-stage-id="${stage}"]`);
    const dataTransfer=await page.evaluateHandle(()=>new DataTransfer());
    let message;
    page.once('dialog',async d=>{message=d.message();if(confirm) await d.accept();else await d.dismiss();});
    await src.dispatchEvent('dragstart',{dataTransfer});
    await target.dispatchEvent('dragover',{dataTransfer});
    await target.dispatchEvent('drop',{dataTransfer});
    await expect.poll(()=>message).toMatch(/Retornar para/);
    assert.match(message,stage==='entrega'?/Pronto|Envio/i:/Em produção/i);
    if(order.id===delivered.order.id) assert.match(message,/marcado como entregue/i);
    if(confirm) await expect(card(order,stage)).toBeVisible({timeout:10000});
    else await expect(src).toBeVisible();
  };
  await drop(delivered.order,'entrega',false);
  assert.equal((await api(`/api/production/orders/${delivered.order.id}`)).order_stage,'concluido');
  await drop(delivered.order,'entrega',true);
  await drop(itemized.order,'em_producao',true);
  for(const [f,stage] of [[delivered,'entrega'],[itemized,'em_producao']]){
    await expect(card(f.order,'concluido')).toHaveCount(0);
    const summary=await api(`/api/production/orders/${f.order.id}`);
    assert.equal(summary.order_stage,stage);
    assert.deepEqual(summary.lines.map(l=>[l.completed_qty,l.cancelled_qty]),f.p.lines.map(l=>[l.completed_qty,l.cancelled_qty]));
    assert.ok(summary.lines.filter(l=>l.cancelled_qty<l.ordered_qty).every(l=>l.production_stage===stage));
    await expect(page.locator(`[data-entity-id="${f.order.id}"]`)).toHaveCount(1);
  }
  await page.reload({waitUntil:'domcontentloaded'});
  await expect(card(delivered.order,'entrega')).toBeVisible({timeout:12000});
  await expect(card(itemized.order,'em_producao')).toBeVisible();
  await page.goto('/?tab=pedidos',{waitUntil:'domcontentloaded'});
  const row=id=>page.locator('section[aria-label="Lista de pedidos"] tbody tr').filter({hasText:id});
  await expect(row(delivered.order.id).locator('.kb-order-stage')).toHaveText(/Pronto|Envio/);
  await expect(row(itemized.order.id).locator('.kb-order-stage')).toHaveText('Em produção');
  await expect(row(delivered.order.id).locator('.kb-order-logistics-status')).not.toHaveText('Entregue');
  const current=await api(`/api/production/orders/${itemized.order.id}`);
  const reconcluded=await api(`/api/production/orders/${itemized.order.id}/stage-group`,{method:'PATCH',body:{fromStage:'em_producao',toStage:'concluido',expectedVersion:current.aggregate_version,override:true}});
  assert.equal(reconcluded.order_stage,'concluido','item cancelado não impede nova conclusão do grupo ativo');
  assert.equal(reconcluded.lines.find(l=>l.item_name==='Adesivo fictício').cancelled_qty,1);
  const rejected=await t.api('/api/kanban/move',{method:'POST',body:{board:'operational',entityId:itemized.order.id,toStage:'entrega',expectedVersion:reconcluded.aggregate_version,override:true}});
  assert.equal(rejected.json.code,'ORDER_REOPEN_CONFIRMATION_REQUIRED','nova conclusão exige confirmação novamente');
  assert.deepEqual(pageErrors,[]);
  console.log('PASS: cancelamento e confirmação do arraste, dois modos, recarga e lista Pedidos.');
}finally{await browser?.close();t.stop();}
