import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {registerHooks} from 'node:module';
import {EventEmitter} from 'node:events';
assert.equal(process.env.NODE_ENV,'test');
assert.ok(process.env.ZAPFLOW_TEST_MEMORY==='1' || (process.env.WA_NUMERO_ID && process.env.ZAPFLOW_TEST_MEMORY==='0' && process.env.ZAPFLOW_WA_ROUTE_DISK_ISOLATED==='1'));
const account='5566990000000@s.whatsapp.net';
const newAccount='5566990000001@s.whatsapp.net';
if(process.env.WA_NUMERO_ID && process.env.ZAPFLOW_WA_FIXTURE_SDK==='1'){
  const attempts=[];
  let holdPresence=false,presenceStarted=false,releasePresence;
  const makeSocket=()=>({ev:new EventEmitter(),user:{id:account,name:'Fixture'},
    async presenceSubscribe(){if(holdPresence){presenceStarted=true;await new Promise(r=>{releasePresence=r;});}},
    async sendPresenceUpdate(){},
    async sendMessage(jid,content){attempts.push({jid,text:content.text});return {key:{id:'fixture-sdk-'+attempts.length}};},end(){},async logout(){}});
  globalThis.__fixtureSocket=makeSocket();
  const fake=Buffer.from(`
    export default function makeWASocket(){setImmediate(()=>globalThis.__fixtureSocket.ev.emit('connection.update',{connection:'open'}));return globalThis.__fixtureSocket;}
    export const DisconnectReason={restartRequired:515};
    export async function useMultiFileAuthState(){return {state:{},saveCreds(){}};}
    export async function fetchLatestBaileysVersion(){return {version:[2,1,0]};}
    export async function downloadMediaMessage(){throw new Error('fixture does not download');}
  `).toString('base64');
  registerHooks({resolve(specifier,context,next){return specifier==='@whiskeysockets/baileys'?{url:'data:text/javascript;base64,'+fake,shortCircuit:true}:next(specifier,context);}});
  process.on('message',cmd=>{
    if(cmd.tipo==='fixture_in'){
      const m=cmd.message;globalThis.__fixtureSocket.ev.emit('messages.upsert',{type:'notify',messages:[{key:{remoteJid:m.remoteJid,id:m.waId,fromMe:false,senderPn:m.senderPn??(m.remoteJid.endsWith('@lid')&&!m.lid?m.telefone+'@s.whatsapp.net':undefined),senderLid:m.senderLid},pushName:m.nome,message:{conversation:m.texto}}]});
      process.send({tipo:'resposta',id:cmd.id,ok:true});
    }
    if(cmd.tipo==='fixture_attempts')process.send({tipo:'resposta',id:cmd.id,ok:true,attempts});
    if(cmd.tipo==='fixture_hold_presence'){holdPresence=true;presenceStarted=false;process.send({tipo:'resposta',id:cmd.id,ok:true});}
    if(cmd.tipo==='fixture_presence_state')process.send({tipo:'resposta',id:cmd.id,ok:true,presenceStarted});
    if(cmd.tipo==='fixture_replace_socket'){
      const old=globalThis.__fixtureSocket;globalThis.__fixtureSocket=makeSocket();
      old.ev.emit('connection.update',{connection:'close',lastDisconnect:{error:{output:{statusCode:515}}}});
      process.send({tipo:'resposta',id:cmd.id,ok:true});
    }
    if(cmd.tipo==='fixture_release_presence'){holdPresence=false;releasePresence?.();process.send({tipo:'resposta',id:cmd.id,ok:true});}
  });
  await import('../server/wa-worker.mjs');
}else if(process.env.WA_NUMERO_ID){
  const attempts=[];
  const status=id=>process.send({tipo:'status',status:'connected',usuario:{id,name:'Fixture'}});
  setImmediate(()=>status(account));
  process.on('message',cmd=>{
    const ack=extra=>process.send({tipo:'resposta',id:cmd.id,ok:true,...extra});
    if(cmd.tipo==='fixture_in') {process.send({tipo:'entrada',...cmd.message});ack();}
    if(cmd.tipo==='fixture_minha') {process.send({tipo:'minha',...cmd.message});ack();}
    if(cmd.tipo==='fixture_account') {status(cmd.account);ack();}
    if(cmd.tipo==='fixture_attempts') ack({attempts});
    if(cmd.tipo==='enviar'){attempts.push({jid:cmd.jid,text:cmd.conteudo?.text||null,audio:Boolean(cmd.conteudo?.audio)});ack({waId:'fixture-send-'+process.env.WA_NUMERO_ID+'-'+attempts.length});}
    if(cmd.tipo==='sair')process.exit(0);
  });
  process.on('disconnect',()=>process.exit(0));
}else{
  process.env.ZAPFLOW_SEED_EXAMPLES='0';
  process.env.ZAPFLOW_WA_WORKER=fileURLToPath(import.meta.url);
  let resolveTranscription,transcriptionStarted=false;
  globalThis.__fixtureTranscribe=()=>{transcriptionStarted=true;return new Promise(r=>{resolveTranscription=r;});};
  const fakeTranscribe=Buffer.from('export const transcribeAudio = (...args)=>globalThis.__fixtureTranscribe(...args);').toString('base64');
  registerHooks({resolve(specifier,context,next){return specifier==='./transcribe.mjs'&&context.parentURL?.endsWith('/server/wa-numeros.mjs')?{url:'data:text/javascript;base64,'+fakeTranscribe,shortCircuit:true}:next(specifier,context);}});
  const {db,naUnidade,unidadeAtualId,uid,getSettingDaUnidade,setSettingDaUnidade}=await import('../server/db.mjs');
  const {redeDb,ID_UNIDADE_PRINCIPAL}=await import('../server/rede.mjs');
  const {criarNumero,lerNumero,iniciarNumero,pararNumero,estadoDoProcesso,_comandoParaTeste,enviarTexto,enviarAudio,numeroDoTelefone,rememberJid,editarNumero,pastaDeMidia}=await import('../server/wa-numeros.mjs');
  const {sendWhatsAppTextUnified}=await import('../server/whatsapp-dispatcher.mjs');
  const {handleInboundMessage}=await import('../server/inbound.mjs');
  await import('../server/notas-internas.mjs');
  const {transferirCliente}=await import('../server/transferencia.mjs');
  const primary=unidadeAtualId();
  const second='fixture-wa-scope-other';
  const now=new Date().toISOString();
  const company=redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id=?').get(ID_UNIDADE_PRINCIPAL).empresa_id;
  redeDb.prepare('INSERT INTO rede_unidades(id,empresa_id,nome,arquivo,criado_em,atualizado_em) VALUES (?,?,?,?,?,?)').run(second,company,'Outra fixture',second+'.sqlite',now,now);
  const started=[];
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  async function wait(fn){for(let i=0;i<100;i++){const value=await fn();if(value)return value;await sleep(30);}assert.fail('fixture wait');}
  const create=async name=>{
    const u=unidadeAtualId();
    const n=criarNumero({nome:name,cor:'#123456',provedor:'baileys',respostaAutomatica:false}).numero.id;
    started.push([u,n]);iniciarNumero(u,n);await wait(()=>estadoDoProcesso(u,n)?.status==='connected');return n;
  };
  const cmd=(n,body)=>_comandoParaTeste(unidadeAtualId(),n,body);
  const attempts=async n=>(await cmd(n,{tipo:'fixture_attempts'})).attempts;
  let seq=0;
  const row=phone=>db.prepare('SELECT * FROM contacts WHERE phone=?').get(phone);
  const messages=id=>db.prepare('SELECT * FROM messages WHERE contact_id=? ORDER BY rowid').all(id);
  const inbound=async (n,phone,jid,{lid=false,blocked=false}={})=>{
    const waId='fixture-in-'+(++seq);
    assert.equal((await cmd(n,{tipo:'fixture_in',message:{remoteJid:jid,telefone:phone,lid,nome:'Fixture',texto:'Olá fixture',waId}})).ok,true);
    if(!blocked){await wait(()=>db.prepare("SELECT 1 FROM messages WHERE json_extract(meta_json,'$.waId')=?").get(waId));}
    else{await sleep(130);assert.equal(db.prepare("SELECT 1 FROM messages WHERE json_extract(meta_json,'$.waId')=?").get(waId),undefined,'ambiguous input must not be attached');}
    return row(phone);
  };
  const send=(n,phone,text)=>sendWhatsAppTextUnified(phone,text,{numeroId:n,typing:false});
  const manual=phone=>{const id=uid('cnt');db.prepare("INSERT INTO contacts(id,name,phone,stage,niche,deal_value,dossier_json,created_at) VALUES(?,'Fixture',?,'novo','geral',0,'{}',?)").run(id,phone,now);return row(phone);};
  const sendTo=async(n,phone,expected,text)=>{const r=await send(n,phone,text);assert.equal(r.sent,true,JSON.stringify(r));assert.ok(r.waId);assert.equal((await attempts(n)).at(-1).jid,expected);};
  const noSend=async(n,phone,text)=>{const before=(await attempts(n)).length;const r=await send(n,phone,text);assert.equal(r.sent,false,text);assert.equal((await attempts(n)).length,before,text);};
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'wa-scope-fixture-'));
  try{
    const a=await create('Número A'),b=await create('Número B');
    const phone='5566990000110',lidA='123456780000110@lid',lidB='123456780000111@lid';
    const contact=await inbound(a,phone,lidA);
    await sendTo(a,phone,lidA,'a verified');
    assert.equal((await enviarTexto(lerNumero(a),phone,'callback exact',{jid:lidA,typing:false})).sent,true);
    const callbackCount=(await attempts(a)).length;
    assert.equal((await enviarTexto(lerNumero(a),phone,'callback mismatch',{jid:lidB,typing:false})).sent,false);
    assert.equal((await attempts(a)).length,callbackCount);
    await noSend(b,phone,'no route in B');
    await inbound(b,phone,lidB);
    await sendTo(b,phone,lidB,'b verified');
    await sendTo(a,phone,lidA,'a remains independent');
    assert.equal(numeroDoTelefone(phone,'nonexistent'),null);
    assert.equal((await send('nonexistent',phone,'explicit missing')).sent,false);
    const audio=path.join(tmp,'fixture.mp3');fs.writeFileSync(audio,Buffer.from('fixture-audio'));
    assert.equal((await enviarAudio(lerNumero(a),phone,audio)).sent,true);
    assert.deepEqual((await attempts(a)).at(-1),{jid:lidA,text:null,audio:true});
    const before=messages(contact.id).length;
    await cmd(a,{tipo:'fixture_minha',message:{remoteJid:lidB,texto:'wrong scope',waId:'fixture-mine-other'}});
    await sleep(100);assert.equal(messages(contact.id).length,before);
    await cmd(a,{tipo:'fixture_minha',message:{remoteJid:lidA,texto:'phone own',waId:'fixture-mine-own'}});
    await wait(()=>messages(contact.id).some(m=>m.body==='phone own'&&m.sender==='human'));
    await pararNumero(primary,a);iniciarNumero(primary,a);
    await wait(()=>estadoDoProcesso(primary,a)?.status==='connected');
    await sendTo(a,phone,lidA,'worker restarted same account');
    const mediaDir=pastaDeMidia(primary);fs.mkdirSync(mediaDir,{recursive:true});fs.writeFileSync(path.join(mediaDir,'fixture-audio.ogg'),Buffer.from('fixture bytes'));
    const racedPhone='5566990000115';
    await cmd(a,{tipo:'fixture_in',message:{remoteJid:'123456780000115@lid',telefone:racedPhone,lid:false,nome:'Fixture',texto:'',waId:'fixture-media-race',midia:{kind:'audio',arquivo:'fixture-audio.ogg',mimetype:'audio/ogg'}}});
    await wait(()=>transcriptionStarted);
    await cmd(a,{tipo:'fixture_account',account:newAccount});
    await wait(()=>estadoDoProcesso(primary,a)?.usuario?.id===newAccount);
    resolveTranscription('Mensagem de áudio fixture');
    await wait(()=>db.prepare("SELECT 1 FROM avisos WHERE texto LIKE 'Sessão ou número mudou%'").get());
    assert.equal(row(racedPhone),undefined,'media from obsolete session must not attach to contact');
    await noSend(a,phone,'changed account no observation');
    await inbound(a,phone,lidA);
    await sendTo(a,phone,lidA,'new account observed');
    const legacy='5566990000120';
    await handleInboundMessage({phone:legacy,text:'legacy',waId:'fixture-legacy',numeroId:a,respostaAutomatica:false,meta:{waRoute:{jid:lidA,unitId:primary,numeroId:a,account:newAccount,identity:legacy,kind:'phone',peer:lidA}},send:async()=>assert.fail('legacy auto')});
    assert.equal(JSON.parse(messages(row(legacy).id).find(m=>m.sender==='client').meta_json).waRoute,undefined);
    rememberJid(legacy,'123456780000120@lid');
    await noSend(a,legacy,'legacy mapping not authority');
    await inbound(a,legacy,legacy+'@s.whatsapp.net');
    await sendTo(a,legacy,legacy+'@s.whatsapp.net','fresh PN recovered');
    const pnCount=messages(row(legacy).id).length;
    await cmd(b,{tipo:'fixture_minha',message:{remoteJid:legacy+'@s.whatsapp.net',texto:'PN outra origem',waId:'fixture-pn-mine-other'}});
    await sleep(120);assert.equal(messages(row(legacy).id).length,pnCount);
    await cmd(a,{tipo:'fixture_minha',message:{remoteJid:legacy+'@s.whatsapp.net',texto:'PN origem certa',waId:'fixture-pn-mine-own'}});
    await wait(()=>messages(row(legacy).id).some(m=>m.body==='PN origem certa'));
    const manualPhone='5566990000130';
    manual(manualPhone);await sendTo(a,manualPhone,manualPhone+'@s.whatsapp.net','manual PN no history');
    const collision='5566990000140';
    const colliding=manual(collision);
    await inbound(a,collision,collision+'@lid',{lid:true,blocked:true});
    await wait(()=>messages(colliding.id).some(m=>m.sender==='note'&&JSON.parse(m.meta_json).waRoute?.blocked===true));
    assert.ok(db.prepare("SELECT 1 FROM avisos WHERE tipo='whatsapp' AND titulo='Revisão de destinatário WhatsApp'").get());
    await noSend(a,collision,'ambiguous collision');
    const conflicto='5566990000150',peer='123456780000150@lid';
    await inbound(a,conflicto,peer);
    await inbound(a,conflicto,'123456780000151@lid',{blocked:true});
    await wait(()=>messages(row(conflicto).id).some(m=>m.sender==='note'));
    await noSend(a,conflicto,'two lids same PN');
    const otherPeer='123456780000160@lid',first='5566990000160',other='5566990000161';
    await inbound(a,first,otherPeer);
    await inbound(a,other,otherPeer,{blocked:true});
    assert.equal(row(other),undefined);
    await noSend(a,first,'one lid two identities');
    await naUnidade(second,async()=>{
      const c=await create('Outro número');
      assert.equal(row(phone),undefined);
      assert.equal(numeroDoTelefone(phone,a),null);
      assert.equal((await send(a,phone,'other unit explicit old id')).sent,false);
      const peer='123456780000170@lid';await inbound(c,phone,peer);
      await sendTo(c,phone,peer,'other unit observed');
      assert.equal((await attempts(c)).length,1);
    });
    await sendTo(b,phone,lidB,'B unchanged after conflict in A');
    const old=lerNumero(b);db.prepare('UPDATE wa_numeros SET ativo=0 WHERE id=?').run(b);
    assert.equal((await enviarTexto(old,phone,'stale inactive',{typing:false})).sent,false);
    db.prepare('UPDATE wa_numeros SET ativo=1 WHERE id=?').run(b);
    const epoch=getSettingDaUnidade('wa_private_session_generation:'+b);
    await pararNumero(primary,b,{apagarSessao:true});iniciarNumero(primary,b);
    await wait(()=>estadoDoProcesso(primary,b)?.status==='connected');
    assert.notEqual(getSettingDaUnidade('wa_private_session_generation:'+b),epoch);
    await noSend(b,phone,'same account after explicit logout');
    await inbound(b,phone,lidB);await sendTo(b,phone,lidB,'fresh after logout');
    await pararNumero(primary,b);
    editarNumero(b,{provedor:'meta'});
    assert.match((await send(b,phone,'changed provider')).reason,/vínculo confirmado/);
    editarNumero(b,{provedor:'baileys'});iniciarNumero(primary,b);
    await wait(()=>estadoDoProcesso(primary,b)?.status==='connected');
    await noSend(b,phone,'provider changed back same account');
    await inbound(b,phone,lidB);await sendTo(b,phone,lidB,'fresh after provider change');
    const opaque='123456780000180';
    await inbound(a,opaque,opaque+'@lid',{lid:true});

    transferirCliente(row(opaque).id,{unidadeId:second,motivo:'Fixture transferência'});
    const legacyDevice='123456780000181';manual(legacyDevice);rememberJid(legacyDevice,legacyDevice+':7@lid');
    const {salvarAjustes}=await import('../server/ajustes.mjs');
    salvarAjustes({'transferencia.copiar_conversa':false});
    transferirCliente(row(legacyDevice).id,{unidadeId:second,motivo:'Fixture sem histórico'});
    await naUnidade(second,async()=>{
      const c=row(opaque);assert.ok(c);
      const copied=messages(c.id);assert.ok(copied.some(m=>JSON.parse(m.meta_json).waOpaqueIdentity===true));
      const noHistory=messages(row(legacyDevice).id);
      assert.equal(noHistory.filter(m=>m.sender==='client').length,0);
      assert.ok(noHistory.some(m=>JSON.parse(m.meta_json).waOpaqueIdentity===true));
      assert.ok(copied.every(m=>!JSON.parse(m.meta_json).waRoute));
      db.prepare('UPDATE wa_numeros SET ativo=0').run();
      assert.match((await sendWhatsAppTextUnified(opaque,'legacy provider blocked')).reason,/opaca/);
      const n=criarNumero({nome:'Fixture API',cor:'#123456',provedor:'meta'}).numero.id;
      assert.equal((await send(n,opaque,'API provider blocked')).sent,false);
      assert.match((await send(n,legacyDevice,'legacy device opaque blocked')).reason,/vínculo confirmado/);
      const check=await handleInboundMessage({phone:opaque,text:'Ambiguous PN',waId:'fixture-opaque-pn',numeroId:n,respostaAutomatica:false,send:async()=>assert.fail('opaque automatic send')});
      assert.equal(check.blocked,true);
      assert.ok(!messages(c.id).some(m=>m.body==='Ambiguous PN'));
    });
    const {montarBackup,aplicarBackup}=await import('../server/backup-unidade.mjs');
    const importedLegacy='123456780000182';manual(importedLegacy);
    const exportedLegacy='123456780000183';manual(exportedLegacy);rememberJid(exportedLegacy,exportedLegacy+':9@lid');
    const snapshot=montarBackup();
    assert.ok(!JSON.stringify(snapshot).includes(lidA)&&!JSON.stringify(snapshot).includes(lidB)&&!JSON.stringify(snapshot).includes('waRoute'));
    assert.ok(!Object.hasOwn(snapshot.tabelas,'wa_jids'));
    const keys=snapshot.tabelas.settings.colunas;
    assert.ok(snapshot.tabelas.settings.linhas.every(r=>!String(r[keys.indexOf('key')]).startsWith('wa_private_session_generation:')));
    const metadataIndex=snapshot.tabelas.messages.colunas.indexOf('meta_json');
    const senderIndex=snapshot.tabelas.messages.colunas.indexOf('sender');
    const contactIndex=snapshot.tabelas.messages.colunas.indexOf('contact_id');
    const exportedMarker=snapshot.tabelas.messages.linhas.find(r=>r[contactIndex]===row(exportedLegacy).id&&JSON.parse(r[metadataIndex]).waOpaqueIdentity===true);
    assert.ok(exportedMarker);assert.equal(messages(row(exportedLegacy).id).length,0);
    snapshot.tabelas.wa_jids={colunas:['phone','jid'],linhas:[[importedLegacy,importedLegacy+':8@lid']]};
    const found=snapshot.tabelas.messages.linhas.find(r=>r[senderIndex]==='client'&&r[contactIndex]===contact.id);
    found[metadataIndex]=JSON.stringify({...JSON.parse(found[metadataIndex]),waRoute:{jid:lidA,peer:lidA,identity:phone,kind:'phone',unitId:primary,numeroId:a,account:newAccount,generation:getSettingDaUnidade('wa_private_session_generation:'+a)}});
    const currentEpoch=getSettingDaUnidade('wa_private_session_generation:'+a);
    aplicarBackup(snapshot,{integracoes:true});
    assert.equal(getSettingDaUnidade('wa_private_session_generation:'+a),currentEpoch);
    assert.ok(messages(contact.id).every(m=>!JSON.parse(m.meta_json).waRoute));
    assert.ok(messages(row(importedLegacy).id).some(m=>JSON.parse(m.meta_json).waOpaqueIdentity===true));
    assert.equal(db.prepare('SELECT 1 FROM wa_jids WHERE phone=?').get(importedLegacy),undefined);
    await noSend(a,phone,'restored snapshot cannot authorize old route');
    console.log('PASS_WA_ROUTE_SCOPE exact number and account; legacy/fake metadata rejected; manual PN preserved; voice; reverse lookup; restart/logout/provider change; media race; collisions; distinct unit; opaque transfer; backup');
  }finally{
    for(const [u,n] of started)await pararNumero(u,n);
    fs.rmSync(tmp,{recursive:true,force:true});
  }
  const {startTestServer}=await import('./lib/servidor-de-teste.mjs');
  const disk=process.argv.includes('--disk');
  if(disk)assert.equal(process.env.ZAPFLOW_WA_ROUTE_DISK_ISOLATED,'1','disk mode only in disposable runner');
  const dataDir=disk?fs.mkdtempSync(path.join(os.tmpdir(),'wa-route-disk-')):null;
  const fixtureEnv={ZAPFLOW_WA_WORKER:fileURLToPath(import.meta.url),ZAPFLOW_WA_FIXTURE_SDK:'1',ZAPFLOW_SEED_EXAMPLES:'0',...(disk?{ZAPFLOW_TEST_MEMORY:'0',ZAPFLOW_DATA_DIR:dataDir}:{})};
  let target=await startTestServer({env:fixtureEnv});
  const close=async()=>{
    if(!target)return;
    const base=target.base;target.stop();target=null;
    await wait(async()=>{try{await fetch(base+'/api/health',{signal:AbortSignal.timeout(100)});return false;}catch{return true;}});
  };
  try{
    const {api}=target;
    const created=await api('/api/whatsapp/numeros',{method:'POST',body:{nome:'Fixture HTTP',cor:'#123456',provedor:'baileys',respostaAutomatica:false}});
    assert.equal(created.status,200,created.text);
    const n=created.json.numero.id;
    const connect=async()=>{
      assert.equal((await target.api('/api/whatsapp/numeros/'+n+'/conectar',{method:'POST'})).status,200);
      await wait(async()=> (await target.api('/api/whatsapp/numeros')).json.numeros.find(x=>x.id===n)?.status==='connected');
    };
    const command=body=>target.api('/api/_teste/wa/'+n,{method:'POST',body});
    const phone='5566990000190',peer='123456780000190@lid';
    await connect();
    const conflicting='5566990000191';
    await command({tipo:'fixture_in',message:{remoteJid:conflicting+'@s.whatsapp.net',telefone:conflicting,senderPn:'5566990000192@s.whatsapp.net',nome:'Fixture envelope',texto:'Conflicting PN',waId:'fixture-conflicting-pn'}});
    await command({tipo:'fixture_in',message:{remoteJid:'123456780000191@lid',telefone:conflicting,senderLid:'123456780000199@lid',nome:'Fixture envelope',texto:'Conflicting LID',waId:'fixture-conflicting-lid'}});
    await sleep(200);
    assert.ok(!(await target.api('/api/contacts')).json.some(c=>c.phone===conflicting));
    assert.equal((await command({tipo:'fixture_attempts'})).json.attempts.length,0);
    assert.equal((await command({tipo:'fixture_in',message:{remoteJid:peer,telefone:phone,lid:false,nome:'Fixture HTTP',texto:'Mensagem HTTP',waId:'fixture-http-route'}})).json.ok,true);
    const c=await wait(async()=> (await target.api('/api/contacts')).json.find(x=>x.phone===phone));
    const response=await wait(async()=>{const r=await target.api('/api/contacts/'+c.id+'/messages');return r.json.some(m=>m.body==='Mensagem HTTP')?r:null;});
    assert.ok(!response.text.includes(peer)&&!response.text.includes('waRoute'),'internal route must not be serialized in frontend metadata');
    if(!disk){
      await command({tipo:'fixture_hold_presence'});
      const queued=text=>command({tipo:'enviar',jid:peer,conta:account,conteudo:{text},digitacao:0,prazoMs:8000});
      const one=queued('queued before socket replacement 1');
      await wait(async()=> (await command({tipo:'fixture_presence_state'})).json.presenceStarted);
      const two=queued('queued before socket replacement 2');
      await sleep(80);
      await command({tipo:'fixture_replace_socket'});
      await wait(async()=> (await target.api('/api/whatsapp/numeros')).json.numeros.find(x=>x.id===n)?.status==='connected');
      await command({tipo:'fixture_release_presence'});
      const results=await Promise.all([one,two]);
      assert.ok(results.every(r=>r.json.ok===false&&/Sessão WhatsApp mudou/.test(r.json.erro)),JSON.stringify(results));
      assert.equal((await command({tipo:'fixture_attempts'})).json.attempts.length,0);
      console.log('PASS_WA_SOCKET_QUEUE no delivery from replaced socket');
    }
    if(disk){
      assert.equal((await target.api('/api/whatsapp/numeros/'+n+'/desconectar',{method:'POST'})).status,200);
      await close();
      target=await startTestServer({env:fixtureEnv});
      await connect();
    }
    const r=await target.api('/api/contacts/'+c.id+'/send',{method:'POST',body:{text:'HTTP reply'}});
    assert.equal(r.json.sent,true,r.text);
    assert.equal((await command({tipo:'fixture_attempts'})).json.attempts.at(-1).jid,peer);
    assert.equal((await target.api('/api/whatsapp/numeros/'+n+'/desconectar',{method:'POST'})).status,200);
    console.log(disk?'PASS_WA_ROUTE_DISK_RESTART persistent binding and private metadata':'PASS_WA_ROUTE_HTTP private metadata and manual delivery');
  }finally{
    await close();
    if(dataDir)fs.rmSync(dataDir,{recursive:true,force:true});
  }
}
