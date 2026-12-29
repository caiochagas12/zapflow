import { join as atlasEvidenceJoin } from 'node:path';
import { atlasEvidenceDir } from './lib/atlas-evidence.mjs';
const atlasEvidence=atlasEvidenceDir();
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
const t=await startLegacyTestServer();const {localDate}=await import('../server/db.mjs');const browser=await chromium.launch({headless:true});
const ok=async(path,opts={})=>{const r=await t.api(path,opts);assert.ok(r.status<300,r.text);return r.json};const post=(path,body)=>ok(path,{method:'POST',body});
try{
 const rede=await ok('/api/rede'),unit=rede.unidadeAtual.id;let phone=5511988800700;
 const today=localDate(), month=today.slice(0,7), start=month+'-01', prev=new Date(Date.parse(start+'T12:00:00Z')-86400000).toISOString().slice(0,10), old=new Date(Date.parse(today+'T12:00:00Z')-61*86400000).toISOString().slice(0,10);
 const customer=async(name)=>post('/api/customers',{name:'EVAL KPI '+name,phone:String(phone++)});
 const order=async(c,date,cancelled=false)=>{const o=(await post('/api/orders',{contact_id:c.id,customer_name:c.name,items:[{item_name:'Caneca fictícia',quantity:1,unit_price:28}]})).order;t.legado(unit,db=>{db.prepare('UPDATE orders SET created_at=? WHERE id=?').run(date+'T12:00:00Z',o.id);if(cancelled)db.prepare("UPDATE orders SET op_stage='cancelado' WHERE id=?").run(o.id)});return o};
 async function open(width){const ctx=await browser.newContext({baseURL:t.base,viewport:{width,height:900},reducedMotion:'reduce'});await ctx.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());await ctx.addCookies(t.api.cookies().split('; ').filter(Boolean).map(part=>{const i=part.indexOf('=');return {name:part.slice(0,i),value:part.slice(i+1),url:t.base}}));const page=await ctx.newPage();await page.goto('/?tab=customers',{waitUntil:'domcontentloaded'});await dismissOnboarding(page);if(!page.url().includes('tab=customers'))await page.goto('/?tab=customers');await page.locator('.atlas-customers').waitFor();return {ctx,page}}
 const empty=await open(1440);const ek=empty.page.locator('.atlas-customers-kpis');await expect(ek.locator('strong')).toHaveText(['0','—','0']);await empty.ctx.close();
 const newBuyer=await customer('Novo');await order(newBuyer,start);await order(newBuyer,prev,true);
 const repeat=await customer('Recompra');await order(repeat,prev);await order(repeat,today);await order(repeat,old,true);
 const inactive=await customer('Inativo');await order(inactive,old);await order(inactive,today,true);
 const cancelOnly=await customer('Só cancelado');await order(cancelOnly,today,true);
 const boot=await ok('/api/bootstrap');const v=boot.customerPurchases;assert.equal(v.asOfDate,today);assert.equal(v.byContact[newBuyer.id].firstPurchaseDate,start);assert.equal(v.byContact[repeat.id].firstPurchaseDate,prev);assert.equal(v.byContact[inactive.id].lastPurchaseDate,old);assert.ok(!v.byContact[cancelOnly.id]);
 for(const width of [1440,1318,390]){
  const {ctx,page}=await open(width);const k=page.locator('.atlas-customers-kpis'),filters=page.getByRole('group',{name:'Situação do cliente'});
  const tools=page.locator('.atlas-customers-tools');const search=tools.getByRole('textbox',{name:'Buscar cliente'}),sort=tools.getByRole('button',{name:'Mais recentes'}),add=tools.getByRole('button',{name:'Novo cliente'});await expect(sort).toBeVisible();if(width>=1318){const b=await search.boundingBox(), c=await sort.boundingBox(),d=await add.boundingBox();assert.ok(b.x<c.x&&c.x<d.x&&Math.abs(b.y-c.y)<15&&Math.abs(c.y-d.y)<5);}
  await sort.click();await expect(tools.getByRole('button',{name:'Maior valor'})).toBeVisible();await tools.getByRole('button',{name:'Maior valor'}).click();await expect(tools.getByRole('button',{name:'A–Z'})).toBeVisible();await tools.getByRole('button',{name:'A–Z'}).click();await expect(sort).toBeVisible();

  await expect(k.locator('strong')).toHaveText(['1','33,3%','1']);await expect(k.getByText('Todos · 1 de 3 compradores')).toBeVisible();
  await filters.getByRole('button',{name:/Ativo/}).click();await expect(k.locator('strong')).toHaveText(['1','50%','1']);await expect(k.getByText('Ativos · 1 de 2 compradores')).toBeVisible();
  await k.getByRole('button',{name:/Ver clientes inativos/}).click();await expect(filters.getByRole('button',{name:/Inativo/})).toHaveAttribute('aria-pressed','true');await expect(k.locator('strong')).toHaveText(['1','0%','0']);await expect(k.getByText('Inativos · 0 de 1 compradores')).toBeVisible();
  await expect(page.locator('.atlas-customer-row').filter({hasText:inactive.name})).toBeVisible();await expect(page.locator('.atlas-customer-row').filter({hasText:newBuyer.name})).toHaveCount(0);
  await filters.getByRole('button',{name:/Todos/}).click();await page.screenshot({path:atlasEvidenceJoin(atlasEvidence,`compradores-kpis-${width}.png`)});
  console.log('PASS_CUSTOMER_KPIS',width);await ctx.close();
 }
}finally{await browser.close();t.stop()}
