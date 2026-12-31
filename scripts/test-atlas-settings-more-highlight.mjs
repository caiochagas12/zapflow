import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';

const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try{
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const cookie=t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}});
  const evidence=atlasEvidenceDir(),failures=[];
  for(const [width,theme] of [[1440,'light'],[390,'dark']]){
    const context=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await context.addCookies(cookie);
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/?tab=dashboard');await dismissOnboarding(page);
    const nav=page.getByRole('navigation',{name:'Navegação do painel'}),gear=page.locator('.atlas-dock').getByRole('button',{name:'Configurações',exact:true}),more=nav.getByRole('button',{name:'Mais',exact:true});
    if(theme==='dark'){await page.locator('.atlas-dock').getByRole('button',{name:'Tema escuro'}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');}
    const measure=async(label,expected)=>{
      const got=await nav.evaluate(el=>{const overlay=el.querySelector('.atlas-tab-overlay'),more=el.querySelector('#atlas-mais'),style=getComputedStyle(overlay);return {opacity:Number(style.opacity),left:parseFloat(style.getPropertyValue('--atlas-pill-left')),top:parseFloat(style.getPropertyValue('--atlas-pill-top')),moreLeft:more.offsetLeft,moreTop:more.offsetTop,aria:more.getAttribute('aria-current')};});
      const isMore=got.opacity===1&&Math.abs(got.left-got.moreLeft)<=1&&Math.abs(got.top-got.moreTop)<=1;
      console.log('SETTINGS_MORE_GEOMETRY',JSON.stringify({width,theme,label,expected,isMore,...got}));
      if(expected?(!isMore||got.aria!=='true'):(got.opacity!==0||got.aria!==null))failures.push(width+': '+label);
      await page.screenshot({path:join(evidence,`settings-more-${width}-${label}.png`)});
    };
    await gear.click();await expect(page.getByRole('heading',{name:'Configurações',exact:true})).toBeVisible();await measure('gear-settings',false);
    await page.getByRole('tab',{name:'Conexões',exact:true}).click();await expect(page.getByRole('heading',{name:'Integrações',exact:true}).or(page.getByRole('heading',{name:'Configuração',exact:true}))).toBeVisible();if(await page.getByRole('heading',{name:'Integrações',exact:true}).isVisible())console.log('RED_UI_PROVIDER_HEADING_OLD',width);await expect(page.getByRole('heading',{name:'Configuração',exact:true})).toBeVisible();await measure('gear-integrations',false);
    await more.click();await expect(more).toHaveAttribute('aria-expanded','true');await page.locator('#atlas-menu').getByRole('button',{name:'Integrações',exact:true}).click();await expect(more).toHaveAttribute('aria-expanded','false');await expect(page.getByRole('heading',{name:'Integrações',exact:true}).or(page.getByRole('heading',{name:'Configuração',exact:true}))).toBeVisible();if(await page.getByRole('heading',{name:'Integrações',exact:true}).isVisible())console.log('RED_UI_PROVIDER_HEADING_OLD',width);await expect(page.getByRole('heading',{name:'Configuração',exact:true})).toBeVisible();await measure('more-integrations',true);
    await gear.click();await expect(page.getByRole('heading',{name:'Configurações',exact:true})).toBeVisible();await measure('gear-again',false);
    await nav.getByRole('button',{name:'Dashboard',exact:true}).click();await expect(nav.getByRole('button',{name:'Dashboard',exact:true})).toHaveAttribute('aria-current','page');await expect(nav.locator('.atlas-tab-overlay')).toHaveCSS('opacity','1');await expect(more).not.toHaveAttribute('aria-current','true');
    await more.click();const menu=page.locator('#atlas-menu');await expect(menu.getByRole('button',{name:'Integrações',exact:true})).toBeVisible();if(await menu.getByRole('button',{name:'Automação',exact:true}).count()!==0)failures.push(width+': RED_MENU_AUTOMATION_PRESENT');await page.keyboard.press('Escape');await expect(more).toHaveAttribute('aria-expanded','false');
    await gear.click();const calendarTab=page.getByRole('tab',{name:'Calendário e campos',exact:true});if(await calendarTab.count()===0)failures.push(width+': RED_SETTINGS_CALENDAR_FIELDS_MISSING');else{await calendarTab.click();await expect(page.getByRole('heading',{name:'Configurações',exact:true})).toBeVisible();await measure('gear-calendar-fields',false);}

    assert.deepEqual(errors,[]);await context.close();
  }
  assert.deepEqual(failures,[],'RED_SETTINGS_MORE_HIGHLIGHT');
  console.log('GREEN_SETTINGS_MORE_HIGHLIGHT: dock settings never highlights More; genuine menu navigation retains current pill in light/mobile dark.');
}finally{await browser?.close();t.stop();}
