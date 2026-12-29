import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
assert.equal(process.env.NODE_ENV,'test');
assert.equal(process.env.ZAPFLOW_TEST_MEMORY,'1');
const phone='556600001111';
const lid='123456780000011@lid';
const pn=phone+'@s.whatsapp.net';
const normal='556600001112@s.whatsapp.net';
const bare='123456780000012@lid';
if(process.env.WA_NUMERO_ID){
  const ev=new EventEmitter();
  const attempts=[];
  globalThis.__fixtureSocket={
    ev,user:{id:'556600001110@s.whatsapp.net',name:'Fixture'},
    async sendMessage(jid,content){
      attempts.push({jid,text:content.text});
      // Only an observed address is accepted by this synthetic transport.
      if(![lid,normal,bare].includes(jid)) throw new Error('bad-request');
      return {key:{id:'fixture-out-'+attempts.length}};
    },
    end(){},async logout(){}
  };
  const fake=Buffer.from(`
    export default function makeWASocket(){setImmediate(()=>globalThis.__fixtureSocket.ev.emit('connection.update',{connection:'open'}));return globalThis.__fixtureSocket;}
    export const DisconnectReason={};
    export async function useMultiFileAuthState(){return {state:{},saveCreds(){}};}
    export async function fetchLatestBaileysVersion(){return {version:[2,1,0]};}
    export async function downloadMediaMessage(){throw new Error('fixture does not download');}
  `).toString('base64');
  registerHooks({resolve(specifier,context,next){
    if(specifier==='@whiskeysockets/baileys') return {url:'data:text/javascript;base64,'+fake,shortCircuit:true};
    return next(specifier,context);
  }});
  process.on('message',cmd=>{
    if(cmd.tipo==='fixture_inbound'){
      ev.emit('messages.upsert',{type:'notify',messages:[{key:{id:cmd.id+'-fixture-in',remoteJid:cmd.remote,...(cmd.senderPn?{senderPn:cmd.senderPn}:{}),fromMe:false},pushName:'Fixture',message:{conversation:'Ola'}}]});
      process.send({tipo:'resposta',id:cmd.id,ok:true});
    }
    if(cmd.tipo==='fixture_attempts')process.send({tipo:'resposta',id:cmd.id,ok:true,attempts});
  });
  await import('../server/wa-worker.mjs');
}else{
  const {startTestServer}=await import('./lib/servidor-de-teste.mjs');
  const t=await startTestServer({env:{ZAPFLOW_WA_WORKER:fileURLToPath(import.meta.url),ZAPFLOW_SEED_EXAMPLES:'0'}});
  const {api}=t;
  async function wait(fn){
    for(let i=0;i<100;i++){const v=await fn();if(v)return v;await new Promise(r=>setTimeout(r,50));}
    assert.fail('fixture wait expired');
  }
  try{
    const create=await api('/api/whatsapp/numeros',{method:'POST',body:{nome:'Fixture',cor:'#123456',provedor:'baileys',respostaAutomatica:false}});
    assert.equal(create.status,200,create.text);
    const id=create.json.numero.id;
    assert.equal((await api('/api/whatsapp/numeros/'+id+'/conectar',{method:'POST'})).status,200);
    await wait(async()=> (await api('/api/whatsapp/numeros')).json.numeros.find(n=>n.id===id)?.status==='connected');
    const cmd=body=>api('/api/_teste/wa/'+id,{method:'POST',body});
    const observations=[];
    for(const [label,remote,senderPn,identity] of [
      ['ordinary',normal,null,normal.split('@')[0]],['lid-only',bare,null,bare.split('@')[0]],['lid-with-pn',lid,pn,phone]
    ]){
      assert.equal((await cmd({tipo:'fixture_inbound',remote,senderPn})).json.ok,true);
      const contact=await wait(async()=> (await api('/api/contacts')).json.find(c=>c.phone===identity));
      assert.equal(contact.wa_numero_id,id);
      await wait(async()=> (await api('/api/contacts/'+contact.id+'/messages')).json.some(m=>m.sender==='client'));
      const text='Fixture resposta '+label;
      const sent=await api('/api/contacts/'+contact.id+'/send',{method:'POST',body:{text}});
      const message=(await api('/api/contacts/'+contact.id+'/messages')).json.find(m=>m.sender==='human'&&m.body===text);
      assert.ok(message,'human response persisted');
      const attempt=(await cmd({tipo:'fixture_attempts'})).json.attempts.find(a=>a.text===text);
      observations.push({label,used:attempt?.jid,expected:remote,sent:sent.json.sentViaWhatsApp??sent.json.sent,waId:message.meta.waId??null,reason:message.meta.reason??null});
    }
    console.log('LID_MANUAL_OBSERVATIONS',JSON.stringify(observations));
    for(const o of observations){assert.equal(o.used,o.expected,`manual reply must use observed remote address: ${o.label}`);assert.equal(o.sent,true);assert.ok(o.waId);}
    console.log('PASS_LID_MANUAL_REMOTE_ADDRESS');
  }finally{await t.stop();}
}
