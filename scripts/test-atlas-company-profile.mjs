import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try {
 const api=async(path,method='GET',body)=>{const r=await t.api(path,{method,body});assert.equal(r.status,200,r.text);return r.json};
 const initial={companyName:'Grafica Fixture',whatWeDo:'Canecas ficticias',serviceRules:'Regra ficticia preservada',businessHours:'9-18',pickupAddress:''};
 await api('/api/company-profile','PUT',initial);
 browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
 const evidence=atlasEvidenceDir();
 for (const [width,theme] of [[1440,'light'],[390,'dark']]) {
  const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
  await ctx.addCookies(t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return{name:p.slice(0,i),value:p.slice(i+1),url:t.base}}));
  const page=await ctx.newPage();await page.goto('/?tab=dashboard');await dismissOnboarding(page);
  if(theme==='dark')await page.locator('.atlas-dock').getByRole('button',{name:'Tema escuro'}).click();
  await page.locator('.atlas-dock').getByRole('button',{name:'Configurações',exact:true}).click();
  await page.getByRole('tab',{name:'Esta unidade',exact:true}).click();
  const field=page.getByLabel('Endereço público de retirada',{exact:true});
  try {await expect(field).toBeVisible({timeout:4000});}catch(e){throw new Error('RED_COMPANY_PROFILE_REACHABILITY: '+width+' '+e.message);}
  const addr='Rua Fixture, '+width+', Cidade Ficticia, 00000-000';
  await field.fill(addr);
  const save=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/company-profile'&&r.request().method()==='PUT');
  await page.getByRole('button',{name:'Salvar ficha',exact:true}).click();
  assert.equal((await save).status(),200);
  await expect.poll(async()=>(await api('/api/company-profile')).pickupAddress).toBe(addr);
  const result=await api('/api/company-profile');
  for(const key of ['companyName','whatWeDo','serviceRules','businessHours'])assert.equal(result[key],initial[key]);
  await page.reload();await expect(field).toHaveValue(addr);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'form fits viewport');
  await page.screenshot({path:join(evidence,'company-profile-'+width+'.png')});
  await ctx.close();
 }
 const rede=await api('/api/rede');
 const role=(await api('/api/rede/cargos','POST',{nome:'Fixture consulta',icone:'package',cor:'#2563eb',permissoes:{modulos:{painel:['ver'],configuracoes:['ver']},nivel:4,verValores:false}})).cargo;
 const email='profile-readonly@fixture.test',senha='SenhaForte123';
 await api('/api/rede/pessoas','POST',{nome:'Fixture consulta',email,senha,acessos:[{tipo:'unidade',alvoId:rede.unidadeAtual.id,cargoId:role.id}]});
 const scoped=t.novoCliente();assert.equal((await scoped.entrar(email,senha)).status,200);
 const ctx=await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900},reducedMotion:'reduce'});
 await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
 await ctx.addCookies(scoped.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return{name:p.slice(0,i),value:p.slice(i+1),url:t.base}}));
 const page=await ctx.newPage();await page.goto('/?tab=settings&section=unidade');await dismissOnboarding(page);
 await expect(page.getByRole('tab',{name:'Esta unidade',exact:true})).toBeVisible();
 await expect(page.getByLabel('Endereço público de retirada',{exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Salvar ficha',exact:true})).toHaveCount(0);
 await ctx.close();
 console.log('PASS_COMPANY_PROFILE_EDIT_PERMISSION');
 console.log('GREEN_COMPANY_PROFILE_REACHABILITY: settings unit form, desktop/mobile, saved and persisted, existing fields preserved');
}finally{await browser?.close();t.stop();}
