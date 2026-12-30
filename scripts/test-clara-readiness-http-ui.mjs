import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium,expect } from '@playwright/test';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
import { join } from 'node:path';

const t=await startLegacyTestServer(),evidence=atlasEvidenceDir();
const endpoint='/api/clara/pilot-readiness';
const checkKeys=['backgroundAutomation','emergency','generalAutomation','inboundChannels','numberMode','pendingWork','privateSession','recipientBinding'];
const rules=['status.semanal','aviso.whatsapp','avaliacao.nota_entrega','avaliacao.nps','validacao.concluir_etapa'];
let browser;
try{
  const ok=async(path,method='GET',body)=>{const r=await t.api(path,{method,body});assert.ok(r.status<300,r.text);return r.json;};
  const rede=await ok('/api/rede'),unit=rede.unidadeAtual.id;
  const number='fixture-readiness-http';
  t.legado(unit,(db,set)=>{
    db.prepare("INSERT INTO wa_numeros(id,nome,provedor,ativo,resposta_automatica,webhook_token,criado_em,atualizado_em) VALUES (?,?,'baileys',1,0,?,'2020','2020')").run(number,'FIXTURE_ONLY_NUMBER','FIXTURE_ONLY_TOKEN');
    set(`clara_pilot_number:${number}`,'off');set('guardrails_config',{pausa:{ligado:true},_configured:['pausa']});
    set('auto_reply_rules',{enabled:false,aiFallback:false});set('clara_autonomous_order_enabled',false);
    set('ajustes_v2',Object.fromEntries(rules.map(k=>[k,false])));
    set('webhook_token','FIXTURE_ONLY_WEBHOOK');
  });
  const snapshot=()=>t.legado(unit,db=>createHash('sha256').update(JSON.stringify({settings:db.prepare('SELECT * FROM settings ORDER BY key').all(),numbers:db.prepare('SELECT * FROM wa_numeros ORDER BY id').all(),messages:db.prepare('SELECT * FROM messages ORDER BY rowid').all(),orders:db.prepare('SELECT * FROM orders ORDER BY id').all(),approvals:db.prepare('SELECT * FROM human_approvals ORDER BY id').all()})).digest('hex'));
  const headers={'x-zapflow-unidade':unit};
  assert.equal((await t.novoCliente()(endpoint,{headers})).status,401);
  assert.equal((await t.api(endpoint)).status,403);
  const role=(await ok('/api/rede/cargos','POST',{nome:'Fixture Readiness restricted',icone:'package',cor:'#2563eb',permissoes:{modulos:{painel:['ver'],agentes:['ver']},nivel:4,verValores:false}})).cargo;
  const email='readiness-ui@fixture.test',senha='SenhaForte123';
  await ok('/api/rede/pessoas','POST',{nome:'Fixture restricted',email,senha,acessos:[{tipo:'unidade',alvoId:unit,cargoId:role.id}]});
  const restricted=t.novoCliente();assert.equal((await restricted.entrar(email,senha)).status,200);
  assert.equal((await restricted(endpoint,{headers})).status,403);
  let writes=[],hits=0;
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const make=async(client,width)=>{
    const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await ctx.addCookies(client.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}}));
    const page=await ctx.newPage();
    page.on('request',r=>{const path=new URL(r.url()).pathname;if(path===endpoint){hits++;assert.equal(r.method(),'GET');assert.equal(r.headers()['x-zapflow-unidade'],unit);}
      if(['POST','PUT','PATCH','DELETE'].includes(r.method())&&/\/api\/(clara|agents|orders|contacts|whatsapp|guardrails)/.test(path))writes.push(path);});
    return {ctx,page};
  };
  const wait=(page)=>page.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='GET');
  for(const [width,dark,blocked] of [[1440,false,false],[390,true,true]]){
    t.legado(unit,(_db,set)=>set('auto_reply_rules',{enabled:blocked,aiFallback:false}));
    const before=snapshot();
    const {ctx,page}=await make(t.api,width);const responsePromise=wait(page);
    await page.goto('/?tab=settings&section=atendente');await dismissOnboarding(page);
    if(dark)await page.locator('.atlas-dock').getByRole('button',{name:'Tema escuro'}).click();
    const response=await responsePromise;
    assert.equal(response.status(),200);assert.match(response.headers()['cache-control'],/no-store/);
    const json=await response.json();assert.deepEqual(Object.keys(json).sort(),['checkedAt','checks','status']);assert.deepEqual(Object.keys(json.checks).sort(),checkKeys);
    assert.equal(json.status,blocked?'blocked':'unknown');assert.equal(json.checks.recipientBinding,'unknown');assert.equal(json.checks.inboundChannels,'unknown');
    assert.equal(json.checks.generalAutomation,blocked?'fail':'pass');assert.doesNotMatch(JSON.stringify(json),/FIXTURE_ONLY|fixture-readiness-http|token|contactId|numeroId|unitId/i);
    const panel=page.getByRole('region',{name:'Prontidão do piloto'});await expect(panel).toBeVisible();await expect(panel.getByRole('status')).toHaveText(blocked?'Impedimentos identificados':'Indeterminado');await expect(panel.locator('dd')).toHaveCount(8);await expect(panel).toContainText('O piloto não está pronto.');await expect(panel.getByRole('button')).toHaveCount(0);await expect(panel.locator('time')).toHaveAttribute('datetime',json.checkedAt);
    assert.equal(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);assert.equal(snapshot(),before,'HTTP/UI read-only snapshot');
    console.log('READINESS_REAL_HTTP',JSON.stringify({width,blocked,status:json.status,recipient:json.checks.recipientBinding,cache:response.headers()['cache-control']}));
    await panel.screenshot({path:join(evidence,`real-readiness-${width}.png`)});
    if(!blocked){
      await page.route('**'+endpoint,r=>r.abort());
      await page.reload();await expect(panel.getByRole('status')).toHaveText('Indeterminado');
      await expect(panel).toContainText('Não foi possível comprovar o estado.');
      await expect(panel.locator('dd')).toHaveCount(0);assert.equal(snapshot(),before);
    }
    await ctx.close();
  }
  const previous=hits,{ctx,page}=await make(restricted,1440);await page.goto('/?tab=settings&section=atendente');await dismissOnboarding(page);
  await expect(page.locator('.agent-reference-workspace')).toBeVisible();await expect(page.getByRole('region',{name:'Prontidão do piloto'})).toHaveCount(0);
  assert.equal(hits,previous,'restricted UI must not call readiness');await ctx.close();assert.deepEqual(writes,[]);
  console.log('PASS_CLARA_READINESS_HTTP_UI: real isolated HTTP, owner/explicit unit, no-store, unknown/blocked, network error, restricted ACL, 0 operational writes.');
}finally{await browser?.close();t.stop();}
