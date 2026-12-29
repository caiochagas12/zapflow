import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';

const t=await startLegacyTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try{
  const failures=[],evidence=atlasEvidenceDir();browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const cookie=t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}});
  const cases=[['Esta unidade','.au-card','.au-atalhos button'],['API e chaves','.sys-keys-grid .sys-col','.sys-area-chip'],['Conta e sistema','.sys-profile-card','.sys-expand-head'],['Regras de trabalho','.rdt .cab-bloco','.rdt-num'],['Travas','.sys-guards .sys-guard-card','.sys-switch']];
  for(const [width,theme] of [[1440,'light'],[390,'dark']]){
    const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await ctx.addCookies(cookie);const page=await ctx.newPage(),writes=[],errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(['POST','PATCH','PUT','DELETE'].includes(r.method()))writes.push(new URL(r.url()).pathname)});
    await page.goto('/?tab=dashboard');await dismissOnboarding(page);const dock=page.locator('.atlas-dock');if(theme==='dark'){await dock.getByRole('button',{name:'Tema escuro'}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');}
    await dock.getByRole('button',{name:'Configurações',exact:true}).click();await expect(page.getByRole('heading',{name:'Configurações',exact:true})).toBeVisible();const tabs=page.getByRole('tablist',{name:'Módulos do sistema'});
    if(await tabs.getByRole('tab',{name:'Tema',exact:true}).count()!==0)failures.push(width+': obsolete theme tab');
    for(const [label,cardSelector,controlSelector] of cases){
      await tabs.getByRole('tab',{name:label,exact:label!=='Travas'}).click();const card=page.locator(cardSelector).first(),control=page.locator(controlSelector).first();await expect(card).toBeVisible();await expect(control).toBeVisible();
      const metrics=await card.evaluate((el,selector)=>{const c=getComputedStyle(el),control=document.querySelector(selector),k=getComputedStyle(control);return {cardRadius:parseFloat(c.borderRadius),font:c.fontFamily,padding:parseFloat(c.paddingTop),controlRadius:parseFloat(k.borderRadius),controlTransition:k.transitionProperty,controlFont:k.fontFamily,controlHeight:control.getBoundingClientRect().height};},controlSelector);
      console.log('SETTINGS_POLISH',JSON.stringify({width,theme,label,...metrics}));
      if(metrics.cardRadius<22||metrics.padding<(width===1440?22:16)||!metrics.font.includes('Urbanist')||!metrics.controlFont.includes('Urbanist')||!metrics.controlTransition.includes('background-color')||metrics.controlHeight<(label==='Travas'?24:38))failures.push(width+': '+label+' visual hierarchy and controls');
      if(label==='Esta unidade')await expect(page.getByLabel('Nome da unidade')).toBeVisible();
      if(label==='API e chaves'){await expect(page.getByRole('button',{name:'Nova chave'})).toBeVisible();const terminal=page.locator('.sys-terminal pre').first();await expect(terminal).toBeVisible();if(!(await terminal.evaluate(e=>getComputedStyle(e).fontFamily)).includes('monospace'))failures.push(width+': API code typography');if(await page.locator('.sys-section .bento-blocks').count())failures.push(width+': decorative arbitrary API blocks');}
      if(label==='Conta e sistema'){const profile=page.getByRole('button',{name:/Perfil pessoal e profissional/});await profile.click();await expect(page.getByLabel('E-mail de acesso')).toBeVisible();await expect(page.getByRole('button',{name:'Salvar perfil',exact:true})).toBeVisible();await profile.click();}
      if(label==='Regras de trabalho'){await expect(page.locator('.rdt-lista').first()).toBeVisible();}
      if(label==='Travas'){await expect(page.getByText('Pausar os robôs',{exact:true})).toBeVisible();const bars=await page.locator('.sys-guards .bento-energy-fill').evaluateAll(els=>els.map(e=>({width:e.getBoundingClientRect().width,track:e.parentElement.getBoundingClientRect().width})));console.log('SETTINGS_POLISH_ZERO_USAGE',JSON.stringify({width,bars}));if(bars.length!==2||bars.some(b=>b.width>0.5))failures.push(width+': zero usage bar incorrectly filled');const mode=page.locator('.sys-guard-card').filter({hasText:'Modo teste'});await mode.getByRole('button',{name:'Ajustar',exact:true}).click();await expect(mode.getByLabel('Números liberados (um por linha, com DDD)')).toBeVisible();await mode.getByRole('button',{name:'Fechar',exact:true}).click();}
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);await page.screenshot({path:join(evidence,`settings-polish-${width}-${label.replace(/[^a-z]/gi,'')}.png`),fullPage:true});
    }
    await tabs.getByRole('tab',{name:'Conexões',exact:true}).click();await expect(page.locator('.atlas-integrations-summary')).toBeVisible();if(await tabs.getByRole('tab',{name:'Construtor',exact:true}).count()!==0)failures.push(width+': RED_SETTINGS_CONSTRUTOR_PRESENT');const calendarTab=tabs.getByRole('tab',{name:'Calendário e campos',exact:true});if(await calendarTab.count()===0)failures.push(width+': RED_SETTINGS_CALENDAR_FIELDS_MISSING');else{await calendarTab.click();const calendar=page.locator('.atlas-calendar-fields');await expect(calendar.getByRole('heading',{name:'Semana de trabalho da empresa'})).toBeVisible();await calendar.getByRole('tab',{name:'Campos',exact:true}).click();await expect(calendar.getByRole('heading',{name:'No cliente',exact:true})).toBeVisible();}
    const next=theme==='light'?'dark':'light';await dock.getByRole('button',{name:next==='dark'?'Tema escuro':'Tema claro'}).click();await expect(page.locator('html')).toHaveAttribute('data-theme',next);await page.reload();await expect(page.locator('html')).toHaveAttribute('data-theme',next);assert.equal(await page.evaluate(()=>localStorage.getItem('zapflow-theme')),next);
    assert.deepEqual(writes,[],'view and reveal controls do not persist changes');assert.deepEqual(errors,[]);await ctx.close();
  }
  assert.deepEqual(failures,[],'RED_ATLAS_SETTINGS_POLISH');
  console.log('GREEN_ATLAS_SETTINGS_POLISH: five settings panels, truthful usage meters, no Theme tab, global theme persists, controls and unaffected tabs remain.');
}finally{await browser?.close();t.stop();}
