import { join } from 'node:path';
import assert from 'node:assert/strict';
import { chromium,expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}}), evidence=atlasEvidenceDir();let browser;
try{
 browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
 const cookies=t.api.cookies().split('; ').filter(Boolean).map(part=>{const i=part.indexOf('=');return {name:part.slice(0,i),value:part.slice(i+1),url:t.base}});
 const routes=['proposals','calendario','meetings','contratos','equipe','operations','rede','agents','workflow'];
 for(const [width,theme] of [[1440,'light'],[390,'dark']]){
  const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await ctx.addCookies(cookies);
  const page=await ctx.newPage();await page.addInitScript(({theme})=>{sessionStorage.setItem('zf-entrada','empresa');localStorage.setItem('zapflow-theme',theme);},{theme});
  await page.goto('/?tab=dashboard');await dismissOnboarding(page);
  for(const route of routes){
   await page.goto('/?tab='+route+(route==='agents'?'&section=consulta':''));await page.waitForURL(new RegExp('tab='+route+'(&|$)'));
   await page.locator('main').waitFor();
   const shell=await page.locator('.atlas-header').count();
   assert.equal(shell,1,'RED_LEGACY_SHELL '+route);
   await expect(page.locator('.sidebar-wrap')).toHaveCount(0);
   await expect(page.getByRole('navigation',{name:'Navegação do painel'})).toBeVisible();
   await expect(page.locator('main h1').first()).toBeVisible();
   await expect(page.locator('#atlas-mais')).toBeVisible();
   await page.waitForFunction(()=>!Array.from(document.querySelectorAll('main *')).some(el=>el.childElementCount===0&&/^Carregando.*(?:\.{3}|…)$/i.test(el.textContent.trim())),{timeout:15000});
   if(route==='workflow') await expect(page.locator('main .miolo-flush,main .atlas-secondary-empty').first()).toBeVisible();
   if(route==='meetings'){await expect(page.locator('.cal-active-card')).toBeVisible();assert.notEqual(await page.locator('.cal-active-card').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(79, 107, 255)');}
   if(route==='rede'){const primary=page.getByRole('button',{name:'Nova pessoa'});await expect(primary).toBeVisible();const fg=await primary.evaluate(el=>getComputedStyle(el).color);assert.notEqual(fg,'rgba(255, 255, 255, 0.08)','Contraste do botão primário');}
   if(route==='agents'){await expect(page.locator('.atlas-query-mark')).toBeVisible();assert.equal(await page.locator('.zf-hero h2 em').evaluate(el=>getComputedStyle(el).backgroundImage),'none');}
   if(route==='agents'&&width===390){await expect(page.locator('.zf-main')).toBeVisible();assert.ok((await page.locator('.zf-main').boundingBox()).width>=width-40,'Consulta mobile precisa ocupar a largura útil');}
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'overflow '+route+' '+width);
   await page.screenshot({path:join(evidence,`shell-${route}-${width}-${theme}.png`)});
   console.log('PASS_SHELL',route,width,theme);
  }
  await page.goto('/?tab=connections');await expect(page.getByRole('heading',{name:'Integrações',exact:true}).or(page.getByRole('heading',{name:'Configuração',exact:true}))).toBeVisible();if(await page.getByRole('heading',{name:'Integrações',exact:true}).isVisible())console.log('RED_UI_PROVIDER_HEADING_OLD',width);await expect(page.getByRole('heading',{name:'Configuração',exact:true})).toBeVisible();await page.locator('.atlas-dock').getByRole('button',{name:'Configurações',exact:true}).click();await expect(page.getByRole('heading',{name:'Configurações',exact:true})).toBeVisible();
  await page.goto('/?tab=rede');await expect(page.getByRole('heading',{name:'Equipe',exact:true})).toBeVisible();await page.locator('#atlas-mais').click();const people=page.locator('#atlas-menu').getByRole('button',{name:'Pessoas e cargos',exact:true});if(await people.getAttribute('aria-expanded')!=='true')await people.click();await expect(page.locator('#atlas-menu').getByRole('button',{name:'Cargos',exact:true})).toBeVisible();await page.keyboard.press('Escape');
  await ctx.close();
 }
}finally{await browser?.close();t.stop()}
