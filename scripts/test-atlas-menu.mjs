import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { join } from 'node:path';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
const ok=async(path,init,api=t.api)=>{const r=await api(path,init);assert.ok(r.status<300,r.text);return r.json;};
try{
 const unidade=(await ok('/api/rede')).unidadeAtual.id;
 const cargo=(await ok('/api/rede/cargos')).cargos.find(c=>c.nome==='Recepcionista');
 assert.ok(cargo.permissoes.modulos.clientes.includes('ver'));
 assert.ok(!cargo.permissoes.modulos.financeiro?.includes('ver'));
 await ok('/api/rede/pessoas',{method:'POST',body:{nome:'Recepção fixture',email:'recepcao@menu.fixture',senha:'SenhaForte123',acessos:[{tipo:'unidade',alvoId:unidade,cargoId:cargo.id}]}});
 const restricted=t.novoCliente();
 assert.equal((await restricted.entrar('recepcao@menu.fixture','SenhaForte123')).status,200);
 const cliente=await ok('/api/contacts',{method:'POST',body:{name:'Cliente fixture menu',phone:'5511999028291'}});
 await ok('/api/orders',{method:'POST',body:{contact_id:cliente.id,customer_name:cliente.name,items:[{item_name:'Caneca fixture',quantity:1,unit_price:24}]}});
 browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
 const failures=[];
 for(const [api,role,width] of [[t.api,'owner',1440],[t.api,'owner',390],[restricted,'restricted',1440],[restricted,'restricted',390]]){
   const context=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
   await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
   await context.addCookies(api.cookies().split('; ').filter(Boolean).map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:t.base};}));
   const page=await context.newPage();
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.addInitScript(()=>{localStorage.setItem('zapflow-theme','light');sessionStorage.setItem('zf-entrada','empresa');});
   const abrir=async()=>{await page.goto('/?tab=dashboard');await dismissOnboarding(page);await expect(page.getByRole('region',{name:'Painel da unidade'})).toBeVisible();};
   await abrir();
   const nav=page.getByRole('navigation',{name:'Navegação do painel'});
   const mais=page.locator('#atlas-mais');
   await expect(mais).toBeVisible();
   const menu=page.getByRole('navigation',{name:'Menu principal'});
   const expected=['Dashboard','Pedidos','Produtos','Clientes',...(role==='owner'?['Financeiro']:[]),'Mais'];
   const labels=await nav.locator('button').evaluateAll(els=>els.map(el=>{const clone=el.cloneNode(true);clone.querySelectorAll('small,svg').forEach(x=>x.remove());return clone.textContent.trim();}));
   const actual=JSON.stringify(labels)===JSON.stringify(expected);
   if(!actual) failures.push({role,width,labels,expected});
   if(process.env.ZAPFLOW_EVAL_ARTIFACT_DIR) await page.screenshot({path:join(process.env.ZAPFLOW_EVAL_ARTIFACT_DIR,`${role}-${width}.png`)});
   await expect(nav.getByRole('button',{name:/^Pedidos/}).locator('small')).toHaveText('1');
   const geometry=await nav.evaluate(el=>({client:el.clientWidth,scroll:el.scrollWidth}));
   assert.ok(geometry.scroll<=geometry.client+1,JSON.stringify(geometry));
   if(role==='restricted') await expect(nav.getByRole('button',{name:'Financeiro',exact:true})).toHaveCount(0);
   if(actual){
     await expect(nav.getByRole('button',{name:'Dashboard',exact:true})).toHaveAttribute('aria-current','page');
     await nav.getByRole('button',{name:'Dashboard',exact:true}).click();
     await expect(page.getByRole('region',{name:'Painel da unidade'})).toBeVisible();
     for(const [label,titulo] of [['Pedidos','Pedidos'],['Produtos','Catálogo'],['Clientes','Clientes'],...(role==='owner'?[['Financeiro','Financeiro']]:[])]){
       await nav.getByRole('button',{name:new RegExp('^'+label+'(?: [0-9]+)?$')}).click();
       await expect(page.locator('main .titulo-tela')).toHaveText(titulo);
       await abrir();
     }
   }
   // The old and new navigation must both keep routes available in the full menu.
   for(const nome of ['Produção','Conversas']){
     await mais.focus();await mais.press('Enter');
     await expect(mais).toHaveAttribute('aria-expanded','true');
     await menu.getByRole('button',{name:new RegExp('^'+nome)}).click();
     await expect(page.locator('main .titulo-tela')).toHaveText(nome);
     await abrir();
   }
   await mais.click();
   if(role==='restricted') await expect(menu.getByRole('button',{name:'Financeiro',exact:true})).toHaveCount(0);
   else await expect(menu.getByRole('button',{name:/^Financeiro/})).toBeVisible();
   await expect(menu.getByRole('button',{name:'Calendário',exact:true})).toBeVisible();
   for(const nome of ['Orçamentos','Agenda','Clientes']) await expect(menu.getByRole('button',{name:new RegExp('^'+nome)})).toBeVisible();
   await page.keyboard.press('Escape');
   await expect(mais).toHaveAttribute('aria-expanded','false');
   await expect(mais).toBeFocused();
   assert.deepEqual(errors,[]);
   await context.close();
 }
 assert.deepEqual(failures,[],'RED_ATLAS_MENU_ORDER: ordem e rótulos aprovados não correspondem');
 console.log('PASS: ordem Dashboard, Pedidos, Produtos, Clientes, Financeiro, Mais; navegação real, cargos e menu completo em desktop/mobile.');
}finally{await browser?.close();t.stop()}
