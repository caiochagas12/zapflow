import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const evidence=mkdtempSync(path.join(os.tmpdir(),'zapflow-clara-qualification-'));
const env=Object.fromEntries(['PATH','PATHEXT','SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','COMSPEC','TZ','TESSDATA_PREFIX'].filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]]));
Object.assign(env,{NODE_ENV:'test',ZAPFLOW_TEST_MEMORY:'1'});
// Local Windows OCR can use its documented per-user language directory without elevation.
if(process.platform==='win32'){
  const ocrDir=path.join(process.env.ProgramFiles||'C:\\Program Files','Tesseract-OCR');
  if(existsSync(path.join(ocrDir,'tesseract.exe')))env.PATH=ocrDir+path.delimiter+(env.PATH||'');
  const userData=env.LOCALAPPDATA&&path.join(env.LOCALAPPDATA,'Tesseract-OCR','tessdata');
  if(!env.TESSDATA_PREFIX&&userData&&existsSync(path.join(userData,'por.traineddata'))&&existsSync(path.join(userData,'eng.traineddata')))env.TESSDATA_PREFIX=userData;
}
const lock=JSON.parse(readFileSync(path.join(root,'package-lock.json'),'utf8'));
const applicable=(values,actual)=>!values||(!values.includes('!'+actual)&&(values.every(v=>v.startsWith('!'))||values.includes(actual)));
const dependencyIssues=[];
for(const [name,expected] of Object.entries(lock.packages)){
  if(!name||!expected.version||!applicable(expected.os,process.platform)||!applicable(expected.cpu,process.arch))continue;
  const manifest=path.join(root,name,'package.json');
  if(!existsSync(manifest)){if(!expected.optional)dependencyIssues.push({name,expected:expected.version,actual:null});continue;}
  const actual=JSON.parse(readFileSync(manifest,'utf8')).version;
  if(actual!==expected.version)dependencyIssues.push({name,expected:expected.version,actual});
}
if(dependencyIssues.length){
  const report={status:'BLOCKED',reason:'Dependências instaladas divergem do lockfile',node:process.version,dependencyIssues};
  writeFileSync(path.join(evidence,'report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({...report,evidence}));
  process.exit(2);
}
const regressionNames=[
  'test-catalog-reference-parity',
  'test-clara-context-quantity-quote','test-clara-context-quantity-receptor','test-clara-order-runtime','test-clara-qualification-assertions','test-clara-qualification-arithmetic','test-clara-qualification-holdout','test-clara-qualification-invalid-quantity','test-clara-qualification-pix-fact',
  'test-clara-quantity-spelling','test-clara-contextual-deadline','test-clara-deadline-quantity-correction','test-clara-commercial-facts','test-clara-composite-facts','test-clara-reception-quote-context',
  'test-clara-confirmed-service-facts','test-clara-checklist-followup','test-clara-natural-checkout','test-clara-colloquial-pix-choice','test-clara-private-address-resume','test-clara-reception-guardrails','test-clara-eval-isolation','test-clara-pilot-commercial','test-clara-reception-authority','test-clara-reception-session'
];
const mediaNames=['test-clara-payment-question','test-ai-order-closing-checklist'];
const orderNames=['test-clara-autonomous-order','test-clara-reviewed-order','test-clara-reviewed-pix-notice','test-clara-commercial-events','test-clara-private-commercial','test-clara-private-pending-bell','test-clara-pix-request','test-clara-private-pix-delivery','test-clara-private-pix-http','test-clara-artwork-design-intake','test-clara-artwork-wait-reception','test-clara-homologation-artwork-wait','test-clara-lab-registered-notice','test-clara-homologation-artwork-feedback','test-clara-artwork-human-delivery','test-clara-pix-homologation','test-clara-asaas-sandbox'];
const ocr=spawnSync('tesseract',['--list-langs'],{encoding:'utf8',windowsHide:true,env,timeout:10000});
const ocrReady=ocr.status===0 && /\bpor\b/.test(ocr.stdout||'') && /\beng\b/.test(ocr.stdout||'');
const harness='scripts/test-clara-persistent-homologation.mjs';
const modelArgs=(...args)=>[harness,'--real-reception',...args];
const realGroups=[
  ['long-1',modelArgs('--qualification-long','--batch=1')],
  ['long-2-3',modelArgs('--qualification-long','--batch=2-3')],
  ['normal',modelArgs('--qualification-normal')],
  ['existing',modelArgs()],
];
const boundaryFixture='scripts/eval-clara-approval-boundary.mjs';
const policyFixture='scripts/eval-clara-policy-http.mjs';
const artworkRestartFixture="scripts/eval-clara-artwork-signal-restart.mjs";
const files=[boundaryFixture,policyFixture,artworkRestartFixture,'scripts/lib/servidor-de-teste.mjs','server/clara-pix-request.mjs','server/clara-private-pix-delivery.mjs','server/clara-artwork-signal.mjs','server/clara-pix-homologation.mjs','server/finance-routes-v3.mjs','scripts/lib/clara-real-mugs.mjs','src/components/OrderFinancialPanel.tsx','server/wa-numeros.mjs','server/wa-worker.mjs','src/components/KanbanModule.tsx','src/App.tsx','scripts/test-clara-private-pix-delivery-ui.mjs','server/clara-pilot.mjs','server/inbound.mjs','server/index.mjs','src/components/ClaraReceptionSession.tsx','scripts/test-clara-private-commercial-ui.mjs','server/clara-operational-order.mjs','server/clara-reviewed-payment.mjs','server/clara-production-notice.mjs','server/order-financial-workflow.mjs','server/finance-routes-v3.mjs','server/order-assets.mjs','server/avisos.mjs','server/human-approval.mjs','server/ai.mjs','server/ai-order-checklist.mjs','server/clara-order-runtime.mjs',harness,'scripts/lib/clara-real-reception.mjs','scripts/lib/clara-qualification-assertions.mjs','scripts/lib/clara-local-qualification.mjs','scripts/lib/clara-local-normal-qualification.mjs','scripts/run-clara-local-qualification.mjs','package.json','package-lock.json',...regressionNames.map(n=>'scripts/'+n+'.mjs'),...mediaNames.map(n=>'scripts/'+n+'.mjs'),...orderNames.map(n=>'scripts/'+n+'.mjs')];
const hashes=Object.fromEntries(files.map(f=>[f,createHash('sha256').update(readFileSync(path.join(root,f))).digest('hex')]));
const git=(...args)=>spawnSync('git',['-C',root,...args],{encoding:'utf8',windowsHide:true,env}).stdout?.trim()||null;
const started=performance.now();
function isolatedCopy(){
  const work=mkdtempSync(path.join(root,'.zapflow-qualification-'));
  for(const entry of ['package.json','scripts','server','src','public','index.html','dist']){
    if(existsSync(path.join(root,entry)))cpSync(path.join(root,entry),path.join(work,entry),{recursive:true});
  }
  return work;
}
async function withCopy(fn){
  const work=isolatedCopy();
  try{return await fn(work);}
  finally{
    if(path.dirname(work)===root&&path.basename(work).startsWith('.zapflow-qualification-')){
      try{rmSync(work,{recursive:true,force:true,maxRetries:3});}
      catch(err){results.push({id:'cleanup-'+path.basename(work),status:'BLOCKED',reason:'Isolated fixture retained after cleanup error: '+String(err.code||err.name)});}
    }
  }
}
async function run(work,id,args,real=false,command=process.execPath){
  let out='',err='',timedOut=false;
  const begin=performance.now();
  const childEnv=real?env:{...env,NODE_OPTIONS:'--import='+pathToFileURL(path.join(work,'scripts/lib/test-network-isolation.mjs')).href};
  const result=await new Promise(resolve=>{
    const child=spawn(command,args,{cwd:work,env:childEnv,windowsHide:true,stdio:['ignore','pipe','pipe']});
    const timer=setTimeout(()=>{timedOut=true;child.kill();},real?420000:180000);
    child.stdout.on('data',b=>out+=b);
    child.stderr.on('data',b=>err+=b);
    child.on('error',e=>err+='\n'+e.message);
    child.on('close',(code,signal)=>{clearTimeout(timer);resolve({code,signal});});
  });
  writeFileSync(path.join(evidence,id+'.stdout.txt'),out);
  writeFileSync(path.join(evidence,id+'.stderr.txt'),err);
  const summary=out.split(/\r?\n/).flatMap(l=>{try{return[JSON.parse(l)];}catch{return[];}}).findLast(x=>x.mode&&Number.isInteger(x.planned))??null;
  const modelOK=summary?.status==='PASS'&&summary.calls>0&&summary.calls===summary.replies&&summary.passed===summary.planned;
  const status=timedOut?'BLOCKED':result.code===0&&(!real||modelOK)?'PASS':result.code===2?'BLOCKED':'FAIL';
  const report={id,...result,status,wallMs:Math.round(performance.now()-begin),summary};
  console.log(JSON.stringify(report));
  return report;
}
const results=[];
const tasks=realGroups.map(([id,args])=>async()=>{results.push(await withCopy(work=>run(work,id,args,true)));});
tasks.push(async()=>{
  const runner='sha256:008f46b83582ee483a1e10dd0f01c7143ce631888f3350165431e346559eb1f3';
  const probe=spawnSync('docker',['image','inspect',runner,'--format','{{.Id}}'],{encoding:'utf8',windowsHide:true,env,timeout:10000});
  if(probe.status!==0||probe.stdout.trim()!==runner){results.push({id:'approval-boundary-restart',status:'BLOCKED',reason:'Reviewed offline Docker runner unavailable'});return;}
  const command='set -eu; mkdir /eval; cp -a /source/scripts /source/server /source/package.json /eval/; ln -s /app/node_modules /eval/node_modules; cd /eval; node '+boundaryFixture+' --boundary-intent; node '+boundaryFixture+' --boundary-first; node '+boundaryFixture+' --boundary-second; node '+boundaryFixture+' --boundary-http-check; node '+boundaryFixture+' --boundary-http-restart; node '+boundaryFixture+' --boundary-http-final; node '+policyFixture;
  results.push(await run(root,'approval-boundary-restart',['run','--rm','--pull=never','--network','none','--memory','2g','--cpus','2','--pids-limit','128','--mount','type=bind,source='+root+',target=/source,readonly','-e','NODE_ENV=test','-e','ZAPFLOW_TEST_MEMORY=0','-e','ZAPFLOW_DATA_DIR=/tmp/clara-review-eval-boundary-http','-e','ZAPFLOW_SEED_EXAMPLES=0','--entrypoint','sh',runner,'-c',command],false,'docker'));
});
tasks.push(async()=>{
  const runner='sha256:008f46b83582ee483a1e10dd0f01c7143ce631888f3350165431e346559eb1f3';
  const probe=spawnSync('docker',['image','inspect',runner,'--format','{{.Id}}'],{encoding:'utf8',windowsHide:true,env,timeout:10000});
  if(probe.status!==0||probe.stdout.trim()!==runner){results.push({id:'artwork-signal-restart',status:'BLOCKED',reason:'Reviewed offline Docker runner unavailable'});return;}
  const command='set -eu; mkdir /eval; cp -a /source/scripts /source/server /source/package.json /eval/; ln -s /app/node_modules /eval/node_modules; cd /eval; node '+artworkRestartFixture;
  results.push(await run(root,'artwork-signal-restart',['run','--rm','--pull=never','--network','none','--memory','2g','--cpus','2','--pids-limit','128','--mount','type=bind,source='+root+',target=/source,readonly','-e','NODE_ENV=test','-e','ZAPFLOW_TEST_MEMORY=0','-e','ZAPFLOW_DATA_DIR=/tmp/clara-review-eval-artwork-restart','-e','ZAPFLOW_SEED_EXAMPLES=0','--entrypoint','sh',runner,'-c',command],false,'docker'));
});
tasks.push(async()=>{
  const runner='sha256:008f46b83582ee483a1e10dd0f01c7143ce631888f3350165431e346559eb1f3';
  const probe=spawnSync('docker',['image','inspect',runner,'--format','{{.Id}}'],{encoding:'utf8',windowsHide:true,env,timeout:10000});
  if(probe.status!==0||probe.stdout.trim()!==runner){results.push({id:'artwork-delivery-restart',status:'BLOCKED',reason:'Reviewed offline Docker runner unavailable'});return;}
  const command='set -eu; mkdir /eval; cp -a /source/scripts /source/server /source/package.json /eval/; ln -s /app/node_modules /eval/node_modules; cd /eval; node scripts/test-clara-artwork-human-delivery.mjs';
  results.push(await run(root,'artwork-delivery-restart',['run','--rm','--pull=never','--network','none','--memory','2g','--cpus','2','--pids-limit','128','--mount','type=bind,source='+root+',target=/source,readonly','-e','NODE_ENV=test','-e','ZAPFLOW_TEST_MEMORY=0','-e','ZAPFLOW_DATA_DIR=/tmp/clara-review-eval-artwork-delivery','-e','ZAPFLOW_SEED_EXAMPLES=0','--entrypoint','sh',runner,'-c',command],false,'docker'));
});
tasks.push(...orderNames.map(name=>async()=>{results.push(await withCopy(work=>run(work,name,['scripts/'+name+'.mjs'])));}));
tasks.push(async()=>{results.push(await withCopy(work=>run(work,'artwork-replaced-after-qr',['scripts/test-clara-artwork-design-intake.mjs','--replace-after-qr'])));});
tasks.push(async()=>{results.push(await withCopy(work=>run(work,'artwork-edited-order-wait',['scripts/test-clara-homologation-artwork-wait.mjs','--edited-order'])));});
tasks.push(async()=>{results.push(await withCopy(work=>run(work,'clara-phase-one',['scripts/test-clara-homologation-artwork-wait.mjs','--phase-one'])));});
tasks.push(async()=>{results.push(await withCopy(work=>run(work,'artwork-explicit-delivery',['scripts/test-clara-homologation-artwork-feedback.mjs','--explicit-delivery'])));});
tasks.unshift(async()=>withCopy(async work=>{
  for(const name of regressionNames)results.push(await run(work,name,['scripts/'+name+'.mjs']));
  for(const name of mediaNames){
    if(ocrReady)results.push(await run(work,name,['scripts/'+name+'.mjs']));
    else results.push({id:name,status:'BLOCKED',reason:'OCR por/eng indisponível'});
  }
}));
let index=0;
await Promise.all(Array.from({length:3},async()=>{while(index<tasks.length){await tasks[index++]();}}));
const sourceUnchanged=files.every(f=>hashes[f]===createHash('sha256').update(readFileSync(path.join(root,f))).digest('hex'));
if(!sourceUnchanged)results.push({id:'source-integrity',status:'BLOCKED',reason:'Arquivos da qualificação mudaram durante a execução'});
const report={head:git('rev-parse','HEAD'),worktreeDirty:git('status','--porcelain')!==null,node:process.version,hashes,sourceUnchanged,dependencyIssues,ocrReady,durationMs:Math.round(performance.now()-started),results};
writeFileSync(path.join(evidence,'report.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({evidence,durationMs:report.durationMs,pass:results.filter(r=>r.status==='PASS').length,fail:results.filter(r=>r.status==='FAIL').length,blocked:results.filter(r=>r.status==='BLOCKED').length}));
process.exitCode=results.every(r=>r.status==='PASS')?0:1;
