import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
if(process.env.NODE_ENV!=='test'||process.env.ZAPFLOW_TEST_MEMORY!=='0'||!fs.existsSync('/.dockerenv')||!/^\/tmp\/clara-review-eval-[\w-]+$/.test(process.env.ZAPFLOW_DATA_DIR||''))throw new Error('isolated disk Docker EVAL only');
process.env.ZAPFLOW_SEED_EXAMPLES='0';
const phase=process.argv[2];
const root=process.env.ZAPFLOW_DATA_DIR;
if(!phase){
  assert.equal(fs.existsSync(root),false,'fresh synthetic database required');
  for(const p of ['seed','approve','deliver','verify']){
    const r=spawnSync(process.execPath,[fileURLToPath(import.meta.url),p],{env:process.env,stdio:'inherit'});
    assert.equal(r.status,0,p+' failed');
  }
  console.log('PASS_CLARA_ARTWORK_SIGNAL_RESTART: four independent processes; pending approval, approved state, one delivery, and uncertain state durably persisted');
  process.exit(0);
}
if(phase==='seed'){
const {DATA_DIR,db,setSettingDaUnidade,unidadeAtualId}=await import('../server/db.mjs');
const {createCatalogProduct}=await import('../server/catalog-v3.mjs');
const {criarNumero,editarNumero}=await import('../server/wa-numeros.mjs');
const {handleInboundMessage,resumeAutomation}=await import('../server/inbound.mjs');
const {readClaraOrderRuntime}=await import('../server/clara-order-runtime.mjs');
const {pastaDeMidia}=await import('../server/media-storage.mjs');
await import('../server/kanban.mjs');await import('../server/operations-workspace.mjs');await import('../server/clara-pix-homologation.mjs');
const {decideClaraOrderReview}=await import('../server/clara-operational-order.mjs');
const numeroId=criarNumero({nome:'Fixture',cor:'#123456',provedor:'baileys'}).numero.id;
editarNumero(numeroId,{claraPilotMode:'isolated_reception',respostaAutomatica:false});
setSettingDaUnidade('agent_routing',{mode:'single',primaryAgentId:'ag_sdr'});
setSettingDaUnidade('ai_config',{provider:'ollama',model:'qwen3.5:9b',baseUrl:'http://127.0.0.1:11434',autoReply:true});
setSettingDaUnidade('auto_reply_rules',{enabled:false,aiFallback:false,aiDebounceSec:0,welcome:{enabled:false},away:{enabled:false},keywords:[]});
setSettingDaUnidade('company_profile',{companyName:'Grafica Fixture',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'});
const product=createCatalogProduct({name:'Caneca personalizada',price:28,unit:'un',item_type:'service',track_stock:false,category:'Personalizados'});
const imageName='img_clara_review_fixture.png';
const actual='iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPUlEQVR4nO3NAQkAAAwDoPUvvbU4HLSA6YFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUTyPxkx2OsrwSn2FgAAAABJRU5ErkJggg==';
const folder=pastaDeMidia(unidadeAtualId());fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,imageName),Buffer.from(actual,'base64'));
const {changeReceptionSession,receptionBinding,numberAutomationAllowed}=await import('../server/clara-pilot.mjs');
const {redeDb}=await import('../server/rede.mjs');
const {hashPassword}=await import('../server/auth-security.mjs');
const {ligarIaSimulada}=await import('./lib/ia-simulada.mjs');
const real=process.argv.includes('--real-private-qwen');
let modelCalls=0,modelReplies=0,modelBlocked=false;
const modelRequests=[];
if(!real)ligarIaSimulada({resposta:()=> 'Olá, como podemos ajudar?'});
else {
  if(disk||fs.existsSync('/.dockerenv'))throw new Error('real private EVAL requires isolated host memory');
  const initial=globalThis.fetch,base='http://127.0.0.1:11434';
  try{const tags=await initial(base+'/api/tags',{signal:AbortSignal.timeout(10000),redirect:'error'});assert.ok(tags.ok&&(await tags.json()).models.some(m=>m.name==='qwen3.5:9b'));}
  catch{console.error('BLOCKED: Qwen local indisponível.');process.exit(2);}
  globalThis.fetch=async(input,init)=>{
    const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
    if(url.href!==base+'/api/chat'||++modelCalls>6){modelBlocked=true;throw new Error('Rede ou orçamento fora da qualificação local');}
    modelRequests.push(JSON.parse(init.body));
    try{const result=await initial(input,{...init,redirect:'error'});if(result.ok&&Boolean((await result.clone().json()).message?.content?.trim()))modelReplies++;else modelBlocked=true;return result;}
    catch(error){modelBlocked=true;throw error;}
  };
  setSettingDaUnidade('company_profile',{companyName:'Gráfica Horizonte',whatWeDo:'Canecas personalizadas',toneOfVoice:'Cordial e direta',serviceRules:'Atendemos empresas e pessoas físicas. Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. O prazo conta após o sinal de 50%. Desconto via PIX: R$ 5,00 por pedido.'});
}
const operator='fixture-admin', actorSessionId='fixture-admin-session';
const now=new Date().toISOString();
redeDb.prepare("INSERT INTO auth_users(id,name,email,role,password_hash,dono,ativo,created_at,updated_at) VALUES (?,?,?,'admin',?,1,1,?,?)").run(operator,'Fixture admin','private-commercial@fixture.test',hashPassword('FixturePassword123'),now,now);
redeDb.prepare('INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,created_at,last_seen_at) VALUES (?,?,?,?,?,?)').run(actorSessionId,operator,'fixture-private-commercial-hash',new Date(Date.now()+3600000).toISOString(),now,now);
const a='5566900000101', b='5566900000102', sent=[];
const route=phone=>({kind:'phone',identity:phone,peer:phone+'@s.whatsapp.net',unitId:unidadeAtualId(),numeroId,account:'5566900000000@s.whatsapp.net',generation:'fixture-generation'});
const binding=phone=>receptionBinding(route(phone));
let sequence=0;
const turn=async(phone,text,sessionId=null,isImage=false)=>{const result=await handleInboundMessage({phone,numeroId,text,waId:'private-commercial-'+(++sequence),waRoute:route(phone),verifyReceptionBinding:()=>binding(phone),receptionAdmission:{isolated:true,sessionId},send:async(reply)=>{sent.push({phone,reply});if(real)console.log(JSON.stringify({turn:text,reply}));return {sent:true};},...(isImage?{meta:{imageUrl:'/api/media/'+imageName},imageDataUrl:'data:image/png;base64,'+actual}:{})});if(real&&sessionId){const c=db.prepare('SELECT id FROM contacts WHERE phone=?').get(phone)?.id;const note=c&&db.prepare("SELECT body FROM messages WHERE contact_id=? AND sender='note' ORDER BY rowid DESC LIMIT 1").get(c)?.body;console.log(JSON.stringify({turn:text,completed:result?.ai===true,paused:Boolean(result?.paused),note:result?.paused?note:undefined}));}return result;};
await turn(a,'Quero 99 canecas antigas.');
await turn(b,'Olá');
const contact=db.prepare('SELECT id FROM contacts WHERE phone=?').get(a).id;
const other=db.prepare('SELECT id FROM contacts WHERE phone=?').get(b).id;
assert.equal(numberAutomationAllowed(contact,numeroId),false);
const act=(c,phone,action,sessionId,purpose)=>changeReceptionSession(c,numeroId,{actorId:operator,actorSessionId,action,sessionId,binding:binding(phone),purpose});
act(contact,a,'authorize',null,'mug_order_review');
const session=act(contact,a,'start').session;
assert.throws(()=>act(other,b,'authorize',null,'mug_order_review'));
await turn(b,'Quero 1 caneca');
assert.equal(sent.length,0,'other contact stays manual');
if(real){
 await turn(a,'Oi, tudo bem?',session.id);assert.equal(sent.at(-1)?.reply,'Olá, como podemos ajudar?');
 await turn(a,'Vocês atendem empresas?',session.id);assert.match(sent.at(-1)?.reply||'',/empresas/i);
 await turn(a,'Vocês fazem canecas personalizadas?',session.id);assert.match(sent.at(-1)?.reply||'',/caneca/i);
 await turn(a,'Quanto fica duas canecas?',session.id);assert.match(sent.at(-1)?.reply||'',/56,00/);
 await turn(a,'Qual o prazo para ficarem prontas?',session.id);assert.match(sent.at(-1)?.reply||'',/24\s*(?:h|horas)/i);
 await turn(a,'Preciso de um presente para um evento de família. Como podemos conversar?',session.id);assert.ok(sent.at(-1)?.reply);
}
for(const [text,isImage] of [['Quero 10 canecas personalizadas.',false],['Segue a arte.',true],['PIX',false],['Retirada',false]]) await turn(a,text,session.id,isImage);
const summary=db.prepare("SELECT id,body,meta_json FROM messages WHERE contact_id=? AND sender='ai' ORDER BY rowid DESC LIMIT 1").get(contact);
assert.match(summary?.body||'',/275,00/,'correct total must ignore prior conversation');
const beforeConfirm=sent.length;
await turn(a,'Sim, confirmo.',session.id);
const note=db.prepare("SELECT id,meta_json FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraOrderReview.summaryId')=?").get(contact,summary.id);
assert.ok(note,'RED_PRIVATE_COMMERCIAL_REVIEW expected exact scoped order review');
const {resumeReceptionSession}=await import('../server/inbound.mjs');
assert.equal((await resumeReceptionSession(contact,numeroId,session.id,()=>binding(a),async()=>assert.fail('pending order must not resume'))).ok,false);
assert.equal(sent.length,beforeConfirm+1,'one acknowledgement before human review');
assert.match(sent.at(-1).reply,/Recebemos seu pedido/i);
assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,0,'no automatic order before human approval');
assert.equal(db.prepare('SELECT COUNT(*) n FROM fin_entries').get().n,0);
assert.equal(numberAutomationAllowed(other,numeroId),false);
console.log('PASS_PRIVATE_COMMERCIAL_REVIEW scoped summary and acceptance, single acknowledgement then silent review, unrelated contacts untouched');const {definirEnvioDeAvisos}=await import('../server/avisos.mjs');
const {salvarAjustes}=await import('../server/ajustes.mjs');
salvarAjustes({'aviso.whatsapp':false,'aviso.whatsapp_por_hora':100});
setSettingDaUnidade('clara_production_operator_id',operator);
setSettingDaUnidade('clara_production_whatsapp_enabled',true);
redeDb.prepare('INSERT INTO rede_avisos_whats(user_id,telefone,ativo,todos,atualizado_em) VALUES (?,?,1,0,?)').run(operator,'5500000000000',now);
process.env.ZAPFLOW_AVISO_SEM_SILENCIO='1';
const notices=[];
definirEnvioDeAvisos(async(phone,text,{numeroId})=>{notices.push({phone,text,numeroId});return {sent:true};});
const exactAuthority={actorSessionId,binding:binding(a)};
assert.throws(()=>decideClaraOrderReview(contact,note.id,'approve',operator),/privada indisponivel/);
assert.throws(()=>decideClaraOrderReview(contact,note.id,'approve',operator,{...exactAuthority,binding:binding(b)}),/privada indisponivel/);
setSettingDaUnidade('pix_config',{key:'fixture@example.invalid',merchantName:'Grafica Fixture',city:'PAULISTA'});
const decision=decideClaraOrderReview(contact,note.id,'approve',operator,{...exactAuthority,requestPix:true});
assert.ok(decision.orderId);
assert.equal(decision.paymentRequestPending,false,'no Pix before approval');
assert.equal(decision.paymentRequestStatus,'awaiting_art');
const orderNotice=id=>db.prepare('SELECT * FROM avisos WHERE chave=?').get('clara-order-registered:'+id);
const stagedNotice=orderNotice(decision.orderId);
assert.ok(stagedNotice);assert.match(stagedNotice.texto,/pendente/i);
assert.doesNotMatch(stagedNotice.texto,/ord_[a-f0-9]+/i);
const {sendApprovedClaraSignal,claraArtworkSignalStatus}=await import('../server/clara-artwork-signal.mjs');
const {registerOrderAssetRoutes}=await import('../server/order-assets.mjs');
const assets=new Map();registerOrderAssetRoutes({post:(p,f)=>assets.set(p,f),get(){}});
function invokeArt(route,params,body){
 let status=200,out;assets.get(route)({params,body,authType:'session',authUser:{id:operator}},{status(n){status=n;return this;},json(v){out=v;return v;}});
 assert.ok(status<400,JSON.stringify(out));return out;
}
function approveArt(id,source='supplied_ready'){
 const line=db.prepare('SELECT id FROM order_lines WHERE order_id=?').get(id);
 const attachment=db.prepare('SELECT id FROM order_attachments WHERE order_id=?').get(id);
 const art=invokeArt('/api/orders/:id/lines/:lineId/artwork-versions',{id,lineId:line.id},{attachmentId:attachment.id}).artwork;
 invokeArt('/api/orders/:id/artwork/:versionId/review',{id,versionId:art.id},{action:'approved',approvalSource:source});return art;
}

assert.equal(decision.paymentRequestStatus,'awaiting_art');
act(contact,a,'revoke',session.id);
const cases=[{id:decision.orderId,phone:a,contact}];
for(const phone of ['5566900000103','5566900000104','5566900000105']){
 await turn(phone,'Oi');
 const recipient=db.prepare('SELECT id FROM contacts WHERE phone=?').get(phone).id;
 act(recipient,phone,'authorize',null,'mug_order_review');
 const session=act(recipient,phone,'start').session;
 for(const [body,img] of [['Quero 10 canecas personalizadas.',false],['Segue a arte.',true],['PIX',false],['Retirada',false],['Sim, confirmo.',false]])await turn(phone,body,session.id,img);
 const note=db.prepare("SELECT id FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraOrderReview.privateSessionId')=?").get(recipient,session.id);
 assert.ok(note);
 const result=decideClaraOrderReview(recipient,note.id,'approve',operator,{actorSessionId,binding:binding(phone),requestPix:true});
 assert.ok(result.orderId);cases.push({id:result.orderId,phone,contact:recipient});act(recipient,phone,'revoke',session.id);
}
function snapshots(id){
 const order=db.prepare('SELECT id,total_amount,deposit_required_cents FROM orders WHERE id=?').get(id);
 const ledger=db.prepare("SELECT id,amount_cents,discount_cents,paid_cents FROM fin_entries WHERE order_id=?").all(id);
 assert.equal(ledger.length,1);assert.equal(ledger[0].paid_cents,0);assert.equal(order.deposit_required_cents,13750);
 return {order,ledger};
}
for(const c of cases){
 c.original=snapshots(c.id);
 assert.equal(claraArtworkSignalStatus(c.id),'awaiting_art');
}
assert.equal(db.prepare('SELECT count(*) n FROM clara_artwork_pix_delivery').get().n,0);
fs.writeFileSync(path.join(root,'restart-state.json'),JSON.stringify({cases,numeroId,operator,actorSessionId}));
console.log('PASS_RESTART_SEED: four uncharged pending orders on original ledger');
process.exit(0);
}
const {db,unidadeAtualId,setSettingDaUnidade}=await import('../server/db.mjs');
await import('../server/kanban.mjs');await import('../server/operations-workspace.mjs');
const {sendApprovedClaraSignal,claraArtworkSignalStatus}=await import('../server/clara-artwork-signal.mjs');
const {registerOrderAssetRoutes}=await import('../server/order-assets.mjs');
const {receptionBinding,changeReceptionSession}=await import('../server/clara-pilot.mjs');
const {cases,numeroId,operator,actorSessionId}=JSON.parse(fs.readFileSync(path.join(root,'restart-state.json'),'utf8'));
const route=phone=>({kind:'phone',identity:phone,peer:phone+'@s.whatsapp.net',unitId:unidadeAtualId(),numeroId,account:'5566900000000@s.whatsapp.net',generation:'fixture-generation'});
const dispatch=(c,send)=>sendApprovedClaraSignal(c.id,{actorId:operator,actorSessionId,verifiedBinding:()=>receptionBinding(route(c.phone)),send});
const mustNotSend=async()=>assert.fail('unexpected transport side effect');
for(const c of cases){
 assert.deepEqual({...db.prepare('SELECT id,total_amount,deposit_required_cents FROM orders WHERE id=?').get(c.id)},c.original.order);
 assert.deepEqual(db.prepare('SELECT id,amount_cents,discount_cents,paid_cents FROM fin_entries WHERE order_id=?').all(c.id).map(row=>({...row})),c.original.ledger);
}
assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,cases.length);
assert.equal(db.prepare('SELECT count(*) n FROM fin_pix_charges').get().n,0);
if(phase==='approve'){
 const {handleInboundMessage}=await import('../server/inbound.mjs');
 const c=cases[0],bind=()=>receptionBinding(route(c.phone)),responses=[];
 const receive=async(sessionId,waId)=>handleInboundMessage({phone:c.phone,numeroId,text:'Qual o valor total?',waId,waRoute:route(c.phone),verifyReceptionBinding:bind,receptionAdmission:{isolated:true,sessionId},send:async reply=>{responses.push(reply);return {sent:true,waId:'restart-informational-reply'};}});
 await receive(null,'receipt-no-new-grant');assert.equal(responses.length,0,'restart never reopens previous lease');
 const auth={actorId:operator,actorSessionId,binding:bind(),purpose:'mug_order_review'};
 changeReceptionSession(c.contact,numeroId,{...auth,action:'authorize'});
 const live=changeReceptionSession(c.contact,numeroId,{...auth,action:'start'}).session;
 await receive(live.id,'receipt-fresh-grant');assert.equal(responses.length,1);assert.match(responses[0],/275,00/);
 changeReceptionSession(c.contact,numeroId,{...auth,action:'revoke',sessionId:live.id});
 assert.equal(db.prepare('SELECT count(*) n FROM orders').get().n,cases.length);
 console.log('PASS_RESTART_INFORMATION: old lease silent, newly authorized session replies to persisted order without duplication');
 assert.equal(db.prepare('SELECT count(*) n FROM clara_artwork_pix_delivery').get().n,0);
 const routes=new Map();registerOrderAssetRoutes({post:(p,f)=>routes.set(p,f),get(){}});
 function invoke(route,params,body){
  let status=200,out;routes.get(route)({params,body,authType:'session',authUser:{id:operator}},{status(n){status=n;return this},json(v){out=v;return v}});
  assert.ok(status<400,JSON.stringify(out));return out;
 }
 for(const [i,c] of cases.entries()){
  assert.equal(claraArtworkSignalStatus(c.id),'awaiting_art');
  assert.equal((await dispatch(c,mustNotSend)).status,'awaiting_art');
  const line=db.prepare('SELECT id FROM order_lines WHERE order_id=?').get(c.id);
  const attachment=db.prepare('SELECT id FROM order_attachments WHERE order_id=?').get(c.id);
  const v=invoke('/api/orders/:id/lines/:lineId/artwork-versions',{id:c.id,lineId:line.id},{attachmentId:attachment.id}).artwork;
  invoke('/api/orders/:id/artwork/:versionId/review',{id:c.id,versionId:v.id},{action:'approved',approvalSource:i?'customer_approved':'supplied_ready'});
  assert.equal(claraArtworkSignalStatus(c.id),'ready');
 }
 console.log('PASS_RESTART_APPROVE: approval pending persisted and both explicit human decisions recorded');
}else if(phase==='deliver'){
 let count=0;
 for(const [i,c] of cases.entries()){
  let calls=0;
  assert.equal(claraArtworkSignalStatus(c.id),'ready');
  const result=await dispatch(c,async({phone,text,image,receptionCheck})=>{
   assert.equal(phone,c.phone);assert.equal(receptionCheck(),true);count++;calls++;
   if(calls===1){
    assert.match(text,/137,50/);assert.doesNotMatch(text,/000201|fixture@example\.invalid|ord_[a-f0-9]+/i);
    assert.equal(image.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    if(i===1)return {sent:true}; // No receipt: never try the copy.
    if(i===3)setSettingDaUnidade('guardrails_config',{pausa:{ligado:true}});
    return {sent:true,waId:'restart-qr-'+i};
   }
   assert.equal(image,null);assert.match(text,/^000201.*5406137\.50.*6304[0-9A-F]{4}$/);
   assert.match(text,/fixture@example\.invalid/);assert.doesNotMatch(text,/[\r\n]|ord_[a-f0-9]+/i);
   return i===2?{sent:false,ambiguous:true}:{sent:true,waId:'restart-copy-'+i};
  });
  assert.equal(result.status,i?'uncertain':'sent');
  assert.equal(calls,[2,1,2,1][i]);
 }
 assert.equal(count,6);
 console.log('PASS_RESTART_DELIVER: separate code, ambiguous QR/copy and revoked authority never retried');
}else if(phase==='verify'){
 for(const [i,c] of cases.entries()){
  const row=db.prepare('SELECT * FROM clara_artwork_pix_delivery WHERE order_id=?').get(c.id);
  assert.equal(row.status,i?'uncertain':'sent');
  assert.equal((await dispatch(c,mustNotSend)).status,row.status);
  const message=db.prepare('SELECT body,meta_json FROM messages WHERE id=?').get(row.message_id);
  const meta=JSON.parse(message.meta_json);
  assert.equal(meta.sent,i!==1);assert.equal(meta.pix.amount,137.5);assert.equal(meta.pix.txid,row.txid);
  assert.ok(meta.pix.brCode.includes('5406137.50'));assert.doesNotMatch(meta.pix.brCode,/ord_[a-f0-9]+/i);
  assert.doesNotMatch(message.body,/000201|fixture@example\.invalid|ord_[a-f0-9]+/i);
  assert.equal(db.prepare("SELECT count(*) n FROM messages WHERE json_extract(meta_json,'$.claraPaymentRequest')=1 AND json_extract(meta_json,'$.orderId')=?").get(c.id).n,1);
  const copies=db.prepare("SELECT body,meta_json FROM messages WHERE json_extract(meta_json,'$.claraPaymentCopy')=1 AND json_extract(meta_json,'$.orderId')=?").all(c.id);
  assert.equal(copies.length,i===0||i===2?1:0);
  if(copies.length){
   assert.equal(copies[0].body,meta.pix.brCode);
   assert.equal(JSON.parse(copies[0].meta_json).sent,i===0);
   assert.equal(JSON.parse(copies[0].meta_json).qrMessageId,row.message_id);
  }
 }
 assert.equal(db.prepare('SELECT count(*) n FROM clara_artwork_pix_delivery').get().n,cases.length);
 console.log('PASS_RESTART_VERIFY: no duplicate send, same order and ledger, QR metadata persisted, ambiguous attempt terminal');
}else assert.fail('unknown phase');
process.exit(0);
