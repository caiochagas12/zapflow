import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';

assert.ok(existsSync('src/components/InstagramManual.tsx'),'RED_INSTAGRAM_MANUAL_UI: componentes de canal ausentes');
const bundle = await build({
  stdin: { contents: `import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
    import {InstagramConnectionCard,InstagramManualInbox} from './src/components/InstagramManual';
    function Fixture(){const [unit,setUnit]=useState('unit-a');const [edit,setEdit]=useState(true);const [owner,setOwner]=useState(true);return <><button onClick={()=>setUnit(unit==='unit-a'?'unit-b':'unit-a')}>Trocar unidade</button><button onClick={()=>setEdit(!edit)}>Alternar edição</button><button onClick={()=>setOwner(!owner)}>Alternar proprietário</button><InstagramConnectionCard unitId={unit} actorId="operator" canConnect={owner}/><InstagramManualInbox unitId={unit} actorId="operator" canEdit={edit}/></>};createRoot(document.getElementById('root')).render(<Fixture/>);`, resolveDir: process.cwd(), loader:'tsx'},
  bundle:true,write:false,outdir:'fixture',jsx:'automatic',platform:'browser',
});
const files = Object.fromEntries(bundle.outputFiles.map(f=>[f.path.endsWith('.css')?'/fixture.css':'/fixture.js',f.contents]));
for(const css of ['styles.css','atlas-dashboard.css']) files['/'+css]=readFileSync('src/'+css);
const font='src/assets/fonts/Urbanist.ttf';if(existsSync(font))files['/assets/fonts/Urbanist.ttf']=readFileSync(font);
const server=createServer((req,res)=>{if(files[req.url]){res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':req.url.endsWith('.ttf')?'font/ttf':'application/javascript');res.end(files[req.url]);}else if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/atlas-dashboard.css"><link rel="stylesheet" href="/fixture.css"><style>#root{min-height:100vh;padding:12px;display:grid;align-content:start;gap:12px}.ig-manual-card,.ig-manual-inbox{max-width:1120px;width:100%;margin:auto}</style><div id="root" class="atlas-shell"></div><script src="/fixture.js"></script></html>');}else{res.statusCode=404;res.end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
let browser;const calls=[], outside=[];
const now=Date.now(), state={enabled:false,connection:null,phase:'waiting',sendStatus:'sent',deny:false};
const msgs=[{id:'m1',direction:'inbound',body:'<b>texto literal</b>',status:'received',timestampMs:now-10000,actorId:null}];
const conversations=[{id:'c1',accountId:'account',senderId:'sender-a',lastInboundMs:now-10000,lastMessageMs:now-10000,canSend:true},{id:'c2',accountId:'account',senderId:'historic',lastInboundMs:now-86400000,lastMessageMs:now-86400000,canSend:false}];
try{
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const ctx=await browser.newContext({viewport:{width:1440,height:900}});await ctx.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!==base){outside.push(url.origin);return route.abort();}
    if(!url.pathname.startsWith('/api/instagram'))return route.continue();
    const method=request.method(), path=url.pathname.replace('/api/instagram',''),unit=request.headers()['x-zapflow-unidade'],body=request.postDataJSON();calls.push({method,path,unit,body});
    assert.ok(['unit-a','unit-b'].includes(unit),'explicit unit scope required');
    const reply=(data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
    if(state.deny)return reply({error:'denied'},403);
    if(path==='/status')return reply(unit==='unit-b'?{enabled:false,connection:null}:{enabled:state.enabled,connection:state.connection});
    if(path==='/connect/start')return reply({requestId:'fake-request',url:'https://www.facebook.com/dialog/oauth?state=fixture'});
    if(path==='/connect/fake-request')return reply({phase:state.phase});
    if(path.endsWith('/exchange'))return reply({accounts:[{id:'account',username:'studio'}]});
    if(path.endsWith('/select')){assert.equal(body.accountId,'account');state.connection={accountId:'account',username:'studio',status:'connected',expiresAt:null};return reply(state.connection);}
    if(path==='/disconnect'){state.connection={...state.connection,status:'disconnected'};return reply({ok:true});}
    if(path==='/conversations')return reply({conversations:unit==='unit-a'?conversations:[]});
    if(path.endsWith('/messages'))return reply({messages:path.includes('/c1/')?msgs:[]});
    if(path.endsWith('/send')){assert.equal(method,'POST');assert.ok(body.requestId.length>=16);const m={id:'m'+(msgs.length+1),direction:'outbound',body:body.text,status:state.sendStatus,timestampMs:now,actorId:'operator'};msgs.push(m);return reply({ok:state.sendStatus==='sent',message:m},state.sendStatus==='sent'?200:502);}
    return reply({},404);
  });
  const page=await ctx.newPage(), errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base);
  const card=page.getByRole('region',{name:'Integração Instagram'}), inbox=page.getByRole('region',{name:'Conversas Instagram'});
  const actionCount=()=>calls.filter(c=>c.method==='POST').length;
  await expect(card.getByRole('status')).toHaveText('Não configurado');await expect(card.getByRole('button',{name:'Conectar Instagram'})).toBeDisabled();assert.equal(actionCount(),0);
  state.enabled=true;await card.getByRole('button',{name:'Atualizar estado'}).click();await expect(card.getByRole('status')).toHaveText('Não conectado');
  await card.getByRole('button',{name:'Conectar Instagram'}).click();await expect(card.getByRole('link',{name:'Autorizar na Meta'})).toHaveAttribute('href','https://www.facebook.com/dialog/oauth?state=fixture');
  await expect(card.getByRole('link',{name:'Autorizar na Meta'})).toHaveAttribute('rel','noopener noreferrer');assert.equal(actionCount(),1);
  state.phase='received';await card.getByRole('button',{name:'Consultar autorização'}).click();await card.getByRole('button',{name:'Consultar contas'}).click();
  await expect(card.getByRole('button',{name:'Confirmar conta'})).toBeDisabled();await card.getByLabel('Conta profissional').selectOption('account');
  await card.getByRole('button',{name:'Confirmar conta'}).click();await expect(card.getByRole('status')).toHaveText('Conectado');await expect(card.getByText('studio')).toBeVisible();
  assert.equal(actionCount(),3);console.log('PASS_INSTAGRAM_UI_OAUTH');
  await inbox.getByRole('button',{name:/sender-a/}).click();await expect(inbox.getByText('<b>texto literal</b>',{exact:true})).toBeVisible();assert.equal(await inbox.locator('.ig-message b').count(),0);
  const input=inbox.getByLabel('Mensagem manual'),send=inbox.getByRole('button',{name:'Enviar mensagem'});
  await input.fill('Rascunho');assert.equal(actionCount(),3);await input.fill('á'.repeat(501));await expect(send).toBeDisabled();await input.fill('Resposta manual');
  await send.click();await expect(inbox.getByText('Resposta manual',{exact:true})).toBeVisible();await expect(inbox.getByText('Enviada',{exact:true})).toBeVisible();assert.equal(actionCount(),4);
  state.sendStatus='uncertain';await input.fill('Segunda resposta');await send.click();await expect(inbox.getByRole('alert')).toContainText('Envio não confirmado');await expect(inbox.getByText('Envio não confirmado',{exact:true})).toBeVisible();await expect(input).toHaveValue('');assert.equal(actionCount(),5);
  await inbox.getByRole('button',{name:/historic/}).click();await expect(input).toBeDisabled();await expect(send).toBeDisabled();
  await inbox.getByRole('button',{name:/sender-a/}).click();await page.getByRole('button',{name:'Alternar edição'}).click();await expect(send).toBeDisabled();await expect(inbox.getByRole('status')).toHaveText('Somente leitura');assert.equal(actionCount(),5);
  const artifacts=process.env.ZAPFLOW_EVAL_ARTIFACT_DIR;
  if(artifacts) await page.screenshot({path:join(artifacts,'instagram-manual-desktop.png'),fullPage:true});
  for(const width of [390,320]) { await page.setViewportSize({width,height:844}); assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)); if(artifacts && width===390) await page.screenshot({path:join(artifacts,'instagram-manual-mobile.png'),fullPage:true}); }
  await page.setViewportSize({width:1440,height:900});
  console.log('PASS_INSTAGRAM_UI_MANUAL_WINDOW');
  await page.getByRole('button',{name:'Alternar proprietário'}).click();await expect(card.getByRole('button',{name:'Desconectar Instagram'})).toHaveCount(0);
  await page.getByRole('button',{name:'Trocar unidade'}).click();await expect(inbox.getByText('Nenhuma conversa recebida.')).toBeVisible();await expect(inbox.getByText('Resposta manual',{exact:true})).toHaveCount(0);await expect(card.getByRole('status')).toHaveText('Não configurado');
  state.deny=true;await inbox.getByRole('button',{name:'Atualizar conversas'}).click();await expect(inbox.getByRole('alert')).toContainText('Sem acesso');await expect(inbox.getByText('Conversas indisponíveis')).toBeVisible();
  await card.getByRole('button',{name:'Atualizar estado'}).click();await expect(card.getByRole('status')).toHaveText('Estado indisponível');
  assert.equal(actionCount(),5);console.log('PASS_INSTAGRAM_UI_SCOPE_ACL');
  await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);console.log('PASS_INSTAGRAM_MANUAL_UI 3/3');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
