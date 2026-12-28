import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t = await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try {
  const ok = async (path, method='GET', body) => {
    const response = await t.api(path,{method,body});
    assert.equal(response.status,200,response.text);
    return response.json;
  };
  const livre = await ok('/api/contacts','POST',{name:'EVAL Exclusao Livre',phone:'5511999028201'});
  const vinculado = await ok('/api/contacts','POST',{name:'EVAL Exclusao Protegida',phone:'5511999028202'});
  const order = (await ok('/api/orders','POST',{contact_id:vinculado.id,customer_name:vinculado.name,items:[{item_name:'Item ficticio',quantity:1,unit_price:25}]})).order;
  await ok('/api/contacts/'+livre.id,'PATCH',{stage:'proposta'});
  const history = async () => (await ok('/api/kanban/history?board=commercial&entityId='+livre.id)).history;
  assert.ok((await history()).length > 0);
  const contacts = () => ok('/api/contacts');

  browser = await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const context = await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900}});
  await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
  await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:t.base};}));
  const page = await context.newPage();
  let native = 0;
  const errors = [];
  page.on('dialog',async d=>{native++; await d.dismiss();});
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/?tab=customers',{waitUntil:'domcontentloaded'});
  await dismissOnboarding(page);
  const row = name => page.getByRole('row',{name:new RegExp(name)});
  const abrir = async contact => {
    await row(contact.name).click();
    await expect(page.getByRole('heading',{name:contact.name,exact:true})).toBeVisible();
  };
  const deleteButton = () => page.getByRole('button',{name:'Excluir cliente',exact:true});
  const modal = () => page.getByRole('alertdialog',{name:'Excluir cliente definitivamente?'});
  const cancelar = () => modal().getByRole('button',{name:'Cancelar',exact:true});
  const confirmar = () => modal().getByRole('button',{name:'Excluir definitivamente',exact:true});
  const confirmarAbertura = async contact => {
    await deleteButton().click();
    assert.equal(native,0,'a confirmação deve ser um modal visual, nunca o diálogo nativo do navegador');
    await expect(modal()).toBeVisible();
    await expect(modal()).toContainText(contact.name);
    await expect(modal()).toContainText('histórico de conversas');
    await expect(modal()).toContainText('não pode ser desfeita');
    await expect(cancelar()).toBeFocused();
  };
  let deletes=0;
  page.on('request',r=>{if(r.method()==='DELETE' && new URL(r.url()).pathname.startsWith('/api/contacts/')) deletes++;});

  await abrir(livre);
  await confirmarAbertura(livre);
  await page.keyboard.press('Tab');
  await expect(confirmar()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(cancelar()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(modal()).toHaveCount(0);
  await expect(deleteButton()).toBeFocused();
  await confirmarAbertura(livre);
  await cancelar().click();
  await expect(modal()).toHaveCount(0);
  await expect(deleteButton()).toBeFocused();
  assert.equal(deletes,0,'cancelar e Escape não enviam DELETE');
  assert.ok((await contacts()).some(c=>c.id===livre.id));
  assert.ok((await history()).length > 0);

  await confirmarAbertura(livre);
  let liberar, sinalizar;
  const pendente=new Promise(resolve=>{liberar=resolve;});
  const iniciado=new Promise(resolve=>{sinalizar=resolve;});
  const path='/api/contacts/'+livre.id;
  await page.route('**'+path,async r=>{
    if(r.request().method()!=='DELETE') return r.continue();
    sinalizar();
    await pendente;
    await r.continue();
  });
  const resposta=page.waitForResponse(r=>new URL(r.url()).pathname===path && r.request().method()==='DELETE');
  await confirmar().evaluate(el=>{el.click();el.click();});
  await iniciado;
  await expect(modal()).toBeVisible();
  await expect(modal().getByRole('button',{name:'Excluindo...'})).toBeDisabled();
  await expect(cancelar()).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(modal()).toBeVisible();
  assert.equal(deletes,1,'duplo clique gera apenas um DELETE');
  liberar();
  assert.equal((await resposta).status(),200);
  await expect(modal()).toHaveCount(0);
  await expect(row(livre.name)).toHaveCount(0);
  await expect(row(vinculado.name)).toBeVisible();
  assert.equal(deletes,1);
  assert.ok(!(await contacts()).some(c=>c.id===livre.id));
  assert.equal((await history()).length,0);
  await page.reload({waitUntil:'domcontentloaded'});
  await expect(row(vinculado.name)).toBeVisible();
  await expect(row(livre.name)).toHaveCount(0);

  await abrir(vinculado);
  await confirmarAbertura(vinculado);
  const conflita=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/contacts/'+vinculado.id && r.request().method()==='DELETE');
  await confirmar().click();
  assert.equal((await conflita).status(),409);
  await expect(modal()).toBeVisible();
  await expect(modal().getByRole('alert')).toContainText(/pedido/);
  await expect(confirmar()).toBeEnabled();
  await expect(cancelar()).toBeEnabled();
  await cancelar().click();
  await expect(deleteButton()).toBeFocused();
  assert.ok((await contacts()).some(c=>c.id===vinculado.id));
  assert.ok((await ok('/api/bootstrap')).orders.some(o=>o.id===order.id && o.contact_id===vinculado.id));
  await page.getByRole('button',{name:'Voltar para Clientes'}).click();
  await page.reload({waitUntil:'domcontentloaded'});
  await expect(row(vinculado.name)).toBeVisible();
  await expect(row(livre.name)).toHaveCount(0);

  await page.setViewportSize({width:390,height:844});
  await abrir(vinculado);
  await confirmarAbertura(vinculado);
  const bounds=await modal().boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x+bounds.width<=390 && bounds.y+bounds.height<=844,'modal cabe na tela do celular');
  await cancelar().click();
  await expect(deleteButton()).toBeFocused();
  assert.equal(deletes,2,'somente confirmação livre e conflito protegido executaram DELETE');
  assert.deepEqual(errors,[]);
  console.log('PASS: modal visual, foco e teclado, cancelamento, exclusão única persistida, conflito protegido e mobile.');
} finally {
  await browser?.close();
  t.stop();
}
