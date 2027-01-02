import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';
import {startTestServer} from './lib/servidor-de-teste.mjs';
import {dismissOnboarding} from './lib/e2e-onboarding.mjs';
const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try{
 const make=async name=>{
  const r=await t.api('/api/orders',{method:'POST',body:{customer_name:name,items:[{item_name:'Caneca fictícia',quantity:2,unit_price:28,artwork_approval_required:true}]}});
  assert.equal(r.status,200,r.text);return r.json.order;
 };
 const a=await make('Arte envio EVAL'), b=await make('Arte incerta EVAL'), c=await make('Arte bloqueada EVAL'), d=await make('Arte simulação EVAL'), e=await make('Arte indisponível EVAL');
 const orders=[a,b,c,d,e];
 const states=new Map([[a.id,'ready'],[b.id,'ready'],[c.id,'blocked'],[d.id,'ready'],[e.id,'unavailable']]);
 const art=new Map(orders.map(o=>[o.id,[1,2].map(version_no=>({id:'version-'+version_no+'-'+o.id,attachment_id:'fixture-art-'+version_no,order_line_id:o.items[0].id,version_no,status:'pending',personalization_id:null}))]));
 browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
 const context=await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900}});
 await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
 await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:t.base};}));
 await context.route('**/api/orders/*/artwork',route=>route.fulfill({json:{ok:true,artwork:art.get(new URL(route.request().url()).pathname.split('/')[3])||[]}}));
 await context.route('**/api/orders/*/clara-pix-signal',route=>route.fulfill({json:{ok:true,status:'awaiting_art'}}));
 const writes=[],reads=[];
 await context.route('**/api/orders/*/artwork/*/send-for-review',async route=>{
  const [, , , id, , version]=new URL(route.request().url()).pathname.split('/');
  assert.equal(version,'version-2-'+id,'only the latest version is eligible for this UI');
  const simulated=id===d.id;
  if(route.request().method()==='POST'){
   assert.equal(states.get(id),'ready');assert.deepEqual(route.request().postDataJSON(),{});
   writes.push({id,version});
   states.set(id,id===b.id?'uncertain':'sent');
  }else reads.push({id,version});
  return route.fulfill({json:{ok:true,status:states.get(id),simulated}});
 });
 const page=await context.newPage();
 const open=async id=>{
  await page.goto('/?tab=kanban',{waitUntil:'domcontentloaded'});await dismissOnboarding(page);
  if(!page.url().includes('tab=kanban'))await page.goto('/?tab=kanban',{waitUntil:'domcontentloaded'});
  await page.locator('[data-entity-id="'+id+'"]').click();
  await page.getByRole('tab',{name:'Arquivos e arte',exact:true}).click();
  return page.getByRole('dialog',{name:'Arquivos e arte do pedido'});
 };
 let modal=await open(a.id);
 const button=()=>modal.getByRole('button',{name:'Enviar arte para aprovação',exact:true});
 await expect(button()).toHaveCount(1);
 await expect(button()).toBeEnabled();
 assert.equal(writes.length,0,'opening the artwork pane cannot send');
 await button().click();await expect(modal.getByText('Arte enviada para aprovação. Aguardando retorno do cliente.',{exact:true})).toBeVisible();
 await expect(button()).toHaveCount(0);
 await expect(modal.getByText(/v2.*Aguardando aprovação/)).toBeVisible();
 assert.deepEqual(writes,[{id:a.id,version:'version-2-'+a.id}]);
 modal=await open(a.id);await expect(modal.getByText('Arte enviada para aprovação. Aguardando retorno do cliente.',{exact:true})).toBeVisible();await expect(button()).toHaveCount(0);
 modal=await open(b.id);await button().click();await expect(modal.getByText('Resultado do envio incerto. Confira a conversa antes de qualquer ação.',{exact:true})).toBeVisible();await expect(button()).toHaveCount(0);
 modal=await open(b.id);await expect(modal.getByText('Resultado do envio incerto. Confira a conversa antes de qualquer ação.',{exact:true})).toBeVisible();await expect(button()).toHaveCount(0);
 modal=await open(c.id);await expect(modal.getByText('Envio da arte bloqueado.',{exact:true})).toBeVisible();await expect(button()).toHaveCount(0);
 modal=await open(d.id);await expect(modal.getByText('[TESTE] Arte pronta para envio.',{exact:true})).toBeVisible();await button().click();await expect(modal.getByText('[TESTE] Envio de arte registrado para aprovação. Aguardando retorno do cliente.',{exact:true})).toBeVisible();await expect(button()).toHaveCount(0);
 modal=await open(e.id);await expect(modal.getByText('Envio para aprovação indisponível.',{exact:true})).toBeVisible();await expect(button()).toHaveCount(0);
 assert.deepEqual(writes.map(w=>w.id),[a.id,b.id,d.id]);
 assert.ok(reads.length>=orders.length);
 console.log('PASS_ART_SEND_UI latest version only, explicit send, sent is not approved, uncertain/blocked no retry, simulated label');
}finally{await browser?.close();t.stop();}
