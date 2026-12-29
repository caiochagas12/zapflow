import { join as atlasEvidenceJoin } from 'node:path';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
const atlasEvidence=atlasEvidenceDir();
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
const t=await startTestServer();const browser=await chromium.launch({headless:true});
try{
for(const [width,reduced] of [[1440,'no-preference'],[390,'no-preference'],[390,'reduce']]){
 const context=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:reduced});
 await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(part=>{const i=part.indexOf('=');return {name:part.slice(0,i),value:part.slice(i+1),url:t.base}}));
 const page=await context.newPage();await page.goto('/?tab=dashboard');await dismissOnboarding(page);await page.evaluate(()=>{localStorage.setItem('zapflow-theme','light')});await page.reload();await page.locator('.atlas-dock').waitFor();const root=page.locator('html'),dock=page.locator('.atlas-dock');await expect(root).toHaveAttribute('data-theme','light');
 let reports=[];await page.evaluate(()=>{window.__themeEvidence=[];const original=Element.prototype.animate;Element.prototype.animate=function(keyframes,options){if(options?.pseudoElement==='::view-transition-new(root)')window.__themeEvidence.push({keyframes,options});return original.call(this,keyframes,options)}});
 for(const next of ['dark','light']){
  const button=dock.getByRole('button',{name:next==='dark'?'Tema escuro':'Tema claro'});const box=await button.boundingBox();await button.click();await expect(root).toHaveAttribute('data-theme',next);await expect.poll(()=>page.evaluate(()=>localStorage.getItem('zapflow-theme'))).toBe(next);
  if(reduced==='no-preference'){await expect.poll(()=>page.evaluate(()=>window.__themeEvidence.length)).toBe(reports.length+1);reports=await page.evaluate(()=>window.__themeEvidence);assert.equal(reports.at(-1).options.duration,620);assert.equal(reports.at(-1).options.easing,'cubic-bezier(.65,0,.35,1)');const x=box.x+box.width/2,y=box.y+box.height/2;assert.ok(reports.at(-1).keyframes.clipPath[0].includes('circle(0px at '));assert.ok(Math.abs(Number(reports.at(-1).keyframes.clipPath[0].match(/at ([\d.]+)px/)[1])-x)<2);await expect(root).not.toHaveClass(/atlas-theme-transition/,{timeout:4000});}
  else {assert.equal(await page.evaluate(()=>window.__themeEvidence.length),0);assert.equal(await dock.locator('.atlas-theme-icon').evaluate(el=>getComputedStyle(el).animationName),'none');}
  await page.screenshot({path:atlasEvidenceJoin(atlasEvidence,`theme-${width}-${reduced}-${next}.png`)});
  if(next==='dark'){await page.reload();await expect(root).toHaveAttribute('data-theme','dark');await page.evaluate(()=>{window.__themeEvidence=[];const original=Element.prototype.animate;Element.prototype.animate=function(keyframes,options){if(options?.pseudoElement==='::view-transition-new(root)')window.__themeEvidence.push({keyframes,options});return original.call(this,keyframes,options)}});reports=[];}
 }
 console.log('PASS_THEME_CORBEL',width,reduced);await context.close();
}
}finally{await browser.close();t.stop()}
