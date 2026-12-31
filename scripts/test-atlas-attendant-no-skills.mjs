import assert from 'node:assert/strict';
import { chromium,expect } from '@playwright/test';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
import { join } from 'node:path';
const t=await startLegacyTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}}),evidence=atlasEvidenceDir(),failures=[];
let browser;
try{
 const ok=async(path,method='GET',body)=>{const r=await t.api(path,{method,body});assert.ok(r.status<300,r.text);return r.json;};
 const unit=(await ok('/api/rede')).unidadeAtual.id;
 const skill={id:'fixture-retained-skill',name:'Fixture retained skill',category:'Fixture',description:'Synthetic stored skill',instructions:'Synthetic instructions'};
 t.legado(unit,(_db,setSetting)=>setSetting('agent_skills_imported',[skill]));
 const before=await ok('/api/bootstrap'),id=before.agentRouting.primaryAgentId;
 assert.ok(id);await ok('/api/agents/'+id,'PUT',{skills:[skill.id]});
 const persisted=await ok('/api/bootstrap');assert.ok(persisted.importedAgentSkills.some(x=>x.id===skill.id));assert.deepEqual(persisted.agents.find(a=>a.id===id).skills,[skill.id]);
 browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
 const cookie=t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}});
 for(const [width,theme] of [[1440,'light'],[390,'dark'],[320,'light']]){
   const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await ctx.addCookies(cookie);
   const page=await ctx.newPage(),writes=[];page.on('request',r=>{if(/\/api\/(agents|agent-skills)/.test(new URL(r.url()).pathname)&&r.method()!=='GET')writes.push(r.method());});
   await page.goto('/?tab=settings&section=atendente');await dismissOnboarding(page);
   if(theme==='dark')await page.locator('.atlas-dock').getByRole('button',{name:'Tema escuro'}).click();
   const w=page.locator('.agent-reference-workspace');await expect(w).toBeVisible();await expect(w.getByRole('combobox',{name:'Atendente principal'})).toBeVisible();await expect(w.getByRole('button',{name:'Selecionar atendente'})).toBeVisible();
   const m=await w.evaluate(el=>{const card=el.querySelector('.folha'),tabs=document.querySelector('.sys-toolbar'),rect=card.getBoundingClientRect(),tab=tabs.getBoundingClientRect();return {subpill:!!el.querySelector('[aria-label="Agentes e skills"]'),library:!!el.querySelector('.agent-library-preview'),explore:!!el.querySelector('.agent-summary-library'),skillsText:/skills/i.test(el.innerText),gap:rect.top-tab.bottom,overflow:document.documentElement.scrollWidth>innerWidth+1};});
   console.log('ATTENDANT_NO_SKILLS',JSON.stringify({width,theme,...m}));
   if(m.subpill||m.library||m.explore||m.skillsText)failures.push(width+': skills UI still exposed');
   if(m.gap<12||m.overflow)failures.push(width+': spacing or overflow');
   await page.screenshot({path:join(evidence,`no-skills-${width}.png`)});
   await w.locator('.agent-folder-open').first().click();const d=w.locator('.agent-detail-panel');await expect(d).toBeVisible();await expect(d.getByRole('button',{name:'Editar perfil'})).toBeVisible();
   if(await d.locator('.agent-detail-skills,.agent-detail-actions').count()||/skills/i.test(await d.innerText()))failures.push(width+': profile still exposes skills');
   await page.screenshot({path:join(evidence,`no-skills-profile-${width}.png`)});await d.locator('.agent-detail-close').click();
   assert.deepEqual(writes,[],'navigation must not mutate skills or agents');
   await page.goto('/?tab=agents&section=skills');await expect(w).toBeVisible();
   if(new URL(page.url()).searchParams.get('section')==='atendente')console.log('RED_UI_LEGACY_ATTENDANT_ALIAS',width);
   if(await page.locator('.skills-hero').count()||new URL(page.url()).searchParams.get('tab')!=='settings'||new URL(page.url()).searchParams.get('section')!=='configuracoes')failures.push(width+': legacy skills route exposed');
   await ctx.close();
 }
 const after=await ok('/api/bootstrap');assert.ok(after.importedAgentSkills.some(x=>x.id===skill.id));assert.deepEqual(after.agents.find(a=>a.id===id).skills,[skill.id]);
 assert.deepEqual(failures,[],'RED_ATTENDANT_SKILLS_EXPOSED');
 console.log('GREEN_ATTENDANT_NO_SKILLS_UI: no library, subpill or profile assignment controls; retained skill and agent assignment unchanged; legacy route redirects.');
}finally{await browser?.close();t.stop();}
