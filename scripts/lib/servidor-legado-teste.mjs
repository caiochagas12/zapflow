import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export async function startLegacyTestServer({env={}}={}) {
  assert.equal(process.env.NODE_ENV,'test');
  assert.equal(process.env.ZAPFLOW_TEST_MEMORY,'1');
  await import('./test-network-isolation.mjs');
  const root=path.resolve(os.tmpdir());
  const data=mkdtempSync(path.join(root,'zapflow-legacy-fixture-'));
  process.on('exit',()=>{
    if(path.dirname(data)===root && path.basename(data).startsWith('zapflow-legacy-fixture-')) rmSync(data,{recursive:true,force:true,maxRetries:3});
  });
  const port=await new Promise((resolve,reject)=>{
    const server=net.createServer().listen(0,'127.0.0.1',()=>{const n=server.address().port;server.close(()=>resolve(n));});
    server.on('error',reject);
  });
  Object.assign(process.env,{ZAPFLOW_SEED_EXAMPLES:env.ZAPFLOW_SEED_EXAMPLES||'0',PORT:String(port),HOST:'127.0.0.1',TRACKING_PUBLIC_PORT:'',ZAPFLOW_DATA_DIR:data});
  const {db,naUnidade,setSetting}=await import('../../server/db.mjs');
  let mainServer;
  const listen=net.Server.prototype.listen;
  net.Server.prototype.listen=function(...args){if(args[0]===port)mainServer=this;return listen.apply(this,args);};
  try {await import('../../server/index.mjs');} finally {net.Server.prototype.listen=listen;}
  assert.ok(mainServer);
  const base='http://127.0.0.1:'+port;
  for(let i=0;;i++){
    try {if((await fetch(base+'/api/health')).ok)break;}catch{}
    assert.ok(i<100,'Servidor de teste não subiu');
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  const novoCliente=()=>{
    const jar=new Map();
    const cliente=async(p,{method='GET',body,headers={},signal}={})=>{
      const res=await fetch(base+p,{method,signal,headers:{'Content-Type':'application/json',Origin:base,Cookie:[...jar].map(([k,v])=>k+'='+v).join('; '),...headers},body:body===undefined?undefined:JSON.stringify(body)});
      for(const c of res.headers.getSetCookie()){const pair=c.split(';')[0],i=pair.indexOf('=');jar.set(pair.slice(0,i),pair.slice(i+1));}
      const text=await res.text();
      let json=null;try{json=JSON.parse(text);}catch{}
      return {status:res.status,json,text};
    };
    cliente.entrar=(email,password)=>cliente('/api/auth/login',{method:'POST',body:{email,password}});
    cliente.cookies=()=>[...jar].map(([k,v])=>k+'='+v).join('; ');
    return cliente;
  };
  const api=novoCliente();
  const admin={name:'Admin Teste',email:'admin@teste.local',password:randomBytes(16).toString('hex')+'Aa!'};
  await api('/api/auth/setup',{method:'POST',body:admin});
  if(!(await api('/api/auth/status')).json?.authenticated) await api.entrar(admin.email,admin.password);
  assert.equal((await api('/api/auth/status')).json.authenticated,true);
  const legado=(unidade,fn)=>naUnidade(unidade,()=>fn(db,setSetting));
  const stop=()=>{mainServer.closeAllConnections();mainServer.close();};
  return {api,base,stop,novoCliente,legado};
}
