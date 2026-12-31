import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
import { join } from 'node:path';
// Each independently checked scenario has its own temporary DB and server process.
const scenarioServer=()=>startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
const watchRateLimit=(ctx,t)=>{
  const observed={count:0,limited:[]};
  ctx.on('response',response=>{
    const url=new URL(response.url());
    if(url.origin!==t.base||!url.pathname.toLowerCase().startsWith('/api/'))return;
    observed.count++;
    if(response.status()===429)observed.limited.push(response.request().method()+' '+url.pathname);
  });
  return observed;
};
const assertNoRateLimit=(observed,scenario)=>{
  if(!observed)return;
  console.log('SETTINGS_SCENARIO_HTTP',JSON.stringify({scenario,count:observed.count,rateLimited:observed.limited.length}));
  assert.ok(observed.count>0,'RED_SETTINGS_SCENARIO_NO_HTTP '+scenario);
  assert.deepEqual(observed.limited,[],'RED_SETTINGS_SCENARIO_RATE_LIMIT '+scenario);
};
let browser;
try {
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const failures=[],evidence=atlasEvidenceDir();
  for(const [width,theme] of [[1440,'light'],[390,'dark']]){
    const t=await scenarioServer();let ctx,observed;
    try {
    const cookie=t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}});
    ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
    observed=watchRateLimit(ctx,t);
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await ctx.addCookies(cookie);
    const page=await ctx.newPage();await page.goto('/?tab=dashboard');await dismissOnboarding(page);
    const dock=page.locator('.atlas-dock'),more=page.locator('#atlas-mais'),menu=page.locator('#atlas-menu');
    if(theme==='dark')await dock.getByRole('button',{name:'Tema escuro'}).click();
    await more.click();
    if(await menu.locator('button[title="Agentes"]:visible').count()||await menu.getByRole('button',{name:'Configurações',exact:true}).count())failures.push(width+': duplicate menu');
    await page.keyboard.press('Escape');await dock.getByRole('button',{name:'Configurações',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Configurações',exact:true})).toBeVisible();
    const tabs=page.getByRole('tablist',{name:'Módulos do sistema'}),att=tabs.getByRole('tab',{name:'Atendente',exact:true});
    const params=()=>new URL(page.url()).searchParams;
    const workspace=page.locator('.agent-reference-workspace');
    const jump=page.locator('.sys-account-wrap').getByRole('button',{name:'Atendente',exact:true});
    await expect(page.locator('.sys-account-wrap')).toBeVisible();
    await workspace.waitFor({state:'visible',timeout:3000}).catch(()=>{});
    if(params().get('tab')!=='settings'||params().get('section')!=='configuracoes')failures.push(width+': wrong account route');
    if(await att.count()===1)console.log('RED_UI_ATTENDANT_PARALLEL_TAB',width);
    if(await att.count()!==0)failures.push(width+': attendant still parallel');
    if(await page.locator('.sys-account-wrap').count()!==1||await workspace.count()!==1)failures.push(width+': account/attendant not integrated');
    if(await jump.count()!==1)failures.push(width+': missing account shortcut');
    else {
      await page.screenshot({path:join(evidence,'settings-account-'+width+'.png')});
      await jump.click();await expect(page.getByRole('region',{name:'Atendente',exact:true})).toBeVisible();await expect(workspace).toBeFocused();
      await expect(more).not.toHaveAttribute('aria-current','true');
      await expect(workspace.getByRole('combobox',{name:'Atendente principal'})).toBeVisible();
      await page.screenshot({path:join(evidence,`settings-attendant-${width}.png`)});
    }
    for(const alias of ['/?tab=settings&section=atendente','/?tab=agents','/?tab=agents&section=skills']){
      await page.goto(alias);await dismissOnboarding(page);
      await expect(workspace).toBeVisible();
      if(params().get('section')==='atendente')console.log('RED_UI_LEGACY_ATTENDANT_ALIAS',width,alias);
      if(params().get('tab')!=='settings'||params().get('section')!=='configuracoes')failures.push(width+': legacy route not canonical '+alias);
      if(await page.locator('.sys-account-wrap').count()!==1)failures.push(width+': legacy route does not show account');
      await expect(workspace.getByRole('combobox',{name:'Atendente principal'})).toBeVisible();
    }
    await page.reload();await expect(workspace).toBeVisible();await expect(more).not.toHaveAttribute('aria-current','true');
    // Returning from Consulta cannot render consultation content inside the account.
    await page.goto('/?tab=agents&section=consulta');
    await dock.getByRole('button',{name:'Configurações',exact:true}).click();
    await expect(page.locator('.sys-account-wrap')).toBeVisible();
    await workspace.waitFor({state:'visible',timeout:3000}).catch(()=>{});
    if(await workspace.count()!==1||await page.getByRole('tablist',{name:'Consulta e capacidades'}).count())failures.push(width+': wrong account workspace after Consulta');
    await page.goto('/?tab=connections');await expect(page.getByRole('tab',{name:'Conexões',exact:true})).toBeVisible();
    if(await page.getByRole('heading',{name:'Configuração',exact:true}).count()!==1)failures.push(width+': provider heading not Configuração');
    await expect(page).toHaveURL(/tab=settings/);
    if(await workspace.count())failures.push(width+': attendant rendered outside account');
    }finally{try{await ctx?.close();}finally{t.stop();assertNoRateLimit(observed,'owner-'+width);}}
  }
  assert.deepEqual(failures,[],'RED_SETTINGS_ATTENDANT_NAVIGATION');
  for(const module of ['configuracoes','agentes']){
    const t=await scenarioServer();let ctx,observed;
    try {
  const ok=async(path,method='GET',body)=>{const r=await t.api(path,{method,body});assert.ok(r.status<300,r.text);return r.json;};
  const rede=await ok('/api/rede');
    const role=(await ok('/api/rede/cargos','POST',{nome:'Fixture '+module,icone:'package',cor:'#2563eb',permissoes:{modulos:{painel:['ver'],[module]:['ver']},nivel:4,verValores:false}})).cargo;
    const email=module+'@settings-fixture.test',senha='SenhaForte123';
    await ok('/api/rede/pessoas','POST',{nome:'Fixture '+module,email,senha,acessos:[{tipo:'unidade',alvoId:rede.unidadeAtual.id,cargoId:role.id}]});
    const scoped=t.novoCliente();assert.equal((await scoped.entrar(email,senha)).status,200);
    ctx=await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900},reducedMotion:'reduce'});
    observed=watchRateLimit(ctx,t);
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await ctx.addCookies(scoped.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}}));
    const page=await ctx.newPage();await page.goto('/?tab=settings&section=atendente');await dismissOnboarding(page);
    if(module==='configuracoes'){
      await page.getByRole('tab',{name:'Conexões',exact:true}).waitFor();
      await expect(page.getByRole('tab',{name:'Atendente',exact:true})).toHaveCount(0); await expect(page.getByRole('button',{name:'Atendente',exact:true})).toHaveCount(0);
      await expect(page.locator('.agent-reference-workspace')).toHaveCount(0);
    }else{
      await page.locator('.agent-reference-workspace').waitFor();
      await expect(page.getByRole('tablist',{name:'Módulos do sistema'})).toHaveCount(0);
      await expect(page.getByRole('tab',{name:'API e chaves',exact:true})).toHaveCount(0);await expect(page.locator('.sys-account-wrap')).toHaveCount(0);await expect.poll(()=>new URL(page.url()).searchParams.get('tab')).toBe('settings');await expect.poll(()=>new URL(page.url()).searchParams.get('section')).toBe('configuracoes');
    }
    }finally{try{await ctx?.close();}finally{t.stop();assertNoRateLimit(observed,'ACL-'+module);}}
    console.log('PASS_SETTINGS_PERMISSION_BOUNDARY',module);
  }

  console.log('GREEN_SETTINGS_ATTENDANT_NAVIGATION desktop/mobile, legacy aliases, refresh, no duplicate menu');
}finally{await browser?.close();}
