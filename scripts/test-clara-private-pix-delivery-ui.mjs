import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';
import {startLegacyTestServer} from './lib/servidor-legado-teste.mjs';
import {dismissOnboarding} from './lib/e2e-onboarding.mjs';
const t=await startLegacyTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try{
 const api=async(path,method='GET',body)=>{const r=await t.api(path,{method,body});assert.equal(r.status,200,r.text);return r.json;};
 const unit=(await api('/api/rede')).unidadeAtual.id;
 const a=await api('/api/contacts','POST',{name:'EVAL Pix enviado',phone:'556100002101'});
 const b=await api('/api/contacts','POST',{name:'EVAL Pix incerto',phone:'556100002102'});
 const c=await api('/api/contacts','POST',{name:'EVAL Pix sem envio',phone:'556100002103'});
 t.legado(unit,db=>{
   for(const [index,contact] of [a,b,c].entries())db.prepare("INSERT INTO messages(id,contact_id,sender,body,meta_json,created_at) VALUES (?,?,'note',?,?,?)").run('review-'+index,contact.id,'Cliente aceitou o resumo. Confira e registre o pedido.',JSON.stringify({claraOrderReview:{summaryId:'summary-'+index,confirmationId:'confirm-'+index,numeroId:'fixture-number',privateSessionId:'fixture-session',paymentMethod:'PIX'}}),new Date().toISOString());
 });
 const cookies=t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base};});
 browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
 const context=await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900}});
 await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
 await context.addCookies(cookies);const writes=[];
 await context.route('**/api/contacts/*/clara-order-review',route=>{
   const req=route.request(),id=new URL(req.url()).pathname.split('/')[3],body=req.postDataJSON();
   assert.equal(req.headers()['x-zapflow-unidade'],unit);
   writes.push({id,body});
   const status=id===a.id?'sent':id===b.id?'uncertain':undefined;
   return route.fulfill({json:{ok:true,orderId:'fixture-order',deduplicated:false,...(status?{paymentRequestStatus:status}:{})}});
 });
 const page=await context.newPage();await page.goto('/?tab=inbox');await dismissOnboarding(page);
 const select=async contact=>{await page.getByRole('region',{name:'Lista de conversas'}).locator('.fio-item').filter({hasText:contact.name}).click();await expect(page.locator('.atlas-conversation-identity strong')).toHaveText(contact.name);};
 await select(a);
 const action=page.getByRole('button',{name:'Registrar e solicitar sinal via Pix'});
 assert.equal(await action.count(),1,'RED_PRIVATE_PIX_DELIVERY_UI missing explicit approval with signal request');
 await action.click();await expect(page.getByText('Pedido registrado. Solicitação Pix enviada; sinal pendente.',{exact:true})).toBeVisible();
 assert.deepEqual(writes[0],{id:a.id,body:{noteId:'review-0',action:'approve',requestPix:true}});
 await select(b);await action.click();await expect(page.getByText('Pedido registrado. Envio Pix não confirmado; confira na conversa.',{exact:true})).toBeVisible();
 assert.deepEqual(writes[1],{id:b.id,body:{noteId:'review-1',action:'approve',requestPix:true}});
 await select(c);await page.getByRole('button',{name:'Registrar sem solicitar sinal'}).click();await expect(page.getByText('Pedido registrado. Sinal pendente.',{exact:true})).toBeVisible();
 assert.deepEqual(writes[2],{id:c.id,body:{noteId:'review-2',action:'approve'}});
 console.log('PASS_PRIVATE_PIX_DELIVERY_UI explicit request and manual alternative, confirmed and uncertain feedback differentiated');
 await context.close();
}finally{await browser?.close();t.stop();}