import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t = await startTestServer();
let browser;
try {
  const created = await t.api('/api/orders', {method:'POST',body:{customer_name:'EVAL PDF fictício',items:[{item_name:'Caneca fictícia',quantity:2,unit_price:20}]}});
  assert.equal(created.status,200);
  const id = created.json.order.id;
  browser = await chromium.launch(process.platform === 'win32' ? {channel:'chrome',headless:true} : {headless:true});
  const context = await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900},acceptDownloads:true});
  await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
  await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:t.base};}));
  const page = await context.newPage();
  await page.goto('/?tab=kanban',{waitUntil:'domcontentloaded'});
  await dismissOnboarding(page);
  if (!page.url().includes('tab=kanban')) await page.goto('/?tab=kanban',{waitUntil:'domcontentloaded'});
  const card = page.locator(`[data-entity-id="${id}"]`);
  const dialog = page.getByRole('dialog',{name:'Arquivos e arte do pedido'});
  await expect(card).toBeVisible();
  await expect(dialog).toHaveCount(0);
  for (const [title,suffix] of [['Abrir orçamento para impressão','quotation'],['Abrir ordem de serviço — cliente','service-order'],['Abrir ordem de serviço — interna','internal-service-order']]) {
    await card.hover();
    const path = `/api/orders/${id}/documents/${suffix}`;
    const pending = context.waitForEvent('response',{predicate:r=>new URL(r.url()).pathname===path,timeout:15000});
    pending.catch(()=>{});
    await card.getByTitle(title,{exact:true}).click();
    const response = await pending;
    assert.equal(response.status(),200);
    assert.match(response.headers()['content-type'],/application\/pdf/);
    const pdf = await context.request.get(path);
    assert.equal(pdf.status(),200);
    assert.equal((await pdf.body()).subarray(0,4).toString(),'%PDF');
    await expect(dialog).toHaveCount(0,{timeout:1500});
    for (const child of context.pages()) if (child!==page) await child.close();
    console.log('PASS PDF via botão:',suffix);
  }
  await card.click();
  await expect(dialog).toBeVisible();
  console.log('PASS: três PDFs em sequência sem abrir a ficha; clique no card preservado.');
} finally {
  await browser?.close();
  t.stop();
}