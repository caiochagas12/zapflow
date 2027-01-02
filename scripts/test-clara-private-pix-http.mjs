import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
const art='iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPUlEQVR4nO3NAQkAAAwDoPUvvbU4HLSA6YFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUTyPxkx2OsrwSn2FgAAAABJRU5ErkJggg==';
assert.equal(process.env.NODE_ENV,'test');assert.equal(process.env.ZAPFLOW_TEST_MEMORY,'1');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(fn,label){for(let i=0;i<300;i++){const result=await fn();if(result)return result;await sleep(40);}assert.fail(label);}
if(process.env.WA_NUMERO_ID){
 const ev=new EventEmitter(),attempts=[],held=[];let hold=false;
 const original=process.send.bind(process);
 process.send=(m,...args)=>hold&&m?.tipo==='permitir-envio'?(held.push(m),true):original(m,...args);
 globalThis.__fixtureSocket={ev,user:{id:'5566900000000@s.whatsapp.net',name:'Fixture'},async presenceSubscribe(){},async sendPresenceUpdate(){},async sendMessage(jid,content){attempts.push({jid,text:content.text||content.caption,image:content.image?Buffer.from(content.image).toString('base64'):null});return {key:{id:'fixture-out-'+attempts.length}};},end(){},async logout(){}};
 globalThis.__fixtureArt=Buffer.from(art,'base64');
 const fake=Buffer.from("export default function makeWASocket(){setImmediate(()=>globalThis.__fixtureSocket.ev.emit('connection.update',{connection:'open'}));return globalThis.__fixtureSocket;} export const DisconnectReason={restartRequired:515}; export async function useMultiFileAuthState(){return {state:{},saveCreds(){}};} export async function fetchLatestBaileysVersion(){return {version:[2,1,0]};} export async function downloadMediaMessage(){return [globalThis.__fixtureArt];}").toString('base64');
 registerHooks({resolve(spec,ctx,next){return spec==='@whiskeysockets/baileys'?{url:'data:text/javascript;base64,'+fake,shortCircuit:true}:next(spec,ctx);}});
 process.on('message',cmd=>{
  const ack=extra=>original({tipo:'resposta',id:cmd.id,ok:true,...extra});
  if(cmd.tipo==='fixture_in'){const message=cmd.art?{imageMessage:{mimetype:'image/png',caption:cmd.text,fileLength:globalThis.__fixtureArt.length}}:{conversation:cmd.text};ev.emit('messages.upsert',{type:'notify',messages:[{key:{remoteJid:cmd.phone+'@s.whatsapp.net',fromMe:false,id:cmd.waId},pushName:'Fixture',message}]});ack();}
  if(cmd.tipo==='fixture_attempts')ack({attempts,held:held.length});
  if(cmd.tipo==='fixture_hold'){hold=true;ack();}
  if(cmd.tipo==='fixture_release'){hold=false;while(held.length)original(held.shift());ack();}
 });
 await import('../server/wa-worker.mjs');
}else{
 const {startTestServer}=await import('./lib/servidor-de-teste.mjs');
 const t=await startTestServer({env:{ZAPFLOW_WA_WORKER:fileURLToPath(import.meta.url),ZAPFLOW_SEED_EXAMPLES:'0',ZAPFLOW_LIMITE_API:'5000',NODE_OPTIONS:'--import='+new URL('./lib/test-network-isolation.mjs',import.meta.url).href}});
 let number;
 try{
  const unit=(await t.api('/api/rede')).json.unidadeAtual.id,headers={'x-zapflow-unidade':unit};
  const api=async(path,method='GET',body)=>{const r=await t.api(path,{method,headers,body});assert.ok(r.status<300,r.text);return r.json;};
  number=(await api('/api/whatsapp/numeros','POST',{nome:'Fixture HTTP',cor:'#123456',provedor:'baileys'})).numero.id;
  await api('/api/whatsapp/numeros/'+number,'PATCH',{claraPilotMode:'isolated_reception',respostaAutomatica:false});
  await api('/api/settings/auto-reply','POST',{enabled:false,aiFallback:false,aiDebounceSec:0,welcome:{enabled:false},away:{enabled:false},keywords:[]});
  await api('/api/settings/ai','POST',{provider:'ollama',model:'fixture-no-network',baseUrl:'http://127.0.0.1:11434',autoReply:true});
  await api('/api/company-profile','PUT',{companyName:'Grafica Fixture',whatWeDo:'Canecas personalizadas',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'});
  await api('/api/catalog/v3/products','POST',{name:'Caneca personalizada',price:28,unit:'un',item_type:'service',track_stock:false,category:'Personalizados'});
  await api('/api/settings/pix','POST',{key:'fixture@example.invalid',merchantName:'Grafica Fixture',city:'PAULISTA'});
  await api('/api/whatsapp/numeros/'+number+'/conectar','POST');
  await wait(async()=> (await api('/api/whatsapp/numeros')).numeros.find(n=>n.id===number)?.status==='connected','fake connection');
  const cmd=body=>api('/api/_teste/wa/'+number,'POST',body);
  const attempts=async()=> (await cmd({tipo:'fixture_attempts'})).attempts;
  const rows=async contact=>{const r=await api('/api/contacts/'+contact.id+'/messages?notas=1');return Array.isArray(r)?r:r.messages;};
  let serial=0;
  const inbound=async(phone,text,art=false)=>{await sleep(30);await cmd({tipo:'fixture_in',phone,text,art,waId:'fixture-in-'+(++serial)});};
  async function prepare(phone){
    await inbound(phone,'Olá');
    const contact=await wait(async()=> (await api('/api/contacts')).find(c=>c.phone===phone),'contact observed');
    const endpoint='/api/contacts/'+contact.id+'/clara-reception-session';
    await wait(async()=> (await api(endpoint+'?numeroId='+number)).eligible===true,'binding verified');
    const auth=await api(endpoint,'POST',{numeroId:number,action:'authorize',purpose:'mug_order_review'});
    assert.equal(auth.grantedPurpose,'mug_order_review');
    const started=await api(endpoint,'POST',{numeroId:number,action:'start'});assert.equal(started.session.purpose,'mug_order_review');
    for(const [text,art] of [['Quero 10 canecas personalizadas.',false],['Segue a arte.',true],['PIX',false],['Retirada',false]]){
      const before=(await attempts()).length;await inbound(phone,text,art);await wait(async()=> (await attempts()).length>before,'reply '+text);
    }
    const last=(await attempts()).at(-1);assert.match(last.text,/275,00/);assert.match(last.text,/137,50/);
    const beforeConfirm=(await attempts()).length;await inbound(phone,'Sim, confirmo.');
    const review=await wait(async()=> (await rows(contact)).find(m=>m.meta?.claraOrderReview?.privateSessionId===started.session.id),'private commercial review');
    await wait(async()=> (await attempts()).length>beforeConfirm,'RED_HTTP_ACCEPTANCE_ACK no acknowledgement after scoped review');
    const acknowledged=await attempts();
    assert.equal(acknowledged.length,beforeConfirm+1,'one acknowledgement before operator approval');
    assert.equal(acknowledged.at(-1).jid,phone+'@s.whatsapp.net');
    assert.match(acknowledged.at(-1).text,/recebemos.*pedido/i);
    assert.doesNotMatch(acknowledged.at(-1).text,/registrado|pix|ord_/i);
    assert.equal(acknowledged.at(-1).image,null);
    const n=acknowledged.length;
    return {phone,contact,endpoint,sessionId:started.session.id,n,review,reviewRoute:'/api/contacts/'+contact.id+'/clara-order-review',body:{noteId:review.id,action:'approve',requestPix:true}};
  }
  async function register(fixture){
    const result=await api(fixture.reviewRoute,'POST',fixture.body);
    assert.equal(result.paymentRequestStatus,'awaiting_art');
    assert.equal((await attempts()).length,fixture.n,'no deposit before artwork approval, even with old requestPix');
    const awaiting=await api(fixture.endpoint+'?numeroId='+number);
    assert.equal(awaiting.authorized,true);
    assert.equal(awaiting.session.id,fixture.sessionId,'same bounded lease remains for safe artwork-wait information');
    const path='/api/orders/'+result.orderId;
    assert.equal((await api(path+'/clara-pix-signal')).status,'awaiting_art');
    assert.equal((await api(path+'/clara-pix-signal','POST')).status,'awaiting_art');
    const generic=await t.api('/api/finance/v3/pix-charges',{method:'POST',headers,body:{amount:137.50,order_id:result.orderId}});
    assert.equal(generic.status,409,'generic order-linked Pix cannot bypass artwork approval');
    const shortcut=await t.api('/api/contacts/'+fixture.contact.id+'/pix',{method:'POST',headers,body:{amount:275}});
    assert.equal(shortcut.status,409,'conversation shortcut cannot request the full total before approval');
    assert.equal((await attempts()).length,fixture.n);
    const assets=(await api(path+'/attachments')).attachments;
    const version=(await api(path+'/lines/'+assets[0].order_line_id+'/artwork-versions','POST',{attachmentId:assets[0].id})).artwork;
    assert.equal((await api(path+'/clara-pix-signal')).status,'awaiting_art');
    await api(path+'/artwork/'+version.id+'/review','POST',{action:'approved'});
    assert.equal((await api(path+'/clara-pix-signal')).status,'awaiting_art','generic approval does not attest ready art');
    return {path,version,result,assets};
  }
  const first=await prepare('5566900000198'), order=await register(first);
  await api(order.path+'/artwork/'+order.version.id+'/review','POST',{action:'approved',approvalSource:'supplied_ready'});
  assert.equal((await api(order.path+'/clara-pix-signal')).status,'ready');
  const result=await api(order.path+'/clara-pix-signal','POST');
  assert.equal(result.status,'sent');
  const sends=await attempts();assert.equal(sends.length,first.n+2);
  const qr=sends.at(-2),copy=sends.at(-1);
  assert.equal(qr.jid,first.phone+'@s.whatsapp.net');assert.equal(copy.jid,qr.jid);
  assert.match(qr.text,/137,50/);assert.doesNotMatch(qr.text,/000201|fixture@example\.invalid|ord_[a-f0-9]+/i);
  assert.equal(Buffer.from(qr.image,'base64').subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.ok(!copy.image);const payload=copy.text;
  assert.match(payload,/^000201.*5406137\.50.*6304[0-9A-F]{4}$/);assert.match(payload,/fixture@example\.invalid/);
  assert.doesNotMatch(payload,/[\r\n]|ord_[a-f0-9]+/i);
  let crc=0xffff;
  for(const ch of payload.slice(0,-4)){crc^=ch.charCodeAt(0)<<8;for(let i=0;i<8;i++)crc=((crc&0x8000)?((crc<<1)^0x1021):crc<<1)&0xffff;}
  assert.equal(payload.slice(-4),crc.toString(16).toUpperCase().padStart(4,'0'));
  const QRCode=(await import('qrcode')).default;
  assert.deepEqual(Buffer.from(qr.image,'base64'),await QRCode.toBuffer(payload,{width:240,margin:1}));
  const retry=await api(first.reviewRoute,'POST',first.body);assert.equal(retry.orderId,order.result.orderId);
  assert.equal((await api(order.path+'/clara-pix-signal','POST')).status,'sent');
  assert.equal((await attempts()).length,first.n+2);
  assert.equal((await api('/api/finance/v3/entries')).entries[0].paid_cents,0);
  console.log('PASS_PRIVATE_PIX_HTTP artwork provenance, exact QR and separate raw code, one scoped request and no paid ledger');
  await api(first.endpoint,'POST',{numeroId:number,action:'revoke',sessionId:first.sessionId});
  assert.equal((await api(first.endpoint+'?numeroId='+number)).authorized,false);
  const second=await prepare('5566900000199'), order2=await register(second);
  await api(order2.path+'/artwork/'+order2.version.id+'/review','POST',{action:'approved',approvalSource:'customer_approved'});
  await cmd({tipo:'fixture_hold'});
  const approval=t.api(order2.path+'/clara-pix-signal',{method:'POST',headers});let early=false;approval.then(()=>{early=true;});
  await wait(async()=>{if(early)assert.fail('request returned before worker permission');return (await cmd({tipo:'fixture_attempts'})).held===1;},'worker permission held');
  await api(order2.path+'/lines/'+order2.assets[0].order_line_id+'/artwork-versions','POST',{attachmentId:order2.assets[0].id});
  await cmd({tipo:'fixture_release'});
  const revoked=await approval;assert.equal(revoked.status,200);assert.notEqual(revoked.json.status,'sent');
  assert.equal((await attempts()).length,second.n);
  assert.notEqual((await api(order2.path+'/clara-pix-signal','POST')).status,'sent');
  console.log('PASS_PRIVATE_PIX_HTTP_REVOKE newer pending version while waiting for worker permission, no duplicate');
 }finally{if(number)await t.api('/api/whatsapp/numeros/'+number+'/desconectar',{method:'POST',body:{}});t.stop();}
}