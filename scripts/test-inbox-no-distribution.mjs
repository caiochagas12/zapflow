import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t = await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try {
  const api = async (url, method='GET', body) => {
    const response = await t.api(url,{method,body});
    assert.equal(response.status,200,response.text);
    return response.json;
  };
  const contato = await api('/api/contacts','POST',{name:'EVAL Inbox sem distribuição',phone:'5511999028401'});
  await api('/api/contacts/'+contato.id+'/automation','POST',{paused:true,hours:2});
  const settings = await api('/api/settings/auto-reply');
  await api('/api/settings/auto-reply','POST',{...settings,followup:{text:'Olá {nome}, podemos continuar?'}});
  const initialMessages = (await api('/api/contacts/'+contato.id+'/messages')).length;
  const cookies = t.api.cookies().split('; ').filter(Boolean).map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:t.base};});
  browser = await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const artifactDir = process.env.ZAPFLOW_EVAL_ARTIFACT_DIR;
  const unwanted = [];
  for(const viewport of [{width:1440,height:900},{width:390,height:844}]) {
    const context = await browser.newContext({baseURL:t.base,viewport});
    await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await context.addCookies(cookies);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>{
      const path = new URL(request.url()).pathname;
      if(/^\/api\/conversas\/(central|distribuicao|encerramento|setores|presenca)(\/|$)/.test(path) || /\/api\/conversas\/[^/]+\/atendimento$/.test(path)) unwanted.push(path);
      if(request.method()==='POST' && (/\/pix$/.test(path) || path==='/api/proposals/generate')) unwanted.push(path);
    });
    await page.goto('/?tab=inbox',{waitUntil:'domcontentloaded'});
    await dismissOnboarding(page);
    const list = page.getByRole('region',{name:'Lista de conversas'});
    const row = list.getByRole('button').filter({hasText:contato.name});
    await expect(row).toBeVisible();
    await expect(list.getByRole('button',{name:'Adicionar contato'})).toBeVisible();
    await expect(list.getByRole('button',{name:'Respostas automáticas'})).toBeVisible();
    const config = list.getByRole('button',{name:'Configurar atendimento'});
    await config.waitFor({state:'visible',timeout:2500}).catch(error=>{if(error.name!=='TimeoutError') throw error;});
    if(await config.isVisible()) {
      await config.click();
      const modal = page.getByRole('dialog',{name:'Setores do atendimento'});
      await expect(modal).toBeVisible();
      await expect(modal.getByRole('switch',{name:'Distribuição automática'})).toBeVisible();
      await expect(modal.getByRole('switch',{name:'Mensagem de encerramento'})).toBeVisible();
      await expect(modal.getByRole('button',{name:'Novo setor',exact:true})).toBeVisible();
      if(artifactDir) await page.screenshot({path:join(artifactDir,'inbox-distribuicao-anterior.png')});
      assert.fail('RED_INBOX_DISTRIBUTION_UI: a chave de fenda abriu setores e distribuição, o modal contém distribuição automática, mensagem de encerramento e criação de setor');
    }
    await expect(config).toHaveCount(0);
    await expect(list.getByRole('button',{name:/Disponível para atendimento|Ausente do atendimento/})).toHaveCount(0);
    await expect(page.getByRole('dialog',{name:'Setores do atendimento'})).toHaveCount(0);
    await expect(page.getByRole('switch',{name:'Distribuição automática'})).toHaveCount(0);
    await row.click();
    const chat = page.getByRole('region',{name:'Mensagens'});
    const profile = page.getByRole('complementary',{name:'Perfil do contato'});
    await expect(chat.locator('.composer-bar')).toBeVisible();
    await expect(chat.getByRole('button',{name:'Retomar IA'})).toBeVisible();
    await expect(chat.getByRole('status')).toBeVisible();
    if(artifactDir) await page.screenshot({path:join(artifactDir,`inbox-sem-distribuicao-${viewport.width}.png`)});
    if(viewport.width===390) await chat.getByRole('button',{name:'Mostrar dados do cliente'}).click();
    await expect(profile.getByText(contato.name,{exact:true})).toBeVisible();
    await expect(profile.getByRole('button',{name:'Cobrar Pix'})).toBeVisible();
    await expect(profile.getByRole('button',{name:'Gerar proposta'})).toBeVisible();
    await expect(profile.getByRole('button',{name:'Alterar etapa'})).toBeVisible();
    await expect(profile.getByRole('button',{name:'Ações do atendimento'})).toHaveCount(0);
    for(const label of ['Assumir','Devolver à fila','Finalizar','Reabrir']) await expect(profile.getByRole('button',{name:label,exact:true})).toHaveCount(0);
    await expect(profile.getByRole('combobox',{name:'Transferir conversa'})).toHaveCount(0);
    await expect(profile.getByRole('combobox',{name:'Setor da conversa'})).toHaveCount(0);
    await expect(profile.getByRole('button',{name:'Follow-up',exact:true})).toBeVisible();
    if(artifactDir) await page.screenshot({path:join(artifactDir,`ficha-sem-distribuicao-${viewport.width}.png`)});
    await profile.getByRole('button',{name:'Follow-up',exact:true}).click();
    await expect(chat.locator('.composer-bar input[placeholder]')).toHaveValue('Olá EVAL, podemos continuar?');
    assert.equal((await api('/api/contacts/'+contato.id+'/messages')).length,initialMessages,'rascunho não envia');
    assert.deepEqual(errors,[]);
    await context.close();
  }
  assert.deepEqual(unwanted,[],'inbox não consulta ou altera distribuição, presença, encerramento, setores, atribuição, pagamentos ou propostas sem ação');
  console.log('PASS: chave/modal de distribuição ausentes, sem chamadas de gestão, perfil e ações comerciais preservados em desktop e celular.');
} finally {
  await browser?.close();
  t.stop();
}
