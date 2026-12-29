import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';

const t=await startLegacyTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try {
  const evidence=atlasEvidenceDir(),failures=[];
  const state=async()=>{const r=await t.api('/api/system/guardrails');assert.equal(r.status,200);return r.json;};
  const baseline=await state();
  const labels=['Pausar os robôs','Modo teste','Mensagens da IA por conversa','Espaçamento entre envios','Limite por dia','Horário de envio','Mensagens da IA por dia','Espera antes de responder','Teto de gasto por dia'];
  const keys=['pausa','modoTeste','iaPorConversa','espacamento','limiteDia','horario','iaPorDia','iaAtraso','teto'];
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const cookies=t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}});
  for(const [width,theme] of [[1440,'light'],[390,'dark']]){
    const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await ctx.addCookies(cookies);
    const page=await ctx.newPage(),writes=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('/?tab=dashboard');await dismissOnboarding(page);
    const dock=page.locator('.atlas-dock');if(theme==='dark'){await dock.getByRole('button',{name:'Tema escuro'}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');}
    await dock.getByRole('button',{name:'Configurações',exact:true}).click();await page.getByRole('tab',{name:/^Travas/}).click();
    const panel=page.locator('.sys-guards'),cards=panel.locator('.sys-guard-card');await expect(cards).toHaveCount(9);
    await expect(panel.getByRole('switch')).toHaveCount(9);
    const layout=await panel.evaluate(el=>{
      const summary=el.querySelector('.bento-grid-3'),tiles=[...summary.children],groups=[...el.querySelectorAll('.sys-guard-grid')],cards=[...el.querySelectorAll('.sys-guard-card')];
      const cs=e=>getComputedStyle(e),box=e=>e.getBoundingClientRect();
      return {summaryBorder:Number.parseFloat(cs(summary).borderTopWidth),summaryRadius:Number.parseFloat(cs(summary).borderRadius),summaryChildBodies:tiles.map(tile=>cs(tile).boxShadow),summaryChildren:tiles.length,groups:groups.map(g=>cs(g).gridTemplateColumns.split(' ').length),sameRow:Math.abs(box(cards[0]).top-box(cards[1]).top)<1,footer:cards.map(c=>{const row=c.querySelector('.sys-guard-status-row'),icon=c.querySelector('.sys-icon-chip');return {border:cs(row).borderTopStyle,icon:box(icon).width,padding:Number.parseFloat(cs(c).paddingTop),radius:Number.parseFloat(cs(c).borderRadius),footerBottom:box(c).bottom-box(row).bottom};}),overflow:document.documentElement.scrollWidth>innerWidth+1};
    });
    console.log('GUARDRAILS_LAYOUT',JSON.stringify({width,theme,...layout}));
    if(layout.summaryBorder!==1||layout.summaryRadius<22||layout.summaryChildren!==3||layout.summaryChildBodies.some(s=>s!=='none')||layout.groups.some(n=>n!==(width===1440?2:1))||layout.sameRow!==(width===1440)||layout.footer.some(f=>f.border!=='dashed'||f.icon<40||f.radius<22||f.padding<(width===1440?22:16)))failures.push(width+': summary/grid/footer layout');
    assert.equal(layout.overflow,false);
    await expect(panel.getByText('Travas operacionais',{exact:true})).toBeVisible();
    await expect(panel.locator('.bento-big').first()).toHaveText(Object.values(baseline.guardrails).filter(g=>g.ligado).length+'/9');
    await expect(panel.getByText('Envios hoje',{exact:true})).toBeVisible();await expect(panel.getByText('Respostas IA hoje',{exact:true})).toBeVisible();
    await page.screenshot({path:join(evidence,'guardrails-'+width+'.png'),fullPage:true});
    page.on('request',r=>{if(['POST','PATCH','PUT','DELETE'].includes(r.method()))writes.push([r.method(),new URL(r.url()).pathname]);});
    for(const [i,label] of labels.entries()){
      const card=cards.filter({has:page.getByText(label,{exact:true})});await expect(card).toBeVisible();const toggle=card.getByRole('switch');
      await expect(toggle).toHaveAttribute('aria-checked',String(baseline.guardrails[keys[i]].ligado));
      if(i>0){await card.getByRole('button',{name:'Ajustar',exact:true}).click();await expect(card.locator('.sys-guard-edit')).toBeVisible();await expect(card.getByRole('button',{name:'Salvar',exact:true})).toBeVisible();await card.getByRole('button',{name:'Fechar',exact:true}).click();await expect(card.locator('.sys-guard-edit')).toHaveCount(0);}
    }
    assert.deepEqual(writes,[],'opening adjustments does not mutate');
    if(width===1440){
      for(const [i,label] of labels.entries()){
        const card=cards.filter({has:page.getByText(label,{exact:true})}),toggle=card.getByRole('switch'),initial=baseline.guardrails[keys[i]].ligado;
        await toggle.click();await expect(toggle).toHaveAttribute('aria-checked',String(!initial));
        await expect.poll(async()=>(await state()).guardrails[keys[i]].ligado).toBe(!initial);
        await toggle.click();await expect(toggle).toHaveAttribute('aria-checked',String(initial));
        await expect.poll(async()=>(await state()).guardrails[keys[i]].ligado).toBe(initial);
      }
      const card=cards.filter({has:page.getByText(labels[4],{exact:true})});
      const adjust=async(valor)=>{await card.getByRole('button',{name:'Ajustar',exact:true}).click();await card.getByLabel('Mensagens por dia').fill(String(valor));await card.getByRole('button',{name:'Salvar',exact:true}).click();await expect(card.locator('.sys-guard-edit')).toHaveCount(0);await expect.poll(async()=>(await state()).guardrails.limiteDia.valor).toBe(valor);};
      const original=baseline.guardrails.limiteDia.valor;await adjust(original===120?121:120);await adjust(original);
      assert.equal(writes.length,20);assert.ok(writes.every(([method,path])=>method==='PATCH'&&keys.some(k=>path==='/api/system/guardrails/'+k)));
    }
    assert.deepEqual((await state()).guardrails,baseline.guardrails);assert.deepEqual(errors,[]);await ctx.close();
  }
  assert.deepEqual(failures,[],'RED_ATLAS_GUARDRAILS_LAYOUT');
  console.log('GREEN_ATLAS_GUARDRAILS_LAYOUT: shared truthful summary, 2/1 columns, dashed footer, nine switches persist and restore, eight editors remain, no unintended writes.');
}finally{await browser?.close();t.stop();}
