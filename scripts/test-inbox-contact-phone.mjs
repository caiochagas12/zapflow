import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t=await startLegacyTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
let browser;
try {
  const unit=(await t.api('/api/rede')).json.unidadeAtual.id;
  const cases=[
    ['BR oito','556182560199','(55) 61 82560199','61 82560199'],
    ['BR nove','5581991230000','(55) 81 991230000','81 991230000'],
    ['Exterior','12025550123','12025550123'],
    ['Sem DDI','81991230000','81991230000'],
    ['Identificador','EVAL-556182560199','EVAL-556182560199'],
    ['Incompleto','55618256019','55618256019'],
    ['DDD zero','550182560199','550182560199'],
    ['Vazio','','Sem telefone'],
  ];
  t.legado(unit,db=>{
    const ins=db.prepare('INSERT INTO contacts(id,name,phone,created_at) VALUES (?,?,?,?)');
    for(const [i,[name,phone]] of cases.entries())ins.run('inbox-phone-'+i,'EVAL '+name,phone,new Date().toISOString());
  });
  const snapshot=()=>t.legado(unit,db=>db.prepare("SELECT id,phone FROM contacts WHERE id LIKE 'inbox-phone-%' ORDER BY id").all());
  const before=snapshot();
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const failures=[];
  for(const [width,theme] of [[1440,'light'],[390,'dark']]){
    const context=await browser.newContext({baseURL:t.base,viewport:{width,height:900}});
    await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:t.base}}));
    const page=await context.newPage();
    const errors=[],writes=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto('/?tab=inbox',{waitUntil:'domcontentloaded'});await dismissOnboarding(page);
    const list=page.getByRole('region',{name:'Lista de conversas'});
    await expect(list.locator('.fio-item')).toHaveCount(cases.length);
    if(theme==='dark'){
      await page.locator('.atlas-dock').getByRole('button',{name:'Tema escuro'}).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
    }
    page.on('request',r=>{const p=new URL(r.url()).pathname;if(!['GET','HEAD','OPTIONS'].includes(r.method())&&p!=='/api/presence'&&!/\/organizacao$/.test(p))writes.push([r.method(),p]);});
    for(const [name,raw,formatted,bold] of cases){
      await list.locator('.fio-item').filter({hasText:'EVAL '+name}).click();
      const profile=page.getByRole('complementary',{name:'Perfil do contato'});
      const header=page.locator('.atlas-conversation-identity');
      await expect(header.locator('strong')).toHaveText('EVAL '+name);
      await expect(header.locator('small')).toHaveText(raw);
      if(width<769)await page.getByRole('button',{name:'Mostrar dados do cliente'}).click();
      await expect(profile).toBeVisible();
      await expect(profile.locator('.ficha-perfil-head > div > strong')).toHaveText('EVAL '+name);
      const result=await profile.locator('.ficha-perfil-head > div > .mono').evaluate(el=>({text:el.textContent,countryWeight:Number(getComputedStyle(el).fontWeight),bold:[...el.querySelectorAll('strong')].map(s=>[s.textContent,Number(getComputedStyle(s).fontWeight)])}));
      console.log('PHONE',JSON.stringify({width,theme,name,...result}));
      if(result.text!==formatted || (bold?(result.bold.length!==1||result.bold[0][0]!==bold||result.bold[0][1]<600||result.countryWeight>=600):result.bold.length!==0))failures.push([width,name,result]);
      if(width<769){
        await profile.getByRole('button',{name:/Voltar/}).click();
        await page.getByRole('region',{name:'Mensagens'}).getByRole('button',{name:'Conversas'}).click();
      }
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(writes,[],'profile formatting does not issue writes');
    await context.close();
  }
  assert.deepEqual(snapshot(),before,'stored phones unchanged');
  assert.deepEqual(failures,[],'RED_INBOX_CONTACT_PHONE');
  console.log('GREEN_INBOX_CONTACT_PHONE: 16 observations, exact formatting and bold, raw header and stored phone unchanged, no contact writes.');
}finally{await browser?.close();t.stop();}
