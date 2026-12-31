import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium,expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}}), evidence=atlasEvidenceDir(), errors=[];let browser;
const check=(ok,label,details={})=>{if(!ok)errors.push({label,...details});};
const overlap=(a,b)=>Math.min(a.x+a.width,b.x+b.width)>Math.max(a.x,b.x)&&Math.min(a.y+a.height,b.y+b.height)>Math.max(a.y,b.y);
try{
 browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
 const cookies=t.api.cookies().split('; ').filter(Boolean).map(part=>{const i=part.indexOf('=');return {name:part.slice(0,i),value:part.slice(i+1),url:t.base}});
 for(const [width,theme] of [[1440,'light'],[390,'dark']]){
  const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await ctx.addCookies(cookies);
  const page=await ctx.newPage();await page.addInitScript(({theme})=>{sessionStorage.setItem('zf-entrada','empresa');localStorage.setItem('zapflow-theme',theme);},{theme});await page.goto('/?tab=dashboard');await dismissOnboarding(page);
  await page.goto('/?tab=meetings');const status=page.locator('.ag-status-left .fin-status-dot');await expect(status).toBeVisible();
  const statusBox=await status.boundingBox(),barBox=await page.locator('.ag-status-bar').boundingBox();
  check(statusBox.x+statusBox.width<=barBox.x+barBox.width+1,'AGENDA_STATUS_CLIP',{width,statusBox,barBox});
  await page.getByRole('button',{name:'Nova reunião',exact:true}).click();const meeting=page.getByRole('dialog',{name:'Agendar reunião'});await expect(meeting).toBeVisible();await page.screenshot({path:join(evidence,`residual-agenda-modal-${width}-${theme}.png`)});await meeting.getByRole('button',{name:'Fechar',exact:true}).click();await expect(meeting).toHaveCount(0);
  await page.screenshot({path:join(evidence,`residual-agenda-${width}-${theme}.png`)});
  await page.goto('/?tab=operations');const stage=page.locator('.op-palco');await expect(stage).toBeVisible();
  const bg=await stage.evaluate(el=>getComputedStyle(el).backgroundColor);check(bg===(theme==='dark'?'rgb(26, 26, 26)':'rgb(252, 252, 251)'),'MAP_SHELL_THEME',{width,theme,bg});
  const hint=page.locator('.mapa-dica'), toolbar=page.locator('.ms-barra');await expect(toolbar).toBeVisible();await expect(hint).toBeVisible();
  check(!overlap(await hint.boundingBox(),await toolbar.boundingBox()),'MAP_HINT_OVERLAP',{width});
  const controls=await page.locator('.mapa-controles').boundingBox(), panel=await stage.boundingBox();check(controls.y+controls.height<=panel.y+panel.height+1,'MAP_CONTROLS_CLIPPED',{width,controls,panel});
  const geo=page.getByRole('textbox',{name:'CEP da empresa'});await expect(geo).toBeVisible();await expect(page.getByRole('button',{name:'Procurar',exact:true})).toBeDisabled();await page.screenshot({path:join(evidence,`residual-map-${width}-${theme}.png`),fullPage:true});
  // Existing navigation intent opens the plant after entering a unit from the map.
  await page.evaluate(()=>sessionStorage.setItem('zf-entrar-operacao','1'));
  await page.reload();await expect(page.locator('.ops-iso-svg')).toBeVisible();
  const inspector=page.getByRole('complementary',{name:'Inspetor da operação'});
  await page.locator('.ops-room-floor').filter({hasText:'S06'}).dispatchEvent('click');
  await expect(inspector.getByRole('heading',{name:'Conexões & Rastreio'})).toBeVisible();
  await expect(inspector.getByText('Integrações & Entregas')).toBeVisible();
  check(await inspector.getByRole('button',{name:/Abrir Conexões & Rastreio/}).count()===0,'DEAD_OPERATIONS_CTA',{width});
  await inspector.getByRole('button',{name:'Fechar inspetor'}).click();
  await page.locator('.ops-room-floor').filter({hasText:'S03'}).dispatchEvent('click');
  await inspector.getByRole('button',{name:/Abrir Cofre Financeiro/}).click();
  await expect(page).toHaveURL(/tab=cash/);
  await page.goto('/?tab=rede');const card=page.locator('.k-kpi').first();await expect(card).toBeVisible();const kb=await card.evaluate(el=>getComputedStyle(el).backgroundColor);check(kb===(theme==='dark'?'rgb(26, 26, 26)':'rgb(252, 252, 251)'),'KPI_LEGACY_SURFACE',{width,theme,kb});
  await page.getByRole('button',{name:'Nova pessoa',exact:true}).click();await expect(page.locator('.pg-form')).toBeVisible();await page.screenshot({path:join(evidence,`residual-pessoas-form-${width}-${theme}.png`)});await page.locator('.pg-form').getByRole('button',{name:'Cancelar',exact:true}).click();await expect(page.locator('.pg-form')).toHaveCount(0);
  await page.goto('/?tab=agents&section=consulta');await page.getByRole('button',{name:'Nichos',exact:true}).click();await expect(page.getByRole('tablist',{name:'Escolher nicho'})).toBeVisible();check(await page.getByRole('button',{name:/Abrir Rastreamento/}).count()===0,'DEAD_NICHE_CTA',{width});check(await page.getByRole('button',{name:'Rastreamento',exact:true}).count()===0,'DEAD_NICHE_CHIP',{width});await page.screenshot({path:join(evidence,`residual-nichos-${width}-${theme}.png`)});
  await page.locator('.atlas-dock').getByRole('button',{name:'Configurações',exact:true}).click();await expect(page.getByRole('tablist',{name:'Módulos do sistema'})).toBeVisible();const oldAtt=page.getByRole('tab',{name:'Atendente',exact:true}),newAtt=page.locator('.sys-account-wrap').getByRole('button',{name:'Atendente',exact:true});await expect(oldAtt.or(newAtt)).toBeVisible();if(await oldAtt.isVisible())console.log('RED_UI_ATTENDANT_PARALLEL_TAB',width);await expect(newAtt).toBeVisible();await expect(oldAtt).toHaveCount(0);await newAtt.click();await expect(page.locator('.agent-reference-workspace')).toBeVisible();await expect(page.getByRole('heading',{name:'Configurações',exact:true})).toBeVisible();
  const folder=page.locator('.agent-folder').first();if(await folder.count()){const pseudo=await folder.evaluate(el=>getComputedStyle(el,'::before').display);check(pseudo==='none','AGENT_FOLDER_LEGACY_SHAPE',{width,pseudo});}
  await page.screenshot({path:join(evidence,`residual-agentes-${width}-${theme}.png`)});
  await ctx.close();
 }
 console.log(JSON.stringify({errors,evidence},null,2));assert.equal(errors.length,0,'RED_RESIDUAL_CORBEL');
}finally{await browser?.close();t.stop()}
