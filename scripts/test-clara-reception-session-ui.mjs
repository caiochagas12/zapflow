import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';

const t=await startLegacyTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try {
  const api=async(path,method='GET',body)=>{const r=await t.api(path,{method,body});assert.equal(r.status,200,r.text);return r.json;};
  const number=(await api('/api/whatsapp/numeros','POST',{nome:'Número sintético',cor:'#123456',provedor:'baileys'})).numero;
  const unit=(await api('/api/rede')).unidadeAtual.id;
  const target=await api('/api/contacts','POST',{name:'EVAL Piloto isolado',phone:'556100002001'});
  const common=await api('/api/contacts','POST',{name:'EVAL Comum',phone:'556100002002'});
  const noRoute=await api('/api/contacts','POST',{name:'EVAL Sem origem',phone:'556100002003'});
  t.legado(unit,db=>{
    db.prepare('UPDATE contacts SET wa_numero_id=? WHERE id IN (?,?)').run(number.id,target.id,common.id);
    db.prepare("INSERT INTO messages(id,contact_id,sender,body,created_at) VALUES (?,?,'client',?,?)").run('pilot-history',target.id,'Histórico preservado',new Date().toISOString());
  });
  await api('/api/contacts/'+target.id+'/automation','POST',{paused:true,hours:2});
  const original=(await api('/api/contacts/'+target.id+'/messages?notas=1'));
  const evidence=atlasEvidenceDir(), failures=[];
  const numberList=await api('/api/whatsapp/numeros');
  const cookies=t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}});
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  for(const [width,theme] of [[1440,'light'],[390,'dark']]){
    const context=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
    await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await context.addCookies(cookies);
    let mode={...number,respostaAutomatica:true,claraPilotMode:'off'},state={eligible:true,authorized:false,authorizedUntil:null,canStart:false,session:null},seq=0,rejectNext=false,falseSuccess=false,denyNext=false;
    const grantExpiry='2099-01-01T12:00:00.000Z',sessionExpiry='2099-01-01T11:00:00.000Z';
    const writes=[],modeWrites=[],reads=[],unexpected=[];
    let releaseCommon;const commonReadPending=new Promise(resolve=>{releaseCommon=resolve;});
    await context.route('**/api/whatsapp/numeros',route=>route.fulfill({json:{...numberList,numeros:[mode]}}));
    await context.route('**/api/whatsapp/numeros/'+number.id,async route=>{
      assert.equal(route.request().method(),'PATCH');assert.equal(route.request().headers()['x-zapflow-unidade'],unit);const body=route.request().postDataJSON();modeWrites.push(body);
      mode={...mode,claraPilotMode:body.claraPilotMode??mode.claraPilotMode,respostaAutomatica:body.respostaAutomatica??mode.respostaAutomatica};
      await route.fulfill({json:{ok:true,numero:mode}});
    });
    await context.route('**/api/contacts/*/clara-reception-session*',async route=>{
      const request=route.request(),url=new URL(request.url()),id=decodeURIComponent(url.pathname.split('/')[3]);
      if(request.method()==='GET'){
        reads.push({id,numeroId:url.searchParams.get('numeroId'),unitId:request.headers()['x-zapflow-unidade']});
        if(id===common.id)await commonReadPending;
        const eligible=id===target.id && url.searchParams.get('numeroId')===number.id;
        return route.fulfill({json:eligible?state:{eligible:false,authorized:false,authorizedUntil:null,canStart:false,session:null}});
      }
      const body=request.postDataJSON();assert.equal(request.headers()['x-zapflow-unidade'],unit);writes.push({id,...body});
      if(denyNext){denyNext=false;return route.fulfill({status:403,json:{code:'UNIDADE_SEM_ACESSO',error:'Sem acesso fixture'}});}
      if(rejectNext){rejectNext=false;return route.fulfill({status:409,json:{error:'Conflito fixture'}});}
      if(falseSuccess){falseSuccess=false;return route.fulfill({json:{ok:true,...state}});}
      const session=state.session;
      if(body.action==='authorize')state={...state,authorized:true,authorizedUntil:grantExpiry,canStart:true};
      if(body.action==='start'||body.action==='reset')state={...state,canStart:false,session:{id:'fixture-session-'+(++seq),status:'paused',expiresAt:sessionExpiry,reviewRequired:false}};
      if(body.action==='resume'||body.action==='pause')state={...state,session:{...session,status:body.action==='resume'?'active':'paused'}};
      if(body.action==='revoke')state={...state,authorized:false,authorizedUntil:null,canStart:false,session:{...session,status:'revoked'}};
      return route.fulfill({json:{ok:true,...state}});
    });
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('/?tab=dashboard');await dismissOnboarding(page);
    if(theme==='dark'){await page.locator('.atlas-dock').getByRole('button',{name:'Tema escuro'}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');}
    page.on('request',r=>{const p=new URL(r.url()).pathname;if(['POST','PATCH','PUT','DELETE'].includes(r.method())&&!p.endsWith('/clara-reception-session')&&!p.endsWith('/organizacao')&&p!=='/api/presence'&&p!=='/api/whatsapp/numeros/'+number.id)unexpected.push([r.method(),p]);});
    await page.locator('#atlas-mais').click();await page.locator('#atlas-menu').getByRole('button',{name:'Integrações',exact:true}).click();await page.getByRole('button',{name:/^WhatsApp /}).click();
    const numbers=page.locator('.wa-numeros');await numbers.getByRole('button',{name:'Editar',exact:true}).click();
    const selector=numbers.getByLabel('Modo piloto Clara');await expect(selector).toBeVisible();
    if(await selector.locator('option[value="isolated_reception"]').count()!==1){failures.push(width+': isolated mode missing');await numbers.getByRole('button',{name:'Cancelar',exact:true}).click();}
    else {
      await selector.selectOption('isolated_reception');const general=numbers.getByRole('checkbox',{name:/Responde sozinho/});await expect(general).not.toBeChecked();await expect(general).toBeDisabled();
      await numbers.getByRole('button',{name:'Salvar',exact:true}).click();await expect.poll(()=>modeWrites.length).toBe(1);
      assert.equal(modeWrites[0].claraPilotMode,'isolated_reception');assert.equal(modeWrites[0].respostaAutomatica,false);
      await expect(numbers.getByText(/Recepção isolada/)).toBeVisible();
    }
    await page.goto('/?tab=inbox');await dismissOnboarding(page);const list=page.getByRole('region',{name:'Lista de conversas'});await expect(list.locator('.fio-item')).toHaveCount(3);
    const profile=page.getByRole('complementary',{name:'Perfil do contato'});
    const panel=profile.getByRole('region',{name:'Recepção isolada da Clara'});
    const select=async(name)=>{await list.locator('.fio-item').filter({hasText:name}).click();await expect(page.locator('.atlas-conversation-identity strong')).toHaveText(name);if(width<769)await page.getByRole('button',{name:'Mostrar dados do cliente'}).click();await expect(profile).toBeVisible();};
    const back=async()=>{if(width<769){await profile.getByRole('button',{name:/Voltar/}).click();await page.getByRole('region',{name:'Mensagens'}).getByRole('button',{name:'Conversas'}).click();}};
    await select(common.name);
    if(modeWrites.length){await expect.poll(()=>reads.some(x=>x.id===common.id)).toBe(true);}
    await expect(panel).toHaveCount(0);await back();
    await select(noRoute.name);await expect(panel).toHaveCount(0);assert.ok(!reads.some(x=>x.id===noRoute.id));await back();
    await select(target.name);releaseCommon();
    if(!modeWrites.length){if(await panel.count()!==1)failures.push(width+': authorized pilot controls missing');await context.close();continue;}
    await expect(panel).toBeVisible();await expect(panel.getByRole('button',{name:'Autorizar este contato'})).toBeVisible();
    await expect(panel.getByRole('button',{name:'Iniciar sessão de teste'})).toHaveCount(0);
    const dialog=page.getByRole('dialog');const open=async(label)=>{await panel.getByRole('button',{name:label,exact:true}).click();await expect(dialog).toBeVisible();};
    const confirm=async(label)=>{await open(label);await dialog.getByRole('button',{name:'Confirmar'}).click();await expect(dialog).toHaveCount(0);};
    await open('Autorizar este contato');await expect(dialog).toContainText('Não inicia a Clara');await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);assert.equal(writes.length,0);
    await open('Autorizar este contato');await dialog.getByRole('button',{name:'Confirmar'}).evaluate(b=>{b.click();b.click();});await expect(dialog).toHaveCount(0);assert.equal(writes.length,1);assert.deepEqual(writes[0],{id:target.id,numeroId:number.id,action:'authorize'});
    await expect(panel.getByRole('button',{name:'Iniciar sessão de teste'})).toBeVisible();
    await open('Iniciar sessão de teste');await dialog.getByRole('button',{name:'Cancelar'}).click();assert.equal(writes.length,1);
    await confirm('Iniciar sessão de teste');assert.deepEqual(writes[1],{id:target.id,numeroId:number.id,action:'start'});
    await expect(panel).toContainText('Sessão pausada');await expect(panel.getByRole('button',{name:'Retomar sessão de teste'})).toBeVisible();
    await confirm('Retomar sessão de teste');assert.equal(writes.at(-1).sessionId,'fixture-session-1');
    await expect(panel).toContainText('Sessão ativa');await page.screenshot({path:join(evidence,'clara-isolated-'+width+'.png')});
    await confirm('Pausar sessão de teste');assert.equal(writes.at(-1).sessionId,'fixture-session-1');
    rejectNext=true;await open('Nova sessão de teste');await expect(dialog).toContainText('sem apagar o histórico');await dialog.getByRole('button',{name:'Confirmar'}).click();await expect(dialog.getByRole('alert')).toContainText('mudou');await expect(dialog.getByRole('button',{name:'Confirmar'})).toBeDisabled();await dialog.getByRole('button',{name:'Cancelar'}).click();await panel.getByRole('button',{name:'Consultar estado'}).click();
    denyNext=true;const beforeDenied=writes.length;await open('Nova sessão de teste');await dialog.getByRole('button',{name:'Confirmar'}).click();await expect(dialog.getByRole('alert')).toContainText('Não foi possível confirmar');assert.equal(writes.length,beforeDenied+1,'unit rejection never retries without header');await dialog.getByRole('button',{name:'Cancelar'}).click();await panel.getByRole('button',{name:'Consultar estado'}).click();
    falseSuccess=true;await open('Nova sessão de teste');await dialog.getByRole('button',{name:'Confirmar'}).click();await expect(dialog.getByRole('alert')).toContainText('não confirmou o estado esperado');await dialog.getByRole('button',{name:'Cancelar'}).click();await panel.getByRole('button',{name:'Consultar estado'}).click();
    await confirm('Nova sessão de teste');assert.equal(writes.at(-1).sessionId,'fixture-session-1');assert.equal(state.session.id,'fixture-session-2');assert.equal(state.session.expiresAt,sessionExpiry);
    await confirm('Revogar autorização');assert.equal(writes.at(-1).sessionId,'fixture-session-2');await expect(panel).toContainText('Sessão revogada');await expect(panel.getByRole('button',{name:'Iniciar sessão de teste'})).toHaveCount(0);
    if(width<769)await back(),await select(target.name),await profile.getByRole('button',{name:/Voltar/}).click();
    await expect(page.getByRole('region',{name:'Mensagens'})).toContainText('Histórico preservado');
    await expect(page.getByRole('button',{name:'Retomar IA',exact:true})).toBeVisible();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
    assert.ok(reads.every(x=>x.numeroId===number.id&&x.unitId===unit));
    assert.ok(writes.every(x=>x.id===target.id&&x.numeroId===number.id));
    console.log('CLARA_RECEPTION_SESSION_UI',JSON.stringify({width,theme,actions:writes.map(x=>x.action),rejected:3,unitScoped:true,delayedContactSafe:true,historyPreserved:true,globalPausePreserved:true,generalAutoReply:false}));
    await context.close();
  }
  assert.deepEqual(await api('/api/contacts/'+target.id+'/messages?notas=1'),original,'original history unchanged');

  if(!failures.length){
    const cargo=(await api('/api/rede/cargos')).cargos.find(c=>c.nome==='Atendente');
    const operator=(await api('/api/rede/pessoas','POST',{nome:'Operador fixture',email:'pilot-ui-denied@fixture.test',senha:'SenhaForte123',acessos:[{tipo:'unidade',alvoId:unit,cargoId:cargo.id}]})).pessoa;
    t.legado(unit,db=>db.prepare('UPDATE contacts SET atendente_id=?,atendente_nome=?,atendente_em=? WHERE id=?').run(operator.id,operator.nome,new Date().toISOString(),target.id));
    const client=t.novoCliente();assert.equal((await client.entrar('pilot-ui-denied@fixture.test','SenhaForte123')).status,200);
    const restricted=await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900}});
    await restricted.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await restricted.addCookies(client.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}}));
    let attempts=0;await restricted.route('**/api/contacts/*/clara-reception-session*',r=>{attempts++;return r.fulfill({json:{eligible:true,authorized:false,authorizedUntil:null,canStart:false,session:null}});});
    const page=await restricted.newPage();await page.goto('/?tab=inbox');await dismissOnboarding(page);
    await page.getByRole('region',{name:'Lista de conversas'}).locator('.fio-item').filter({hasText:target.name}).click();
    await expect(page.getByRole('complementary',{name:'Perfil do contato'})).toBeVisible();
    await expect(page.getByRole('region',{name:'Recep\u00e7\u00e3o isolada da Clara'})).toHaveCount(0);
    assert.equal(attempts,0,'operator without admin permission never queries pilot');
    await restricted.close();
    const company=(await api('/api/rede')).unidadeAtual.empresaId;
    const second=(await api('/api/rede/unidades','POST',{empresaId:company,nome:'Unidade fixture segunda'})).unidade.id;
    t.legado(second,db=>db.prepare('INSERT INTO contacts(id,name,phone,wa_numero_id,created_at) VALUES (?,?,?,?,?)').run(target.id,'EVAL Outra unidade',target.phone,number.id,new Date().toISOString()));
    const scoped=await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900}});
    await scoped.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await scoped.addCookies(cookies);
    await scoped.addInitScript(({unit})=>{sessionStorage.setItem('zf-entrada','empresa');if(!sessionStorage.getItem('zf-unidade-da-aba'))sessionStorage.setItem('zf-unidade-da-aba',unit);},{unit});
    let releaseOld,oldRequested;const release=new Promise(r=>releaseOld=r),requested=new Promise(r=>oldRequested=r);const unitReads=[];
    await scoped.route('**/api/contacts/*/clara-reception-session*',async route=>{
      const actual=route.request().headers()['x-zapflow-unidade'];unitReads.push(actual);
      if(actual===unit){oldRequested();await release;try{await route.fulfill({json:{eligible:true,authorized:true,authorizedUntil:'2099-01-01T12:00:00.000Z',canStart:true,session:null}});}catch{}}
      else await route.fulfill({json:{eligible:false,authorized:false,authorizedUntil:null,canStart:false,session:null}});
    });
    const switching=await scoped.newPage();await switching.goto('/?tab=inbox');await dismissOnboarding(switching);
    await switching.getByRole('region',{name:'Lista de conversas'}).locator('.fio-item').filter({hasText:target.name}).click();await expect.poll(()=>unitReads.includes(unit)).toBe(true);
    await switching.evaluate(async(id)=>{const res=await fetch('/api/rede/unidade-atual',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({unidadeId:id})});if(!res.ok)throw Error('unit switch fixture failed');sessionStorage.setItem('zf-unidade-da-aba',id);sessionStorage.setItem('zf-entrada','empresa');},second);
    await switching.reload();await dismissOnboarding(switching);releaseOld();
    await switching.getByRole('region',{name:'Lista de conversas'}).locator('.fio-item').filter({hasText:'EVAL Outra unidade'}).click();
    await expect.poll(()=>unitReads.includes(second)).toBe(true);
    await expect(switching.getByRole('region',{name:'Recep\u00e7\u00e3o isolada da Clara'})).toHaveCount(0);
    assert.ok(unitReads.every(id=>id===unit||id===second),'explicit unit on every request');
    await scoped.close();
    console.log('CLARA_RECEPTION_SESSION_SCOPE denied operator zero requests, delayed former unit cannot display grant, explicit scoped header.');
  }

  assert.deepEqual(failures,[],'RED_CLARA_RECEPTION_SESSION_UI');
  console.log('GREEN_CLARA_RECEPTION_SESSION_UI: synthetic contract, explicit authorization/start/reset/pause/resume/revoke, conflict and false success blocked, original history and global pause preserved.');
}finally{await browser?.close();t.stop();}
