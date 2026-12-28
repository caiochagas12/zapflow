import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import path from 'node:path';
import { existsSync } from 'node:fs';

const base=process.env.ZAPFLOW_CLARA_PIX_E2E_URL;
if(process.env.ZAPFLOW_CLARA_PIX_E2E_FIXTURE !== '1' || base !== 'http://127.0.0.1:4197') throw new Error('Use somente o servidor local descartável do EVAL na porta 4197.');
const out=process.env.ZAPFLOW_CLARA_PIX_E2E_OUT;
const browser=await chromium.launch({...(existsSync('/.dockerenv')?{}:{channel:'chrome'}),headless:true});
try {
  const ctx=await browser.newContext({baseURL:base,viewport:{width:1440,height:900},extraHTTPHeaders:{Origin:base}});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  assert.ok((await ctx.request.post('/api/auth/login',{data:{email:'owner@fixture.test',password:'FixturePass123!'}})).ok());
  assert.ok((await ctx.request.post('/api/rede/unidade-atual',{data:{unidadeId:'uni_clara_fixture'}})).ok());
  const headers={'x-zapflow-unidade':'uni_clara_fixture'};
  const boot=await ctx.request.get('/api/bootstrap',{headers});
  assert.ok(boot.ok());
  const order=(await boot.json()).orders.find(o=>o.customer_name==='EVAL Desabilitado depois' && o.customer_origin==='Homologação Clara');
  assert.ok(order,'Fixture Pix de teste não encontrada.');
  const financial=()=>ctx.request.get('/api/orders/'+order.id+'/financial',{headers}).then(r=>r.json());
  const initial=await financial();
  assert.equal(initial.claraPix?.provider,'simulated');
  assert.equal(initial.claraPix.status,'pending');
  assert.equal(initial.depositOutstandingCents,13750);
  await ctx.addInitScript(()=>{sessionStorage.setItem('zf-unidade-da-aba','uni_clara_fixture');sessionStorage.setItem('zf-entrada','empresa');});
  const page=await ctx.newPage();
  await page.goto('/?tab=pedidos',{waitUntil:'domcontentloaded'});
  const dismiss=page.locator('.nv').getByRole('button',{name:'Pular',exact:true}).first();
  try{await dismiss.waitFor({state:'visible',timeout:6000});await dismiss.click();await page.locator('.nv').waitFor({state:'hidden',timeout:10000});}catch(e){if(e.name!=='TimeoutError')throw e;}
  await expect(page.locator('.nv')).toBeHidden({timeout:15000});
  const row=page.locator('section[aria-label="Lista de pedidos"] tbody tr').filter({hasText:order.id});
  await expect(row).toBeVisible({timeout:15000});
  await row.getByRole('button',{name:'Abrir',exact:true}).click();
  const sheet=page.getByRole('dialog',{name:'Arquivos e arte do pedido'});
  await expect(sheet).toBeVisible({timeout:10000});
  await sheet.getByRole('tab',{name:'Financeiro',exact:true}).click();
  const pay=sheet.getByRole('button',{name:'Simular recebimento do sinal',exact:true});
  await expect(pay).toBeVisible({timeout:12000});
  await expect(sheet.getByText('Cobrança simulada pendente:',{exact:false})).toContainText('137,50');
  if(out)await page.screenshot({path:path.join(out,'01-pix-sinal-pendente.png')});
  await pay.click();
  await expect(sheet.getByText('Sinal confirmado na simulação:',{exact:false})).toContainText('137,50');
  await expect(pay).toBeHidden();
  const verified=await financial();
  assert.equal(verified.receivedCents,13750);
  assert.equal(verified.depositOutstandingCents,0);
  assert.equal(verified.outstandingCents,13750);
  if(out)await page.screenshot({path:path.join(out,'02-pix-sinal-confirmado.png')});
  await sheet.getByRole('button',{name:'Fechar',exact:true}).click();
  await page.getByRole('button',{name:/^Avisos(?::|$)/}).click();
  const notice=page.getByRole('dialog',{name:'Avisos'}).locator('.sino-item').filter({hasText:order.id});
  await expect(notice).toBeVisible({timeout:12000});
  await expect(notice).toContainText('Sinal recebido');
  if(out)await page.screenshot({path:path.join(out,'03-pix-aviso-comerciante.png')});
  console.log('PASS Chromium: sinal pendente, botão simulado, sinal confirmado, saldo de R$ 137,50 e aviso do comerciante.');
} finally {await browser.close();}

