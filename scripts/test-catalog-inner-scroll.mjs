import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';

const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try {
  const api=async(path,opts={})=>{const r=await t.api(path,opts);assert.ok(r.status<300,r.text);return r.json;};
  const products=[];
  for(let i=1;i<=15;i++) {
    const n=String(i).padStart(2,'0'),service=i%2===0;
    products.push(await api('/api/catalog/v3/products',{method:'POST',body:{name:'EVAL Catálogo '+n+(i%5===0?' com nome mais comprido para verificar a quebra de linha':''),sku:'EVAL-SCROLL-'+n,item_type:service?'service':'physical',category:i%3===0?'Papelaria fictícia':'Personalizados fictícios',description:'Produto sintético para comprovar a rolagem interna.',price:10+i,cost:3+i,unit:'un',track_stock:!service,stock:service?0:20,min_stock:2}}));
  }
  const expected=(await api('/api/catalog/v3/products')).products.filter(p=>p.sku?.startsWith('EVAL-SCROLL-'));
  assert.equal(expected.length,15);
  const evidence=atlasEvidenceDir(),failures=[];
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const cookies=t.api.cookies().split('; ').filter(Boolean).map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:t.base};});
  for(const [width,theme,columns,limit] of [[1440,'light',4,12],[768,'light',2,6],[390,'dark',1,2]]){
    const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await ctx.addCookies(cookies);
    const page=await ctx.newPage(),errors=[],writes=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('/?tab=dashboard');await dismissOnboarding(page);
    if(theme==='dark'){await page.locator('.atlas-dock').getByRole('button',{name:'Tema escuro'}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');}
    await page.locator('.atlas-tabs').getByRole('button',{name:'Catálogo',exact:true}).click();
    const catalog=page.locator('.atlas-catalog'),grid=catalog.locator('.atlas-catalog-grid'),cards=grid.locator('.atlas-catalog-card');
    await expect(cards).toHaveCount(15);await page.evaluate(()=>document.fonts.ready);
    page.on('request',r=>{if(['POST','PATCH','PUT','DELETE'].includes(r.method())&&new URL(r.url()).pathname.startsWith('/api/catalog/'))writes.push([r.method(),r.url()]);});
    const dimensions=()=>grid.evaluate(el=>{const rect=el.getBoundingClientRect(),rows=[...el.children],boxes=rows.map(x=>x.getBoundingClientRect()),style=getComputedStyle(el);return {columns:style.gridTemplateColumns.split(' ').length,overflowY:style.overflowY,visible:boxes.filter(b=>b.top>=rect.top-1&&b.bottom<=rect.top+el.clientHeight+1).length,firstHidden:boxes.findIndex(b=>b.top>=rect.top+el.clientHeight-1),clientHeight:el.clientHeight,scrollHeight:el.scrollHeight,clientWidth:el.clientWidth,scrollWidth:el.scrollWidth,scrollTop:el.scrollTop,tabIndex:el.tabIndex,overflowPage:document.documentElement.scrollWidth>innerWidth+1};});
    const state=await dimensions();
    console.log('CATALOG_SCROLL',JSON.stringify({width,theme,limit,...state}));
    assert.equal(state.columns,columns,'historical Corbel grid unchanged');
    assert.equal(state.overflowPage,false);
    const bounded=state.overflowY==='auto'&&state.visible===limit&&state.firstHidden===limit&&state.scrollHeight>state.clientHeight&&state.scrollWidth<=state.clientWidth+1&&state.tabIndex===0;
    if(!bounded)failures.push(width+': expected '+limit+' complete cards in inner scrollport');
    else {
      await grid.focus();await expect(grid).toBeFocused();await page.keyboard.press('End');
      await expect.poll(async()=>(await dimensions()).scrollTop).toBeGreaterThan(0);
      await expect.poll(()=>cards.last().evaluate(el=>{const r=el.getBoundingClientRect(),p=el.parentElement,b=p.getBoundingClientRect();return r.top>=b.top-1&&r.bottom<=b.top+p.clientHeight+1;}),{message:'last card fully reachable by keyboard scroll'}).toBe(true);
      await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:join(evidence,'catalog-scrolled-'+width+'.png'),fullPage:true});
      await page.keyboard.press('Home');await expect.poll(async()=>(await dimensions()).scrollTop).toBe(0);await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:join(evidence,'catalog-first-'+width+'.png'),fullPage:true});
      await page.keyboard.press('End');await expect.poll(async()=>(await dimensions()).scrollTop).toBeGreaterThan(0);
    }
    const lastCard=cards.last(),lastName=await lastCard.locator('h3').innerText();
    await lastCard.getByRole('button',{name:'Detalhes',exact:true}).click();const detail=page.getByRole('dialog',{name:'Detalhes do item'});await expect(detail).toBeVisible();await detail.getByRole('button',{name:'Fechar',exact:true}).click();
    await lastCard.getByRole('button',{name:'Editar '+lastName}).click();const edit=page.getByRole('dialog',{name:'Cadastro de item'});await expect(edit.getByLabel('Nome do item')).toHaveValue(lastName);await edit.getByRole('button',{name:'Fechar',exact:true}).click();
    const search=catalog.getByRole('searchbox',{name:'Buscar itens do catálogo'});await search.fill(lastName);await expect(cards).toHaveCount(1);
    const one=await dimensions();assert.equal(one.scrollTop,0);assert.ok(one.scrollHeight<=one.clientHeight+1,'search result not artificially clipped');
    await search.fill('');await expect(cards).toHaveCount(15);await catalog.getByLabel('Filtrar tipo',{exact:true}).selectOption('service');await expect(cards).toHaveCount(7);await catalog.getByLabel('Filtrar tipo',{exact:true}).selectOption('all');await expect(cards).toHaveCount(15);
    await catalog.getByLabel('Filtrar categoria',{exact:true}).selectOption('Papelaria fictícia');await expect(cards).toHaveCount(5);await catalog.getByLabel('Filtrar categoria',{exact:true}).selectOption('all');await expect(cards).toHaveCount(15);
    if(bounded){const reset=await dimensions();assert.equal(reset.scrollTop,0);assert.equal(reset.visible,limit);}
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
    await ctx.close();
  }
  assert.deepEqual(failures,[],'RED_CATALOG_INNER_SCROLL');
  console.log('GREEN_CATALOG_INNER_SCROLL: desktop 4x3, tablet 2x3, mobile 1x2; all 15 synthetic items reachable, keyboard, search, filters and actions preserved.');
}finally{await browser?.close();t.stop();}
