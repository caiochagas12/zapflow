import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import {chromium,expect} from '@playwright/test';
import {startTestServer} from './lib/servidor-de-teste.mjs';
import {dismissOnboarding} from './lib/e2e-onboarding.mjs';
const worker=fileURLToPath(new URL('./lib/wa-worker-clara-pilot-falso.mjs',import.meta.url));
const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0',ZAPFLOW_WA_WORKER:worker,ZAPFLOW_LIMITE_API:'5000'}});
const browser=await chromium.launch({headless:true});
const ok=async(p,o={})=>{const r=await t.api(p,o);assert.ok(r.status<300,r.text);return r.json};
const reviewMode=process.argv.includes('--order-review');
let n;
try{
 n=(await ok('/api/whatsapp/numeros',{method:'POST',body:{nome:'Piloto EVAL Clara',cor:'#123456',provedor:'baileys'}})).numero;
 await ok('/api/settings/auto-reply',{method:'POST',body:{enabled:true,aiFallback:true,aiDebounceSec:0,welcome:{enabled:false},away:{enabled:false},keywords:[]}});
 await ok('/api/settings/ai',{method:'POST',body:{provider:'ollama',model:'qwen3.5:9b',baseUrl:'http://127.0.0.1:11434',autoReply:true}});
 await ok('/api/company-profile',{method:'PUT',body:{companyName:'Grafica Fixture',whatWeDo:'Canecas personalizadas',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'}});
 await ok('/api/catalog/v3/products',{method:'POST',body:{name:'Caneca personalizada',price:28,unit:'un',item_type:'service',track_stock:false,category:'Personalizados'}});
 const context=await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900},reducedMotion:'reduce'});await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:t.base};}));
 const page=await context.newPage();await page.goto('/?tab=dashboard');await dismissOnboarding(page);
 await page.locator('#atlas-mais').click();await page.locator('#atlas-menu').getByRole('button',{name:'Integrações',exact:true}).click();await page.getByRole('button',{name:/^WhatsApp /}).click();
 const edit=()=>page.locator('.wa-numeros').getByRole('button',{name:'Editar',exact:true}).click();
 const select=()=>page.getByLabel('Modo piloto Clara');
 await edit();await expect(select()).toHaveValue('');await select().selectOption('off');await page.locator('.wa-numeros').getByRole('button',{name:/salvar/i}).click();
 await expect.poll(async()=> (await ok('/api/whatsapp/numeros')).numeros.find(x=>x.id===n.id).claraPilotMode).toBe('off');
 await edit();await expect(select()).toHaveValue('off');await select().selectOption('assisted');await page.locator('.wa-numeros').getByRole('button',{name:/salvar/i}).click();
 await expect.poll(async()=> (await ok('/api/whatsapp/numeros')).numeros.find(x=>x.id===n.id).claraPilotMode).toBe('assisted');
 await edit();await expect(select()).toHaveValue('assisted');await page.locator('.wa-numeros').getByRole('button',{name:'Cancelar',exact:true}).click();
 await page.locator('.wa-numeros').getByRole('button',{name:'Desligar Clara'}).click(); await expect.poll(async()=> (await ok('/api/whatsapp/numeros')).numeros.find(x=>x.id===n.id).claraPilotMode).toBe('off'); await edit();await expect(select()).toHaveValue('off');await select().selectOption('assisted');await page.locator('.wa-numeros').getByRole('button',{name:/salvar/i}).click();await expect.poll(async()=> (await ok('/api/whatsapp/numeros')).numeros.find(x=>x.id===n.id).claraPilotMode).toBe('assisted');
 if(reviewMode){await edit();await select().selectOption('order_review');await page.locator('.wa-numeros').getByRole('button',{name:/salvar/i}).click();await expect.poll(async()=> (await ok('/api/whatsapp/numeros')).numeros.find(x=>x.id===n.id).claraPilotMode).toBe('order_review');}
 await ok('/api/whatsapp/numeros/'+n.id+'/conectar',{method:'POST'});
 await expect.poll(async()=> (await ok('/api/whatsapp/numeros')).numeros.find(x=>x.id===n.id).status).toBe('connected');
 const phone='5531911110222',name='Cliente Piloto EVAL';
 const cmd=body=>ok('/api/_teste/wa/'+n.id,{method:'POST',body});
 const incoming=async (texto,art=false)=>{const before=(await cmd({tipo:'teste_envios'})).envios.length;await cmd({tipo:art?'teste_receber_arte_clara':'teste_receber',telefone:phone,nome:name,texto});await expect.poll(async()=> (await cmd({tipo:'teste_envios'})).envios.length,{timeout:10000}).toBeGreaterThan(before);};
 for(const [text,art] of [['Ola'],['Quero 10 canecas personalizadas.'],['Segue a arte.',true],['PIX'],['Retirada'],['Sim, confirmo.']])await incoming(text,art);
 const messages=(await cmd({tipo:'teste_envios'})).envios;assert.match(messages.at(-1).texto,/equipe vai conferir e registrar/);
 await page.goto('/?tab=inbox');await page.getByRole('region',{name:'Lista de conversas'}).getByRole('button').filter({hasText:name}).click();
 await expect(page.getByRole('region',{name:'Mensagens'}).locator('.nota-interna')).toContainText('pedido ainda não registrado');
 assert.equal((await ok('/api/bootstrap')).orders.length,0); assert.equal((await ok('/api/finance/v3/entries')).entries.length,0);assert.equal((await ok('/api/finance/v3/pix-charges')).charges.length,0);
 console.log('PASS_UI Clara piloto persiste OFF/ASSISTED, repasse visivel, nenhuma OS criada');
 if(reviewMode){
   const contact=(await ok('/api/contacts')).find(c=>c.phone===phone);
   const raw=await ok('/api/contacts/'+contact.id+'/messages?notas=1');const rows=Array.isArray(raw)?raw:raw.messages;
   const note=rows.find(m=>m.meta?.claraOrderReview);assert.ok(note);
   const route='/api/contacts/'+contact.id+'/clara-order-review';const body={noteId:note.id,action:'approve'};
   assert.ok([401,403].includes((await t.novoCliente()(route,{method:'POST',body})).status));
   const unit=(await ok('/api/rede')).unidadeAtual.id;
   const role=(await ok('/api/rede/cargos')).cargos.find(c=>c.nome==='Recepcionista');
   await ok('/api/rede/pessoas',{method:'POST',body:{nome:'Operador sem permissão',email:'review-denied@fixture.local',senha:'SenhaForte123',acessos:[{tipo:'unidade',alvoId:unit,cargoId:role.id}]}});
   const restricted=t.novoCliente();assert.equal((await restricted.entrar('review-denied@fixture.local','SenhaForte123')).status,200);
   assert.equal((await restricted(route,{method:'POST',body})).status,403);
   assert.equal((await ok('/api/bootstrap')).orders.length,0);
   const response=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===route);
   const action=page.getByRole('button',{name:'Registrar pedido (sinal pendente)'});await expect(action).toBeVisible();await action.click();
   const retry=Promise.all([ok(route,{method:'POST',body}),ok(route,{method:'POST',body})]);
   const ui=await response;assert.ok(ui.ok());const id=(await ui.json()).orderId;
   const results=await retry;assert.ok(results.every(r=>r.orderId===id));
   await expect(page.getByRole('region',{name:'Mensagens'}).locator('.nota-interna')).toContainText('sinal pendente');
   const orders=(await ok('/api/bootstrap')).orders;assert.equal(orders.length,1);assert.equal(orders[0].id,id);
   const entries=(await ok('/api/finance/v3/entries')).entries;assert.equal(entries.length,1);assert.equal(entries[0].paid_cents,0);
   assert.equal((await ok('/api/finance/v3/pix-charges')).charges.length,0);
   console.log('PASS_UI P1 authenticated approval, unauthorized denied, concurrent repeats same order, no payment/charge');
 }
 await context.close();
}finally{if(n)await t.api('/api/whatsapp/numeros/'+n.id+'/desconectar',{method:'POST',body:{}});await browser.close();t.stop()}



