import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try {
 const fixture=await t.api('/api/custom-tools',{method:'POST',body:{name:'API legada fixture',method:'GET',url:'https://example.com/fixture/{{input}}',description:'Registro sintético já existente'}});
 assert.ok(fixture.status<300,fixture.text);
 const bootstrap=(await t.api('/api/bootstrap')).json;
 assert.equal(bootstrap.apiCatalog.length,116,'compatibilidade catálogo backend');
 const allowed=['cat_cnpj','cat_cep','cat_viacep','cat_ncm'];
 const expected=bootstrap.apiCatalog.filter(item=>allowed.includes(item.id)).map(item=>item.name).sort();
 assert.equal(expected.length,4);
 browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
 const errors=[];
 for(const width of [1440,390]){
   const context=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
   await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
   await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(part=>{const i=part.indexOf('=');return {name:part.slice(0,i),value:part.slice(i+1),url:t.base}}));
   const page=await context.newPage();
   await page.addInitScript(()=>sessionStorage.setItem('zf-entrada','empresa'));
   await page.goto('/?tab=agents&section=consulta');await dismissOnboarding(page);
   await page.getByRole('button',{name:/^Biblioteca \(/}).click();
   const card=page.locator('.api-card');await expect(card.first()).toBeVisible();
   const names=(await card.locator('.api-card-topo strong').allTextContents()).sort();
   if(JSON.stringify(names)!==JSON.stringify(expected))errors.push({width,visible:names.length,expected:4});
   if(await page.getByRole('button',{name:'Conectar todas',exact:true}).count())errors.push({width,bulk:true});
   if(await page.getByRole('button',{name:'Conectadas (1)',exact:true}).count()!==1)errors.push({width,connectedCount:false});
   await page.getByRole('button',{name:/^Conectadas \(/}).click();
   await expect(page.getByRole('button',{name:/API legada fixture/})).toBeVisible();
   await expect(page.getByRole('button',{name:'Conectar API custom',exact:true})).toBeVisible();
   await context.close();
 }
 const after=(await t.api('/api/bootstrap')).json;
 assert.deepEqual(after.customTools.map(t=>t.id),bootstrap.customTools.map(t=>t.id),'conexões não foram alteradas');
 assert.equal(after.apiCatalog.length,116);
 assert.deepEqual(errors,[],'RED_CURATED_API_LIBRARY');
 console.log('PASS_CURATED_API_LIBRARY: 4 cards, 116 registros backend, conexão legada preservada, sem bulk, desktop/mobile.');
}finally{await browser?.close();t.stop();}
