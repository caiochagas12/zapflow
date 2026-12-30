import { join } from 'node:path';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
const evidence=atlasEvidenceDir(), t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try {
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  for(const [width,theme] of [[1440,'light'],[1440,'dark'],[390,'light'],[320,'dark']]){
    const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await ctx.addCookies(t.api.cookies().split('; ').filter(Boolean).map(part=>{const i=part.indexOf('=');return {name:part.slice(0,i),value:part.slice(i+1),url:t.base}}));
    const page=await ctx.newPage();
    await page.addInitScript(({theme})=>{localStorage.setItem('zapflow-theme',theme);sessionStorage.setItem('zf-entrada','empresa');},{theme});
    await page.goto('/?tab=dashboard');await dismissOnboarding(page);await page.locator('.atlas-tabs').waitFor();
    const more=page.locator('#atlas-mais'), pop=page.locator('#atlas-menu');
    await more.click();await expect(more).toHaveAttribute('aria-expanded','true');await expect(pop).toBeVisible();
    const geometry=await pop.evaluate(el=>{const b=el.getBoundingClientRect(), a=document.getElementById('atlas-mais').getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height,right:b.right,bottom:b.bottom,ax:a.x,ar:a.right,ab:a.bottom,viewport:innerWidth,height:innerHeight,sidebar:el.classList.contains('sidebar-wrap'),mainInert:document.querySelector('main').inert}});
    assert.ok(!geometry.sidebar&&geometry.y>=geometry.ab-1&&geometry.x>=-1&&geometry.right<=width+1&&geometry.bottom<=geometry.height+1&&geometry.w<=350&&!geometry.mainInert,'RED_MORE_POPOVER '+JSON.stringify(geometry));
    const nav=pop.getByRole('navigation',{name:'Menu principal'});
    for(const label of ['Dashboard','Painel da unidade','Clientes','Pedidos','Catálogo','Financeiro','Conversas','Produção']) await expect(nav.getByRole('button',{name:label,exact:true})).toHaveCount(0);
    await expect(nav.getByRole('button',{name:'Orçamentos'})).toBeVisible();await expect(nav.getByRole('button',{name:/Agenda/}).first()).toBeVisible();
    await page.screenshot({path:join(evidence,`mais-popover-${width}-${theme}.png`)});
    await page.keyboard.press('Escape');await expect(more).toHaveAttribute('aria-expanded','false');await expect(more).toBeFocused();
    await more.click();await page.mouse.click(5,Math.min(890,geometry.bottom+6));await expect(more).toHaveAttribute('aria-expanded','false');
    await more.click();await nav.getByRole('button',{name:'Orçamentos'}).click();await expect(page).toHaveURL(/tab=proposals/);
    console.log('PASS_MORE_POPOVER',width,theme,JSON.stringify(geometry));await ctx.close();
  }
}finally{await browser?.close();t.stop()}
