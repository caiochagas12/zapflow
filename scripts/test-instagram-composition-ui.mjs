import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';
import {startTestServer} from './lib/servidor-de-teste.mjs';
import {dismissOnboarding} from './lib/e2e-onboarding.mjs';
import {atlasEvidenceDir} from './lib/atlas-evidence.mjs';
import {join} from 'node:path';

const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
const browser=await chromium.launch({headless:true});
const evidence=atlasEvidenceDir();
const ok=async(path,method='GET',body,api=t.api)=>{const r=await api(path,{method,body});assert.equal(r.status,200,r.text);return r.json};
try{
  const unit=(await ok('/api/rede')).unidadeAtual.id;
  const contact=await ok('/api/contacts','POST',{name:'EVAL WhatsApp composição',phone:'5511999029301'});
  await ok('/api/contacts/'+contact.id+'/automation','POST',{paused:true,hours:2});
  await ok('/api/contacts/'+contact.id+'/send','POST',{mode:'simulate_client',text:'Mensagem WhatsApp fictícia'});
  const createUser=async(name,scope,actions=['ver'])=>{
    const cargo=(await ok('/api/rede/cargos','POST',{nome:name,icone:'package',cor:'#2563eb',permissoes:{modulos:{conversas:actions,configuracoes:['ver']},alcance:{conversas:scope},especiais:scope==='unidade'?['ver_todas_conversas']:[],nivel:4,verValores:false}})).cargo;
    const email=name+'@fixture.test';
    const person=await ok('/api/rede/pessoas','POST',{nome:name,email,senha:'SenhaForte123',acessos:[{tipo:'unidade',alvoId:unit,cargoId:cargo.id}]});
    const api=t.novoCliente();assert.equal((await api.entrar(email,'SenhaForte123')).status,200);return {api,id:person.pessoa.id};
  };
  const own=await createUser('EVAL-ig-own','meus'),reader=await createUser('EVAL-ig-reader','unidade');
  assert.equal((await own.api('/api/instagram/status')).status,403);
  assert.equal((await reader.api('/api/instagram/status')).status,200);
  assert.equal((await reader.api('/api/instagram/connect/start',{method:'POST',body:{}})).status,403);
  const initial=await ok('/api/instagram/status');assert.equal(initial.enabled,false);
  async function open(api, tab, width, enabled=false){
    const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
    const calls=[],external=[],writes=[];
    await ctx.route('**/*',async r=>{
      const url=new URL(r.request().url());
      if(url.origin!==t.base){external.push(url.origin);return r.abort()}
      if(url.pathname.startsWith('/api/instagram/')){
        const request=r.request();calls.push({path:url.pathname,method:request.method(),unit:request.headers()['x-zapflow-unidade']});
        assert.equal(request.headers()['x-zapflow-unidade'],unit,'escopo explícito da unidade atual');
        if(request.method()!=='GET'){writes.push(url.pathname);return r.abort()}
        if(enabled){
          const now=Date.now();
          const data=url.pathname.endsWith('/status')?{enabled:true,connection:{accountId:'ig-account',username:'fixture',status:'connected',expiresAt:null}}:
            url.pathname.endsWith('/conversations')?{conversations:[{id:'ig-fixture',accountId:'ig-account',senderId:'sender-ficticio',lastInboundMs:now,lastMessageMs:now,canSend:true}]}:
            url.pathname.endsWith('/messages')?{messages:[{id:'message-fixture',direction:'inbound',body:'Mensagem Instagram fictícia',status:'received',timestampMs:now,actorId:null}]}:null;
          assert.ok(data,'nenhum endpoint inesperado no fixture');return r.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
        }
      }
      return r.continue();
    });
    await ctx.addCookies(api.cookies().split('; ').filter(Boolean).map(part=>{let i=part.indexOf('=');return{name:part.slice(0,i),value:part.slice(i+1),url:t.base}}));
    const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/?tab='+tab);await dismissOnboarding(page);
    return {ctx,page,calls,external,writes,errors};
  }
  for(const width of [1440,390]){
    const v=await open(t.api,'connections',width);
    const card=v.page.getByRole('region',{name:'Integração Instagram'});
    await expect(card).toBeVisible();await expect(card.getByRole('status')).toHaveText('Não configurado');await expect(card.getByRole('button',{name:'Conectar Instagram'})).toBeDisabled();
    await expect(v.page.locator('.atlas-integration-grid').getByRole('button',{name:/^WhatsApp /})).toBeVisible();
    assert.deepEqual(v.writes,[]);assert.deepEqual(v.external,[]);assert.deepEqual(v.errors,[]);
    await v.page.screenshot({path:join(evidence,'composition-instagram-integracoes-'+width+'.png'),fullPage:true});await v.ctx.close();
  }
  const off=await open(t.api,'inbox',1440);
  const offSwitch=off.page.getByRole('group',{name:'Canal de conversas'});
  await expect(offSwitch.getByRole('button',{name:'Instagram'})).toBeDisabled();await expect(offSwitch.getByRole('status')).toHaveText('Instagram não configurado');
  await expect(off.page.getByRole('region',{name:'Lista de conversas'})).toBeVisible();
  assert.ok(off.calls.some(x=>x.path.endsWith('/status')));assert.ok(!off.calls.some(x=>x.path.endsWith('/conversations')));assert.deepEqual(off.writes,[]);await off.ctx.close();
  for(const width of [1440,390]){
    const v=await open(t.api,'inbox',width,true),page=v.page,switcher=page.getByRole('group',{name:'Canal de conversas'});
    await expect(switcher.getByRole('button',{name:'Instagram'})).toBeEnabled();
    const list=page.getByRole('region',{name:'Lista de conversas'});await list.locator('.fio-item').filter({hasText:contact.name}).click();
    const chat=page.getByRole('region',{name:'Mensagens'});await expect(chat.getByText('Mensagem WhatsApp fictícia')).toBeVisible();
    const input=chat.locator('.composer-bar input[placeholder]');await input.fill('Rascunho WhatsApp preservado');
    await switcher.getByRole('button',{name:'Instagram'}).click();
    const ig=page.getByRole('region',{name:'Conversas Instagram'});await expect(ig).toBeVisible();await expect(list).toHaveCount(0);
    await ig.getByRole('button',{name:/sender-ficticio/}).click();await expect(ig.getByText('Mensagem Instagram fictícia')).toBeVisible();await expect(ig.getByLabel('Mensagem manual')).toBeEnabled();
    await ig.getByLabel('Mensagem manual').fill('Rascunho Instagram não enviado');
    await expect(ig.getByText('Mensagem WhatsApp fictícia')).toHaveCount(0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.deepEqual(v.writes,[]);assert.deepEqual(v.external,[]);assert.deepEqual(v.errors,[]);
    await page.screenshot({path:join(evidence,'composition-instagram-conversas-'+width+'.png'),fullPage:true});
    await switcher.getByRole('button',{name:'WhatsApp'}).click();
    await expect(ig).toHaveCount(0);await expect(chat.getByText('Mensagem WhatsApp fictícia')).toBeVisible();await expect(input).toHaveValue('Rascunho WhatsApp preservado');
    await expect(chat.getByText('Mensagem Instagram fictícia')).toHaveCount(0);
    await v.ctx.close();
  }
  const restricted=await open(own.api,'inbox',390,true);
  await expect(restricted.page.getByRole('region',{name:'Lista de conversas'})).toBeVisible();
  await expect(restricted.page.getByRole('group',{name:'Canal de conversas'})).toHaveCount(0);assert.deepEqual(restricted.calls,[]);await restricted.ctx.close();
  const read=await open(reader.api,'inbox',390,true);
  const sw=read.page.getByRole('group',{name:'Canal de conversas'});
  await expect(sw.getByRole('button',{name:'Instagram'})).toBeEnabled();await sw.getByRole('button',{name:'Instagram'}).click();
  const ig=read.page.getByRole('region',{name:'Conversas Instagram'});await ig.getByRole('button',{name:/sender-ficticio/}).click();
  await expect(ig.getByRole('status')).toHaveText('Somente leitura');await expect(ig.getByLabel('Mensagem manual')).toBeDisabled();
  assert.deepEqual(read.writes,[]);await read.ctx.close();
  await ok('/api/rede/ver-como','POST',{userId:reader.id});
  try{
    const viewed=await open(t.api,'inbox',1440,true);
    await expect(viewed.page.getByRole('region',{name:'Lista de conversas'})).toBeVisible();
    await expect(viewed.page.getByRole('group',{name:'Canal de conversas'})).toHaveCount(0);assert.deepEqual(viewed.calls,[]);await viewed.ctx.close();
  }finally{await ok('/api/rede/ver-como','DELETE')}
  console.log('PASS_INSTAGRAM_COMPOSITION_UI: disabled real, WhatsApp separado e rascunho preservado, desktop/mobile, escopo efetivo, somente leitura, ver-como, zero POST Instagram/externo');
}finally{await browser.close();t.stop()}