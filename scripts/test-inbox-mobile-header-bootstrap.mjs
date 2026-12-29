import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t=await startLegacyTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try{
  const contact=await t.api('/api/contacts',{method:'POST',body:{name:'Contato ficticio mobile',phone:'5511999028321'}});
  assert.equal(contact.status,200,contact.text);
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const context=await browser.newContext({baseURL:t.base,viewport:{width:320,height:844}});
  let releaseRede;
  const redeGate=new Promise(resolve=>{releaseRede=resolve});
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==t.base)return route.abort();
    if(url.pathname==='/api/rede')await redeGate;
    return route.continue();
  });
  await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}}));
  const page=await context.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/?tab=inbox',{waitUntil:'domcontentloaded'});
  try{await expect(page.getByText('Abrindo\u2026',{exact:true})).toBeVisible();}finally{releaseRede();}
  await dismissOnboarding(page);
  await page.getByRole('region',{name:'Lista de conversas'}).getByRole('button').filter({hasText:contact.json.name}).click();
  const chat=page.getByRole('region',{name:'Mensagens'});
  await expect(chat.locator('.conversa-cabecalho')).toBeVisible();
  await expect(chat.locator('.composer-bar')).toBeVisible();
  await expect.poll(async()=>{
    const geometry=await page.evaluate(()=>{
      const sticky=document.querySelector('.atlas-header'),header=document.querySelector('.conversa-cabecalho'),grid=document.querySelector('.prontuario-grid'),inbox=document.querySelector('.atlas-inbox');
      return {width:innerWidth,height:innerHeight,stickyBottom:sticky.getBoundingClientRect().bottom,headerTop:header.getBoundingClientRect().top,scrollMargin:getComputedStyle(grid).scrollMarginTop,headerHeightVar:getComputedStyle(inbox).getPropertyValue('--atlas-inbox-header-height'),scrollY};
    });
    console.log('INBOX_MOBILE_HEADER_GEOMETRY',JSON.stringify(geometry));
    return geometry.headerTop>=geometry.stickyBottom-1;
  },{timeout:4000,message:'RED_INBOX_MOBILE_HEADER_BOOTSTRAP: sticky header overlaps conversation after delayed network bootstrap'}).toBe(true);
  const composer=await chat.locator('.composer-bar').boundingBox();
  assert.ok(composer&&composer.y+composer.height<=846,'composer inside viewport');
  assert.deepEqual(errors,[]);
  await context.close();
  console.log('GREEN_INBOX_MOBILE_HEADER_BOOTSTRAP: delayed network bootstrap preserves mobile conversation and composer geometry.');
}finally{await browser?.close();t.stop();}
