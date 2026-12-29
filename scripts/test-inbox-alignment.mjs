import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t=await startLegacyTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try {
  const api=async(url,method='GET',body)=>{
    const r=await t.api(url,{method,body});assert.equal(r.status,200,r.text);return r.json;
  };
  const names=['Ana','Homologacao - saudacao','Homologacao - conversa natural com nome muito comprido','Homologacao - cancelamento'];
  const contacts=[];
  for(const [i,name] of names.entries()) contacts.push(await api('/api/contacts','POST',{name,phone:'55119990286'+String(i).padStart(2,'0')}));
  const unit=(await api('/api/rede')).unidadeAtual.id;
  for (const [i,c] of contacts.entries()) {
    if(i!==1)t.legado(unit,db=>db.prepare("INSERT INTO messages(id,contact_id,sender,body,created_at) VALUES (?,?,'client',?,?)").run('alignment_'+i,c.id,'Mensagem ficticia '+i,new Date().toISOString()));
  }
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const failures=[];
  for(const [width,theme] of [[1440,'light'],[1024,'light'],[390,'light'],[320,'dark']]){
    const state=(await api('/api/conversas/'+contacts[2].id+'/organizacao','PATCH',{starred:true,read:false})).conversation;
    assert.equal(state.unread,true);assert.equal(state.starred,true);
    const context=await browser.newContext({baseURL:t.base,viewport:{width,height:900}});
    await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}}));
    const page=await context.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('/?tab=inbox',{waitUntil:'domcontentloaded'});await dismissOnboarding(page);
    const list=page.getByRole('region',{name:'Lista de conversas'});
    await expect(list.locator('.fio-item')).toHaveCount(4);
    if(theme==='dark'){
      await page.locator('.atlas-dock').getByRole('button',{name:'Tema escuro'}).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
      await expect(page.locator('html')).not.toHaveClass(/atlas-theme-transition/,{timeout:4000});
    }
    const switcher=page.getByRole('group',{name:'Canal de conversas'});
    await expect(switcher.getByRole('button',{name:'WhatsApp'})).toHaveAttribute('aria-pressed','true');
    await expect(switcher.getByRole('button',{name:'Instagram'})).toBeDisabled();
    await expect(list.locator('.fio-item').filter({hasText:names[2]}).getByLabel('Favorita')).toBeVisible();
    await expect(list.locator('.fio-item').filter({hasText:names[2]}).getByLabel('Não lida')).toBeVisible();
    const boxes=await list.locator('.fio-item').evaluateAll(rows=>rows.map(row=>{
      const badge=row.querySelector('.fio-top .selo'),name=row.querySelector('.fio-top strong'),r=row.getBoundingClientRect(),b=badge.getBoundingClientRect(),n=name.getBoundingClientRect(),icons=row.querySelector('.atlas-inbox-indicators')?.getBoundingClientRect();
      return {badge:badge.textContent,x:b.x,right:b.right,rowRight:r.right,nameRight:n.right,iconsLeft:icons?.left,iconsRight:icons?.right};
    }));
    const badgeXs=boxes.map(b=>b.x),spread=Math.max(...badgeXs)-Math.min(...badgeXs);
    const channel=await switcher.boundingBox(),panel=await page.locator('.prontuario-grid').boundingBox();
    const left=Math.abs(channel.x-panel.x),right=Math.abs(channel.x+channel.width-panel.x-panel.width);
    console.log('ALIGNMENT',JSON.stringify({width,theme,spread,left,right,boxes,channel,panel}));
    if(spread>1)failures.push(width+': badge alignment spread '+spread);
    if(left>1||right>1)failures.push(width+': channel/panel edges '+left+'/'+right);
    assert.ok(boxes.every(b=>b.badge==='Novo'&&b.nameRight<=b.x+1&&b.right<=b.rowRight+1&&(!b.iconsRight||b.iconsRight<=b.rowRight+1)),'name, badge, icons remain in row');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'no page overflow');
    await list.locator('.fio-item').filter({hasText:names[2]}).click();
    await expect(page.getByRole('region',{name:'Mensagens'}).getByText('Mensagem ficticia 2')).toBeVisible();
    await expect.poll(async()=>(await api('/api/conversas/organizacao')).conversations.find(c=>c.contactId===contacts[2].id).unread).toBe(false);
    assert.deepEqual(errors,[]);
    await context.close();
  }
  assert.deepEqual(failures,[],'INBOX_ALIGNMENT_REGRESSION');
  console.log('PASS: inbox status badges and channel panel aligned across four viewports; indicators and selection preserved.');
}finally{await browser?.close();t.stop();}
