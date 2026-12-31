import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';

const t=await startLegacyTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try{
 const api=async(path,method='GET',body)=>{const r=await t.api(path,{method,body});assert.equal(r.status,200,r.text);return r.json};
 const unit=(await api('/api/rede')).unidadeAtual.id;
 t.legado(unit,db=>{
   const insert=db.prepare("INSERT INTO avisos(id,chave,tipo,titulo,texto,criado_em) VALUES (?,?,?,?,?,?)");
   for(const [i,type] of ['atraso','trava'].entries())insert.run('aviso_ui_'+i,'aviso_ui_'+i,type,'Aviso ficticio '+i,'Texto interno '+i,new Date().toISOString());
 });
 const evidence=atlasEvidenceDir(), failures=[];
 browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
 const cases=[['Conexões','.atlas-integrations-summary'],['Esta unidade','.au-card'],['API e chaves','.sys-keys-grid .sys-col'],['Conta e sistema','.sys-profile-card'],['Regras de trabalho','.rdt .cab-bloco'],['Calendário e campos','.atlas-calendar-fields'],['Travas','.sys-guards .sys-guard-card']];
 for(const [width,theme] of [[1440,'light'],[390,'dark']]){
   const context=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
   await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
   await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}}));
   const page=await context.newPage(),errors=[],writes=[];
   page.on('pageerror',e=>errors.push(e.message));
   page.on('request',r=>{if(['POST','PUT','PATCH','DELETE'].includes(r.method()))writes.push(new URL(r.url()).pathname)});
   await page.goto('/?tab=dashboard');await dismissOnboarding(page);
   if(theme==='dark'){await page.locator('.atlas-dock').getByRole('button',{name:'Tema escuro'}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');}
   const dock=page.locator('.atlas-dock'),badge=dock.getByRole('button',{name:/^Avisos/});
   const payload=await api('/api/avisos');await expect(badge).toHaveAttribute('aria-label',payload.naoLidos?'Avisos: '+payload.naoLidos+' novo(s)':'Avisos');
   await badge.click();const pop=dock.locator('.sino-caixa');await expect(pop).toBeVisible();
   const title=await pop.locator('.sino-topo strong').textContent();
   if(title!=='Notificações')failures.push(width+': Notifications title');
   for(const aviso of payload.avisos.filter(a=>a.id.startsWith('aviso_ui_')))await expect(pop.getByText(aviso.titulo,{exact:true})).toBeVisible();
   const pb=await pop.boundingBox();assert.ok(pb.x>=-1&&pb.x+pb.width<=width+1,'notifications inside viewport');
   await page.screenshot({path:join(evidence,'notifications-'+width+'.png')});
   if(payload.naoLidos>0&&width===1440){await pop.getByRole('button',{name:'Marcar todos como lidos'}).click();await expect.poll(async()=>(await api('/api/avisos')).naoLidos).toBe(0);}
   await page.keyboard.press('Escape');await expect(pop).toBeHidden();
   await page.locator('#atlas-mais').click();const menu=page.locator('#atlas-menu');await expect(menu.getByRole('button',{name:'Integrações',exact:true})).toBeVisible();if(await menu.getByRole('button',{name:'Automação',exact:true}).count()!==0)failures.push(width+': RED_MENU_AUTOMATION_PRESENT');await menu.getByRole('button',{name:'Integrações',exact:true}).click();
   await expect(page.getByRole('heading',{name:'Integrações',exact:true}).or(page.getByRole('heading',{name:'Configuração',exact:true}))).toBeVisible();if(await page.getByRole('heading',{name:'Integrações',exact:true}).isVisible())console.log('RED_UI_PROVIDER_HEADING_OLD',width);await expect(page.getByRole('heading',{name:'Configuração',exact:true})).toBeVisible();
   await dock.getByRole('button',{name:'Configurações',exact:true}).click();
   const tabs=page.getByRole('tablist',{name:'Módulos do sistema'});
   if(await tabs.getByRole('tab',{name:'Tema',exact:true}).count()!==0)failures.push(width+': obsolete theme tab');
   if(await tabs.getByRole('tab',{name:'Conta e sistema'}).getAttribute('aria-selected')!=='true')failures.push(width+': gear keeps Integrations');
   if(await tabs.getByRole('tab',{name:'Construtor',exact:true}).count()!==0)failures.push(width+': RED_SETTINGS_CONSTRUTOR_PRESENT');
   for(const [label,selector] of cases){
     const tab= tabs.getByRole('tab',{name:label,exact:label!=='Travas'});
     if(label==='Calendário e campos' && await tab.count()===0){failures.push(width+': RED_SETTINGS_CALENDAR_FIELDS_MISSING');continue;}
     await tab.click();
     const card=page.locator(selector).first();await expect(card).toBeVisible();
     const shell=await page.locator('.app-shell').getAttribute('class');
     if(!shell.includes('atlas-connections-shell'))failures.push(width+': '+label+' lacks Corbel shell');
     const expectedHeading=label==='Conexões'?'Configuração':'Configurações';
     if(!await page.getByRole('heading',{name:expectedHeading,exact:true}).isVisible())failures.push(width+': '+label+' lacks correct heading');
     const style=await card.evaluate(el=>{const c=getComputedStyle(el);return {radius:parseFloat(c.borderRadius),font:c.fontFamily,background:c.backgroundColor,shadow:c.boxShadow}});
     if(style.radius<20||!style.font.includes('Urbanist'))failures.push(width+': '+label+' card not Corbel');
     console.log('SETTINGS_STYLE',JSON.stringify({width,theme,label,style}));
     if(label==='Conta e sistema'){
       await page.getByRole('button',{name:/Perfil pessoal e profissional/}).click();
       await expect(page.getByLabel('E-mail de acesso')).toBeVisible();
       await expect(page.getByRole('button',{name:'Salvar perfil',exact:true})).toBeVisible();
       await page.getByRole('button',{name:/Perfil pessoal e profissional/}).click();
     }
     if(label==='Esta unidade')await expect(page.getByLabel('Nome da unidade')).toBeVisible();
     if(label==='Travas')await expect(page.getByText('Pausar os robôs',{exact:true})).toBeVisible();
     if(label==='API e chaves')await expect(page.getByRole('button',{name:'Nova chave'})).toBeVisible();
     const over=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);
     if(over)failures.push(width+': '+label+' horizontal overflow');
     await page.screenshot({path:join(evidence,'settings-'+selector.replace(/[^\w-]/g,'')+'-'+width+'.png')});
   }
   assert.ok(writes.every(p=>p==='/api/avisos/lidos'),JSON.stringify(writes));
   assert.deepEqual(errors,[]);
   await context.close();
 }
 assert.deepEqual(failures,[],'SETTINGS_CORBEL_REGRESSION');
 console.log('PASS: gear/settings navigation, 7 Corbel tabs desktop/dark mobile, no overflow and real fixture notifications.');
}finally{await browser?.close();t.stop();}
