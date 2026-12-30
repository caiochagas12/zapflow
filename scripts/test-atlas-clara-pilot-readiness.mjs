import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
import { join } from 'node:path';

let t;
const start=()=>startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try {
  const ok=async(path,method='GET',body)=>{const r=await t.api(path,{method,body});assert.ok(r.status<300,r.text);return r.json;};
  let rede;
  const keys=['emergency','numberMode','generalAutomation','privateSession','inboundChannels','backgroundAutomation','pendingWork','recipientBinding'];
  const pass=Object.fromEntries(keys.map(k=>[k,'pass']));
  const checkedAt='2026-12-30T19:00:00.000Z';
  const payload={status:'unknown',checkedAt,checks:{...pass,recipientBinding:'unknown'},internal:'PRIVATE-FIXTURE-MUST-NOT-RENDER'};
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const evidence=atlasEvidenceDir();
  let requests=0;
  let response={status:200,json:payload};
  let releaseResponse=null;
  const serverResponses=[];
  const watch=page=>page.on('response',r=>{
    if(new URL(r.url()).origin===t.base && new URL(r.url()).pathname.startsWith('/api/') && !r.url().includes('/api/clara/pilot-readiness'))serverResponses.push(r.status());
  });
  const assertBudget=label=>{
    console.log('READINESS_UI_SERVER_RESPONSES',JSON.stringify({scenario:label,count:serverResponses.length,rateLimited:serverResponses.filter(s=>s===429).length}));
    assert.ok(!serverResponses.includes(429),'synthetic scenario must fit real API rate limit');
    serverResponses.length=0;
  };
  const makeContext=async(client,width)=>{
    const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await ctx.route('**/api/clara/pilot-readiness',async r=>{
      requests++;
      assert.equal(r.request().method(),'GET');
      assert.equal(r.request().headers()['x-zapflow-unidade'],rede.unidadeAtual.id);
      if(releaseResponse)await releaseResponse.promise;
      await r.fulfill(response);
    });
    await ctx.addCookies(client.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}}));
    return ctx;
  };
  for(const [width,dark] of [[1440,false],[390,true]]){
    // Each viewport is a separate synthetic installation, with its normal API limit.
    t=await start();rede=await ok('/api/rede');
    response={status:200,json:payload};
    const ctx=await makeContext(t.api,width);
    const page=await ctx.newPage();watch(page);
    await page.goto('/?tab=settings&section=atendente');await dismissOnboarding(page);
    if(dark)await page.locator('.atlas-dock').getByRole('button',{name:'Tema escuro'}).click();
    const panel=page.getByRole('region',{name:'Prontidão do piloto'});
    await expect(panel).toBeVisible({timeout:5000});
    await expect(panel.getByRole('status')).toHaveText('Indeterminado');
    await expect(panel.getByText('Confirmado',{exact:true})).toHaveCount(7);
    await expect(panel.getByText('Não autoriza a ativação da Clara.',{exact:true})).toBeVisible();
    await expect(panel.locator('time')).toHaveAttribute('datetime',checkedAt);
    await expect(panel).not.toContainText('PRIVATE-FIXTURE-MUST-NOT-RENDER');
    await expect(panel.getByRole('button')).toHaveCount(0);
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'panel must fit viewport');
    await expect(panel).toContainText('Vínculo do destinatário: conferir na ficha oficial da conversa; o painel não confirma este requisito.');
    for(const [next,expected] of [
      [{status:200,json:{...payload,status:'blocked',checks:{...pass,recipientBinding:'unknown',emergency:'fail'}}},'Impedimentos identificados'],
      [{status:200,json:{...payload,status:'unknown',checks:{...pass,recipientBinding:'unknown'}}},'Indeterminado'],
      [{status:200,json:{...payload,status:'ready',checks:{...pass,recipientBinding:'unknown'}}},'Indeterminado'],
      [{status:200,json:{...payload,status:'ready',checks:pass}},'Indeterminado'],
      [{status:200,json:{status:'ready',checkedAt,checks:{}}},'Indeterminado'],
      [{status:403,json:{error:'PRIVATE-FIXTURE-MUST-NOT-RENDER'}},'Indeterminado'],
      [{status:500,json:{error:'PRIVATE-FIXTURE-MUST-NOT-RENDER'}},'Indeterminado'],
    ]){
      response=next;await page.reload();
      await expect(panel.getByRole('status')).toHaveText(expected);
      if(next.json?.status==='unknown')await panel.screenshot({path:join(evidence,'clara-readiness-'+width+'.png')});
      await expect(panel).toContainText('O piloto não está pronto.');
      await expect(panel).not.toContainText('PRIVATE-FIXTURE-MUST-NOT-RENDER');
      await expect(panel.getByText('Verificações confirmadas',{exact:true})).toHaveCount(0);
    }
    response={status:200,json:payload};
    let release;
    releaseResponse={promise:new Promise(resolve=>{release=resolve;})};
    await page.reload();
    await expect(panel.getByRole('status')).toHaveText('Consultando…');
    await expect(panel.getByText('Verificações confirmadas',{exact:true})).toHaveCount(0);
    release();releaseResponse=null;
    await expect(panel.getByRole('status')).toHaveText('Indeterminado');
    await expect(panel.getByText('Confirmado',{exact:true})).toHaveCount(7);
    await ctx.close();assertBudget(`owner-${width}`);t.stop();t=null;
  }
  // ACL is a separate installation: no owner reload traffic consumes its budget.
  t=await start();rede=await ok('/api/rede');
  const restrictedClients=[];
  for(const module of ['configuracoes','agentes']){
    const role=(await ok('/api/rede/cargos','POST',{nome:'Fixture '+module,icone:'package',cor:'#2563eb',permissoes:{modulos:{painel:['ver'],[module]:['ver']},nivel:4,verValores:false}})).cargo;
    const email=module+'@readiness-fixture.test',senha='SenhaForte123';
    await ok('/api/rede/pessoas','POST',{nome:'Fixture '+module,email,senha,acessos:[{tipo:'unidade',alvoId:rede.unidadeAtual.id,cargoId:role.id}]});
    const scoped=t.novoCliente();assert.equal((await scoped.entrar(email,senha)).status,200);
    restrictedClients.push([module,scoped]);
  }
  for(const [module,scoped] of restrictedClients){
    const before=requests,ctx=await makeContext(scoped,1440),page=await ctx.newPage();watch(page);await page.goto('/?tab=settings&section=atendente');await dismissOnboarding(page);
    if(module==='agentes')await expect(page.locator('.agent-reference-workspace')).toBeVisible();
    else await expect(page.getByRole('tab',{name:'Conexões',exact:true})).toBeVisible();
    await expect(page.getByRole('region',{name:'Prontidão do piloto'})).toHaveCount(0);
    assert.equal(requests,before,'restricted UI never requests readiness');
    await ctx.close();
  }
  assertBudget('restricted-ACL');
  console.log('GREEN_CLARA_PILOT_READINESS_UI: owner only, exact unit, read-only, fail closed, desktop/mobile, no private values.');
}finally{await browser?.close();t?.stop();}