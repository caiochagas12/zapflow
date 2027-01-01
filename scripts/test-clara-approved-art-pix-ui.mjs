import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try{
  const make=async name=>{
    const r=await t.api('/api/orders',{method:'POST',body:{customer_name:name,items:[{item_name:'Caneca fictícia',quantity:2,unit_price:28,artwork_approval_required:true}]}});
    assert.equal(r.status,200,r.text);
    return r.json.order;
  };
  const ready=await make('Arte pronta EVAL');
  const custom=await make('Arte criada EVAL');
  const ordinary=await make('Pedido manual EVAL');
  const ids=[ready.id,custom.id,ordinary.id];
  const states=new Map([[ready.id,'awaiting_art'],[custom.id,'awaiting_art'],[ordinary.id,'not_applicable']]);
  const art=new Map(ids.map(id=>[id,[{id:'art-'+id,attachment_id:'att-'+id,order_line_id:[ready,custom,ordinary].find(o=>o.id===id).items[0].id,version_no:1,status:'pending',personalization_id:null}]]));
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const context=await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900}});
  await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
  await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:t.base};}));
  const writes=[];
  await context.route('**/api/orders/*/artwork',route=>{
    const id=new URL(route.request().url()).pathname.split('/')[3]; return route.fulfill({json:{ok:true,artwork:art.get(id)||[]}});
  });
  await context.route('**/api/orders/*/artwork/*/review',route=>{
    const id=new URL(route.request().url()).pathname.split('/')[3],body=route.request().postDataJSON();
    writes.push({kind:'art',id,body});
    if(body.action==='approved'){art.get(id)[0].status='approved';if(states.get(id)!=='not_applicable')states.set(id,'ready');}
    return route.fulfill({json:{ok:true}});
  });
  await context.route('**/api/orders/*/clara-pix-signal',route=>{
    const id=new URL(route.request().url()).pathname.split('/')[3];
    if(route.request().method()==='POST'){
      assert.equal(states.get(id),'ready');assert.equal(art.get(id)[0].status,'approved');writes.push({kind:'pix',id});states.set(id,id===ready.id?'sent':'uncertain');
    }
    return route.fulfill({json:{ok:true,status:states.get(id)}});
  });
  const page=await context.newPage();
  const open=async id=>{
    await page.goto('/?tab=kanban',{waitUntil:'domcontentloaded'});await dismissOnboarding(page);
    if(!page.url().includes('tab=kanban'))await page.goto('/?tab=kanban',{waitUntil:'domcontentloaded'});
    await page.locator('[data-entity-id="'+id+'"]').click();
    await page.getByRole('tab',{name:'Arquivos e arte',exact:true}).click();
    return page.getByRole('dialog',{name:'Arquivos e arte do pedido'});
  };
  let modal=await open(ready.id);
  await expect(modal.getByText('Sinal pendente: aguardando aprovação humana da arte.')).toBeVisible();
  const combined=modal.getByRole('button',{name:'Aprovar e solicitar sinal via Pix'});
  await expect(combined).toBeDisabled();
  await expect(modal.getByRole('button',{name:'Solicitar sinal via Pix',exact:true})).toHaveCount(0);
  await modal.getByLabel('Origem da aprovação da arte').selectOption('supplied_ready');
  await combined.click();
  await expect(modal.getByText('Solicitação Pix enviada. Aguarde a confirmação do recebimento.')).toBeVisible();
  assert.deepEqual(writes.slice(0,2),[{kind:'art',id:ready.id,body:{action:'approved',approvalSource:'supplied_ready'}},{kind:'pix',id:ready.id}]);
  modal=await open(custom.id);
  await modal.getByLabel('Origem da aprovação da arte').selectOption('customer_approved');
  await modal.getByRole('button',{name:'Aprovar arte',exact:true}).click();
  await expect(modal.getByText('Arte aprovada. O sinal de 50% pode ser solicitado.')).toBeVisible();
  assert.equal(writes.length,3);
  modal=await open(custom.id);
  await modal.getByRole('button',{name:'Solicitar sinal via Pix',exact:true}).click();
  await expect(modal.getByText('Envio incerto. Confira a conversa; não reenvie automaticamente.')).toBeVisible();
  await expect(modal.getByRole('button',{name:'Solicitar sinal via Pix',exact:true})).toHaveCount(0);
  assert.deepEqual(writes.slice(2),[{kind:'art',id:custom.id,body:{action:'approved',approvalSource:'customer_approved'}},{kind:'pix',id:custom.id}]);
  modal=await open(ordinary.id);
  await expect(modal.getByRole('button',{name:'Aprovar',exact:true})).toBeEnabled();
  await expect(modal.getByRole('region',{name:'Sinal Pix da Clara'})).toHaveCount(0);
  await modal.getByRole('button',{name:'Aprovar',exact:true}).click();
  assert.deepEqual(writes.at(-1),{kind:'art',id:ordinary.id,body:{action:'approved'}});
  console.log('PASS_ART_PIX_UI sources explicit; no payment before approval; combined, reopen, uncertain, non-Clara preserved');
}finally{await browser?.close();t.stop();}
