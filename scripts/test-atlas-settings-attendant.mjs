import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
import { join } from 'node:path';
const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try {
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const cookie=t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}});
  const failures=[],evidence=atlasEvidenceDir();
  for(const [width,theme] of [[1440,'light'],[390,'dark']]){
    const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await ctx.addCookies(cookie);
    const page=await ctx.newPage();await page.goto('/?tab=dashboard');await dismissOnboarding(page);
    const dock=page.locator('.atlas-dock'),more=page.locator('#atlas-mais'),menu=page.locator('#atlas-menu');
    if(theme==='dark')await dock.getByRole('button',{name:'Tema escuro'}).click();
    await more.click();
    if(await menu.locator('button[title="Agentes"]:visible').count()||await menu.getByRole('button',{name:'Configurações',exact:true}).count())failures.push(width+': duplicate menu');
    await page.keyboard.press('Escape');await dock.getByRole('button',{name:'Configurações',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Configurações',exact:true})).toBeVisible();
    const tabs=page.getByRole('tablist',{name:'Módulos do sistema'}),att=tabs.getByRole('tab',{name:'Atendente',exact:true});
    if(new URL(page.url()).searchParams.get('tab')!=='settings')failures.push(width+': old canonical URL');
    if(await att.count()!==1)failures.push(width+': missing attendant tab');
    else {
      await att.click();await expect(page.getByRole('tablist',{name:'Agentes e skills'})).toBeVisible();
      await expect(more).not.toHaveAttribute('aria-current','true');
      await expect(page).toHaveURL(/tab=settings.*section=atendente/);
      await page.reload();await expect(page.getByRole('tablist',{name:'Agentes e skills'})).toBeVisible();await expect(more).not.toHaveAttribute('aria-current','true');
      await page.screenshot({path:join(evidence,`settings-attendant-${width}.png`)});
      await page.goto('/?tab=agents');await expect(page.getByRole('tablist',{name:'Agentes e skills'})).toBeVisible();await expect(page).toHaveURL(/tab=settings.*section=atendente/);
      await page.goto('/?tab=connections');await expect(page.getByRole('heading',{name:'Integrações',exact:true})).toBeVisible();await expect(page).toHaveURL(/tab=settings/);
    }
    await ctx.close();
  }
  assert.deepEqual(failures,[],'RED_SETTINGS_ATTENDANT_NAVIGATION');
  const ok=async(path,method='GET',body)=>{const r=await t.api(path,{method,body});assert.ok(r.status<300,r.text);return r.json;};
  const rede=await ok('/api/rede');
  for(const module of ['configuracoes','agentes']){
    const role=(await ok('/api/rede/cargos','POST',{nome:'Fixture '+module,icone:'package',cor:'#2563eb',permissoes:{modulos:{painel:['ver'],[module]:['ver']},nivel:4,verValores:false}})).cargo;
    const email=module+'@settings-fixture.test',senha='SenhaForte123';
    await ok('/api/rede/pessoas','POST',{nome:'Fixture '+module,email,senha,acessos:[{tipo:'unidade',alvoId:rede.unidadeAtual.id,cargoId:role.id}]});
    const scoped=t.novoCliente();assert.equal((await scoped.entrar(email,senha)).status,200);
    const ctx=await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900},reducedMotion:'reduce'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await ctx.addCookies(scoped.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}}));
    const page=await ctx.newPage();await page.goto('/?tab=settings&section=atendente');await dismissOnboarding(page);
    if(module==='configuracoes'){
      await page.getByRole('tab',{name:'Conexões',exact:true}).waitFor();
      await expect(page.getByRole('tab',{name:'Atendente',exact:true})).toHaveCount(0);
      await expect(page.getByRole('tablist',{name:'Agentes e skills'})).toHaveCount(0);
    }else{
      await page.getByRole('tablist',{name:'Agentes e skills'}).waitFor();
      await expect(page.getByRole('tablist',{name:'Módulos do sistema'})).toHaveCount(0);
      await expect(page.getByRole('tab',{name:'API e chaves',exact:true})).toHaveCount(0);
    }
    await ctx.close();console.log('PASS_SETTINGS_PERMISSION_BOUNDARY',module);
  }

  console.log('GREEN_SETTINGS_ATTENDANT_NAVIGATION desktop/mobile, legacy aliases, refresh, no duplicate menu');
}finally{await browser?.close();t.stop();}
