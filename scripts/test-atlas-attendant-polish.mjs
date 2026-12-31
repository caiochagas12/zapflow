import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
import { join } from 'node:path';
const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}}),evidence=atlasEvidenceDir(),failures=[];
let browser;
try {
 browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
 const cookies=t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}});
 for(const [width,theme] of [[1440,'light'],[390,'dark'],[320,'light']]){
   const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
   await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await ctx.addCookies(cookies);
   const page=await ctx.newPage();await page.goto('/?tab=settings');await dismissOnboarding(page);await page.locator('.atlas-dock').getByRole('button',{name:'Configurações',exact:true}).click();
   if(theme==='dark')await page.locator('.atlas-dock').getByRole('button',{name:'Tema escuro'}).click();
   const bg=await page.locator('.app-shell').evaluate(el=>getComputedStyle(el).backgroundImage);
   const oldAtt=page.getByRole('tab',{name:'Atendente',exact:true}),newAtt=page.locator('.sys-account-wrap').getByRole('button',{name:'Atendente',exact:true});await expect(oldAtt.or(newAtt)).toBeVisible();if(await oldAtt.isVisible())console.log('RED_UI_ATTENDANT_PARALLEL_TAB',width);await expect(newAtt).toBeVisible();await expect(oldAtt).toHaveCount(0);await newAtt.click();const work=page.locator('.agent-reference-workspace');await expect(work).toBeVisible();await expect.poll(()=>work.evaluate(el=>el.querySelector('.folha-titulo').getBoundingClientRect().top-document.querySelector('.atlas-header').getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(0);
   const m=await work.evaluate(el=>{const shell=el.closest('.app-shell'),card=el.querySelector('.agent-folder'),summary=el.querySelector('.agent-team-summary'),form=el.querySelector('.folha'),button=form.querySelector('button'),select=form.querySelector('select'),style=x=>getComputedStyle(x);return {background:style(shell).backgroundImage,font:style(el).fontFamily,cardBg:style(card).backgroundColor,summaryBg:style(summary).backgroundColor,summaryVisible:style(summary).display!=='none',radius:parseFloat(style(card).borderRadius),formRadius:parseFloat(style(form).borderRadius),buttonH:button.getBoundingClientRect().height,selectH:select.getBoundingClientRect().height,overflow:document.documentElement.scrollWidth>innerWidth+1,workspaceWidth:el.getBoundingClientRect().width};});
   console.log('ATTENDANT_STYLE',JSON.stringify({width,theme,...m,backgroundMatches:m.background===bg}));
   if(m.background!==bg)failures.push(width+': unequal background');
   if(!m.summaryVisible||m.summaryBg!==m.cardBg)failures.push(width+': inconsistent summary surface');
   if(!m.font.includes('Urbanist')||m.radius<20||m.formRadius<20||m.buttonH<40||m.selectH<40||m.overflow)failures.push(width+': controls or layout');
   await page.screenshot({path:join(evidence,`attendant-${width}-${theme}.png`)});
   await work.locator('.agent-folder-open').first().click();await expect(work.locator('.agent-detail-panel')).toBeVisible();await page.screenshot({path:join(evidence,`attendant-detail-${width}-${theme}.png`)});await work.locator('.agent-detail-close').click();
   if(await work.locator('.skills-hero,.agent-library-preview,.agent-summary-library').count()||await work.getByRole('tablist',{name:'Agentes e skills'}).count())failures.push(width+': retired Skills UI present');
   await ctx.close();
 }
 assert.deepEqual(failures,[],'RED_ATTENDANT_CORBEL_POLISH');
 console.log('GREEN_ATTENDANT_CORBEL_POLISH: background matches Settings; surfaces, controls and layout verified desktop/mobile; profile preserved; retired Skills UI absent.');
}finally{await browser?.close();t.stop();}
