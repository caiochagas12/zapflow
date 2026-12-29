import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t = await startLegacyTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try {
  const api = async (url, method='GET', body) => {
    const response = await t.api(url,{method,body});
    assert.equal(response.status,200,response.text);
    return response.json;
  };
  const contato = await api('/api/contacts','POST',{name:'EVAL Cabeçalho Inbox',phone:'5511999028301'});
  const unidade=(await api('/api/rede')).unidadeAtual.id,owner=(await api('/api/auth/status')).user;
  t.legado(unidade,db=>db.prepare('UPDATE contacts SET atendente_id=?,atendente_nome=?,atendente_em=? WHERE id=?').run(owner.id,owner.name,new Date().toISOString(),contato.id));
  await api('/api/contacts/'+contato.id+'/automation','POST',{paused:true,hours:2});
  const settings = await api('/api/settings/auto-reply');
  await api('/api/settings/auto-reply','POST',{...settings,followup:{text:'Olá {nome}, podemos continuar?'}});
  const cookies = t.api.cookies().split('; ').filter(Boolean).map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:t.base};});
  browser = await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const artifactDir = atlasEvidenceDir();
  const efeitosNaoSolicitados = [];
  const abrir = async viewport => {
    const context = await browser.newContext({baseURL:t.base,viewport});
    await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await context.addCookies(cookies);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>{
      const path = new URL(request.url()).pathname;
      if(request.method()==='POST' && (/\/(atendimento|pix|automation)$/.test(path) || path==='/api/kanban/move' || path==='/api/proposals/generate')) efeitosNaoSolicitados.push(path);
    });
    await page.goto('/?tab=inbox',{waitUntil:'domcontentloaded'});
    await dismissOnboarding(page);
    const list = page.getByRole('region',{name:'Lista de conversas'});
    const open = () => list.getByRole('button').filter({hasText:contato.name}).click();
    await open();
    const chat = page.getByRole('region',{name:'Mensagens'});
    const header = chat.locator('.conversa-cabecalho');
    const profile = page.getByRole('complementary',{name:'Perfil do contato'});
    await expect(chat.locator('.composer-bar')).toBeVisible();
    await expect(header.getByRole('status')).toBeVisible();
    await expect(header.locator('.atlas-conversation-identity')).toContainText(contato.name);
    if(viewport.width<=768){
      await expect.poll(async()=>{const top=await header.boundingBox(),sticky=await page.locator('.atlas-header').boundingBox();return top && sticky ? top.y >= sticky.y+sticky.height-1:false;},{timeout:4000}).toBe(true);
      assert.match(await page.locator('.atlas-header').evaluate(el=>getComputedStyle(el).backgroundColor), /^rgb\(/);const c=await chat.locator('.composer-bar').boundingBox();assert.ok(c&&c.y+c.height<=viewport.height+2,'composer dentro viewport');
    }else{
      const l=await list.boundingBox(), c=await chat.boundingBox(),p=await profile.boundingBox();assert.ok(l&&c&&p&&l.x<c.x&&c.x<p.x,'três painéis lado a lado');
    }

    return {context,page,list,open,chat,header,profile,errors};
  };
  const desktop = await abrir({width:1440,height:900});
  const {context,page,chat,header,profile} = desktop;
  if(artifactDir) await page.screenshot({path:join(artifactDir,'inbox-header-desktop.png')});
  const controls = ['Mover p/ Fechado','Assumir','Devolver à fila','Finalizar','Reabrir','Pix','Follow-up','Proposta'];
  const present = [];
  for(const label of controls) if(await header.getByRole('button',{name:label,exact:true}).count()) present.push(label);
  if(await header.getByRole('combobox',{name:'Transferir conversa'}).count()) present.push('Transferir conversa');
  if(await header.getByRole('combobox',{name:'Setor da conversa'}).count()) present.push('Setor da conversa');
  if(await header.getByText('Novo',{exact:true}).count()) present.push('Novo');
  if(await header.getByText('Com você',{exact:true}).count()) present.push('Com você');
  assert.deepEqual(present,[],'RED_INBOX_HEADER_ACTIONS: os controles comerciais e de atendimento não pertencem ao cabeçalho da conversa');
  await expect(header.getByRole('button',{name:'Retomar IA'})).toBeVisible();
  await expect(profile.getByText(contato.name,{exact:true})).toBeVisible();
  await header.getByRole('button',{name:'Esconder dados do cliente'}).click();
  await expect(profile).toBeHidden();
  await header.getByRole('button',{name:'Mostrar dados do cliente'}).click();
  await expect(profile).toBeVisible();
  await expect(profile.getByRole('button',{name:'Gerar proposta',exact:true})).toBeVisible();
  await profile.getByRole('button',{name:'Alterar etapa'}).click();
  await expect(profile.locator('.gaveta-corpo select').first()).toBeVisible();
  await profile.getByRole('button',{name:'Alterar etapa'}).click();
  await expect(profile.getByRole('button',{name:'Ações do atendimento'})).toHaveCount(0);
  await expect(profile.getByRole('combobox',{name:'Transferir conversa'})).toHaveCount(0);
  await expect(profile.getByRole('combobox',{name:'Setor da conversa'})).toHaveCount(0);
  for(const label of ['Assumir','Devolver à fila','Finalizar','Reabrir']) await expect(profile.getByRole('button',{name:label,exact:true})).toHaveCount(0);
  await expect(profile.getByRole('button',{name:'Follow-up',exact:true})).toBeVisible();
  await profile.getByRole('button',{name:'Cobrar Pix'}).click();
  await expect(chat.getByRole('button',{name:'Gerar Pix'})).toBeVisible();
  await profile.getByRole('button',{name:'Cobrar Pix'}).click();
  const mens = '/api/contacts/'+contato.id+'/messages';
  const before = (await api(mens)).length;
  await profile.getByRole('button',{name:'Follow-up',exact:true}).click();
  const input = chat.locator('.composer-bar input[placeholder]');
  await expect(input).toHaveValue('Olá EVAL, podemos continuar?');
  await expect(input).toBeFocused();
  assert.equal((await api(mens)).length,before,'rascunho não envia');
  await input.fill('');
  await chat.getByRole('button',{name:'Simular cliente',exact:true}).click();
  const msg = 'Mensagem sintética de regressão do cabeçalho';
  await input.fill(msg);
  const envio = page.waitForResponse(r=>new URL(r.url()).pathname==='/api/contacts/'+contato.id+'/send' && r.request().method()==='POST');
  await chat.getByRole('button',{name:'Enviar mensagem',exact:true}).click();
  assert.equal((await envio).ok(),true);
  await expect(chat.getByText(msg)).toBeVisible();
  await page.reload({waitUntil:'domcontentloaded'});
  await desktop.open();
  await expect(chat.getByText(msg)).toBeVisible();
  assert.equal((await api(mens)).filter(m=>m.body===msg && m.sender==='client').length,1);
  await chat.getByRole('button',{name:'Nota interna',exact:true}).click();await input.fill('Nota fictícia não enviada');await chat.getByRole('button',{name:'Salvar nota interna'}).click();await expect(chat.getByRole('note').filter({hasText:'Nota fictícia não enviada'})).toBeVisible();
  await page.locator('.atlas-dock').getByRole('button',{name:'Tema escuro'}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');await expect(page.locator('html')).not.toHaveClass(/atlas-theme-transition/,{timeout:4000});if(artifactDir)await page.screenshot({path:join(artifactDir,'inbox-corbel-dark.png')});
  await page.locator('.atlas-dock').getByRole('button',{name:'Tema claro'}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','light');await expect(page.locator('html')).not.toHaveClass(/atlas-theme-transition/,{timeout:4000});if(artifactDir)await page.screenshot({path:join(artifactDir,'inbox-corbel-light.png')});
  assert.deepEqual(desktop.errors,[]);

  await context.close();

  for(const width of [1024,768,390,320]) {
    const mobile = await abrir({width,height:844});
    await expect(mobile.chat.getByText(msg)).toBeVisible();
    if(artifactDir) await mobile.page.screenshot({path:join(artifactDir,`inbox-header-${width}.png`)});
    assert.equal(await mobile.header.getByRole('button',{name:'Mover p/ Fechado'}).count(),0);
    assert.equal(await mobile.header.getByRole('button',{name:'Follow-up',exact:true}).count(),0);
    if(width<=768) {
      const mostrar = mobile.header.getByRole('button',{name:'Mostrar dados do cliente'});
      await expect(mostrar).toBeVisible();
      await mostrar.focus();
      await mobile.page.keyboard.press('Enter');
      await expect(mobile.profile.getByText(contato.name,{exact:true})).toBeVisible();
      await expect(mobile.chat).toBeHidden();
      const voltar = mobile.profile.getByRole('button',{name:'Voltar à conversa'});
      await expect(voltar).toBeFocused();
      await expect(mobile.profile.getByRole('button',{name:'Ações do atendimento'})).toHaveCount(0);
      await expect(mobile.profile.getByRole('button',{name:'Follow-up',exact:true})).toBeVisible();
      if(artifactDir) await mobile.page.screenshot({path:join(artifactDir,`inbox-profile-${width}.png`)});
      await voltar.click();
      await expect(mobile.chat).toBeVisible();
      await expect(mostrar).toBeFocused();
      await mostrar.click();
      await mobile.profile.getByRole('button',{name:'Cobrar Pix'}).click();
      await expect(mobile.chat.getByRole('button',{name:'Gerar Pix'})).toBeVisible();
      await mostrar.click();
      const followup = mobile.profile.getByRole('button',{name:'Follow-up',exact:true});
      await expect(followup).toBeVisible();
      await followup.click();
      await expect(mobile.chat.locator('.composer-bar input[placeholder]')).toHaveValue('Olá EVAL, podemos continuar?');
      await expect(mobile.chat.locator('.composer-bar input[placeholder]')).toBeFocused();
      await mobile.chat.getByRole('button',{name:'Conversas'}).click();
      await expect(mobile.list).toBeVisible();
      await mobile.open();
      await expect(mobile.chat.locator('.composer-bar')).toBeVisible();
    }
    const overflow = await mobile.page.evaluate(()=>document.documentElement.scrollWidth > innerWidth+1);
    assert.equal(overflow,false,`overflow horizontal da página em ${width}px`);
    assert.deepEqual(mobile.errors,[]);
    await mobile.context.close();
  }
  const end = (await api(mens)).filter(m=>m.body===msg && m.sender==='client');
  assert.equal(end.length,1);
  assert.deepEqual(efeitosNaoSolicitados,[],'abrir controles não dispara transferência, pagamento, proposta, etapa ou retomada');
  console.log('PASS: cabeçalho limpo, ficha e ações preservadas, rascunho sem envio, conversa persistida e navegação responsiva.');
} finally {
  await browser?.close();
  t.stop();
}
