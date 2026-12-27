import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const moduleUrl = new URL('../server/shutdown.mjs', import.meta.url).href;
async function scenario(mode) {
  const code = `
    import http from 'node:http';
    import {setTimeout as sleep} from 'node:timers/promises';
    import {installShutdown,schedulePeriodic,scheduleBackground,deferBackground,runBackground} from ${JSON.stringify(moduleUrl)};
    const events=[];
    const server=http.createServer((_req,res)=>res.end('ok'));
    const stop=installShutdown({servers:[server],timeoutMs:${JSON.stringify(mode)}==="timeout"?200:2000,
      stopExternal:()=>${JSON.stringify(mode)}==='external-stuck'?new Promise(()=>{}):Promise.resolve(),
      closeDatabases:()=>console.log('CLOSED '+events.join(','))});
    server.listen(0,'127.0.0.1',()=>{
      if(${JSON.stringify(mode)}==='success'){
        schedulePeriodic(()=>events.push('FORBIDDEN'),500,500);
        scheduleBackground(async()=>{await sleep(15);events.push('delayed')},50);
        deferBackground(async()=>{await sleep(20);events.push('deferred')});
        runBackground(async()=>{await sleep(30);events.push('active')});
      } else if(${JSON.stringify(mode)}==='timeout'){
        runBackground(()=>sleep(10000));
      } else if(${JSON.stringify(mode)}==='orphan'){
        runBackground(()=>new Promise(()=>{}));
      }
      stop();stop();
    });`;
  const child=spawn(process.execPath,['--input-type=module','-e',code],{stdio:['ignore','pipe','pipe']});
  let out='';
  child.stdout.on('data',b=>out+=b);
  child.stderr.on('data',b=>out+=b);
  const result=await new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal,out})));
  return result;
}
const good=await scenario('success');
assert.equal(good.code,0,good.out);
assert.equal(good.signal,null);
assert.deepEqual(good.out.match(/CLOSED ([^\r\n]+)/)?.[1].split(',').sort(),['active','deferred','delayed']);
assert.equal((good.out.match(/\[shutdown\] concluído/g)||[]).length,1);
assert.doesNotMatch(good.out,/FORBIDDEN/);
const late=await scenario('timeout');
assert.equal(late.code,1,late.out);
assert.match(late.out,/prazo excedido/);
assert.doesNotMatch(late.out,/CLOSED|concluído/);
for(const mode of ['orphan','external-stuck']){
  const failed=await scenario(mode);
  assert.equal(failed.code,1,failed.out);
  assert.match(failed.out,/drenagem incompleta/);
  assert.doesNotMatch(failed.out,/CLOSED|concluído/);
}
console.log('PASS: trabalho ativo/adiado drena; periodicidade e duplicação bloqueadas; timeout, promessa órfã e transporte pendente falham sem falso sucesso.');