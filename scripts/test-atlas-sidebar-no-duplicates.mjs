import { join as atlasEvidenceJoin } from 'node:path';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
const atlasEvidence=atlasEvidenceDir();
import assert from 'node:assert/strict';import {chromium,expect} from '@playwright/test';import {startTestServer} from './lib/servidor-de-teste.mjs';import {dismissOnboarding} from './lib/e2e-onboarding.mjs';
const t=await startTestServer();const browser=await chromium.launch({headless:true});
try{
 for(const width of [1440,390]){
  const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await ctx.addCookies(t.api.cookies().split('; ').filter(Boolean).map(part=>{const i=part.indexOf('=');return {name:part.slice(0,i),value:part.slice(i+1),url:t.base}}));const page=await ctx.newPage();await page.goto('/?tab=dashboard');await dismissOnboarding(page);await page.locator('.atlas-tabs').waitFor();
  const more=page.locator('#atlas-mais'),sidebar=page.locator('#atlas-menu');await more.click();await expect(more).toHaveAttribute('aria-expanded','true');await expect(sidebar).toBeVisible();const nav=sidebar.getByRole('navigation',{name:'Menu principal'});for(const label of ['Clientes','Pedidos','Catálogo','Financeiro','Conversas','Produção'])assert.equal(await nav.getByRole('button',{name:label,exact:true}).count(),0,label+' duplicado');await expect(nav.getByRole('button',{name:'Orçamentos'})).toBeVisible();await expect(nav.getByRole('button',{name:/Agenda/}).first()).toBeVisible();await page.screenshot({path:atlasEvidenceJoin(atlasEvidence,`mais-sidebar-${width}.png`)});
  await page.keyboard.press('Escape');await expect(more).toHaveAttribute('aria-expanded','false');await expect(more).toBeFocused();await more.click();await page.mouse.click(5,Math.min(895,(await sidebar.boundingBox()).y+(await sidebar.boundingBox()).height+5));await expect(more).toHaveAttribute('aria-expanded','false');
  await more.click();await nav.getByRole('button',{name:'Orçamentos'}).click();await expect(page).toHaveURL(/tab=proposals/);const oldSidebar=page.locator('.sidebar-wrap');if(width===390)await page.getByRole('button',{name:'Abrir menu'}).click();await expect(oldSidebar.getByRole('button',{name:/Clientes/}).first()).toBeVisible();console.log('PASS_MAIS_SIDEBAR',width);await ctx.close();
 }
}finally{await browser.close();t.stop()}
