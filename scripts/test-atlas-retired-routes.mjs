import assert from 'node:assert/strict';
import { chromium,expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});let browser;
try{
 browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
 const cookie=t.api.cookies().split('; ').filter(Boolean).map(part=>{const i=part.indexOf('=');return {name:part.slice(0,i),value:part.slice(i+1),url:t.base}});
 const retired=['Início','Processos','Rastreamento','Chat da equipe','Gestão'];
 for(const width of [1440,390]){
  const context=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
  await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await context.addCookies(cookie);
  const page=await context.newPage();await page.addInitScript(()=>sessionStorage.setItem('zf-entrada','empresa'));
  await page.goto('/?tab=dashboard');await dismissOnboarding(page);await page.locator('.atlas-tabs').waitFor();
  await page.locator('#atlas-mais').click();const menu=page.locator('#atlas-menu');
  const names=await menu.locator('button').filter({visible:true}).evaluateAll(els=>els.map(el=>el.textContent.trim()));
  for(const name of retired) assert.ok(!names.includes(name),'RED_RETIRED_NAV '+name);
  await expect(page.getByRole('button',{name:'Início operacional',exact:true})).toHaveCount(0);
  for(const name of ['Integrações','Orçamentos','Calendário','Contratos','Calendário e mural']) await expect(menu.getByRole('button',{name,exact:true})).toBeVisible();
  await page.keyboard.press('Escape');
  for(const route of ['mesa','processos','tracking','chat','gestao']){
   await page.goto('/?tab='+route);await page.waitForURL(/tab=dashboard|tab=kanban/);await expect(page.getByRole('navigation',{name:'Navegação do painel'})).toBeVisible();
   assert.ok(!new URL(page.url()).searchParams.get('tab')?.includes(route)||route==='chat');
  }
  await context.close();console.log('PASS_RETIRED_NAV',width);
 }
}finally{await browser?.close();t.stop()}
