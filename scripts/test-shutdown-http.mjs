import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

if (process.platform === 'win32') {
  console.log('SKIP: sinais POSIX precisam do container Linux.');
  process.exit(0);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const durable = process.env.ZAPFLOW_TEST_MEMORY !== '1';
const data = mkdtempSync(path.join(tmpdir(), 'zapflow-shutdown-eval-'));
const port = await new Promise((resolve, reject) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => resolve(p));
  });
  s.on('error', reject);
});
const base = 'http://127.0.0.1:' + port;
const account = {name:'Shutdown EVAL',email:'shutdown@example.test',password:'Shutdown-Eval-Only-2026!'};
let child, exited, output, cookie = '';
let held;
async function start() {
  output = '';
  child = spawn(process.execPath,[path.join(root,'server','index.mjs')],{
    env:{...process.env,NODE_ENV:'test',ZAPFLOW_TEST_MEMORY:durable?'0':'1',ZAPFLOW_DATA_DIR:data,HOST:'127.0.0.1',PORT:String(port),TRACKING_PUBLIC_PORT:''},
    stdio:['ignore','pipe','pipe'],
  });
  child.stdout.on('data',b=>output+=b);
  child.stderr.on('data',b=>output+=b);
  exited = new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));
  for(let i=0;i<100;i++){
    if(child.exitCode!==null || child.signalCode!==null) throw Error('Servidor saiu antes de iniciar: '+output);
    try { if((await fetch(base+'/api/health')).ok) return; } catch {}
    await sleep(100);
  }
  throw Error('Servidor não iniciou: '+output);
}
async function api(url,body){
  const r=await fetch(base+url,{method:body?'POST':'GET',headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  for(const c of r.headers.getSetCookie()) if(c.includes('=')) cookie=c.split(';')[0];
  assert.ok(r.ok,url+': '+r.status+' '+await r.clone().text());
  return r.json();
}
async function waitDrain() {
  for(let i=0;i<100;i++){
    if(output.includes('[shutdown] drenando')) return;
    if(child.exitCode!==null || child.signalCode!==null) throw Error('Servidor saiu sem drenar: '+JSON.stringify(await exited));
    await sleep(30);
  }
  throw Error('Sinal não iniciou drenagem: '+output);
}
async function stopIdle() {
  child.kill('SIGTERM');
  await waitDrain();
  assert.deepEqual(await Promise.race([exited,sleep(5000, undefined, {ref:false}).then(()=>({timeout:true}))]),{code:0,signal:null});
  assert.match(output,/\[shutdown\] concluído/);
}
try {
  await start();
  await api('/api/auth/setup',account);
  if(!(await api('/api/auth/status')).authenticated) await api('/api/auth/login',account);
  const payload=JSON.stringify({customer_name:'Pedido fictício shutdown',items:[{item_name:'Caneca EVAL',quantity:2,unit_price:20}]});
  const result=new Promise((resolve,reject)=>{
    held=http.request(base+'/api/orders',{method:'POST',headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}},res=>{
      let body='';res.on('data',b=>body+=b);res.on('end',()=>resolve({status:res.statusCode,body}));
      res.on('error',reject);
    });
    held.on('error',reject);
    held.flushHeaders();held.write(payload.slice(0,20));
  });
  result.catch(()=>{});
  await sleep(150);
  child.kill('SIGTERM');
  await waitDrain();
  assert.equal(child.exitCode,null,'não pode sair enquanto o POST está em curso');
  let admitted=false;
  try { admitted=(await fetch(base+'/api/health',{signal:AbortSignal.timeout(500)})).ok; } catch {}
  assert.equal(admitted,false,'não aceitar requisição nova durante drenagem');
  held.end(payload.slice(20));
  const reply=await result;
  assert.equal(reply.status,200);
  const id=JSON.parse(reply.body).order.id;
  assert.ok(id);
  assert.deepEqual(await Promise.race([exited,sleep(5000, undefined, {ref:false}).then(()=>({timeout:true}))]),{code:0,signal:null});
  assert.match(output,/\[shutdown\] concluído/);
  if(durable){
    const db=new DatabaseSync(path.join(data,'crm.sqlite'),{readOnly:true});
    try {
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders WHERE id=?').get(id).n,1);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM order_lines WHERE order_id=?').get(id).n,1);
    } finally {db.close();}
    await start();cookie='';
    await api('/api/auth/login',account);
    const orders=(await api('/api/bootstrap')).orders;
    assert.equal(orders.filter(o=>o.id===id).length,1);
    await stopIdle();
    console.log('PASS: SIGTERM durante POST; entrada fechada, resposta 200, pedido íntegro e único após reinício, exit 0.');
  } else {
    console.log('PASS: SIGTERM durante POST; entrada fechada, resposta 200 e exit 0 em memória. Persistência é validada na etapa Docker sem rede.');
  }
} finally {
  held?.destroy();
  if(child && child.exitCode===null && child.signalCode===null) {child.kill('SIGKILL');await exited;}
  rmSync(data,{recursive:true,force:true,maxRetries:3});
}