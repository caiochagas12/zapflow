import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const disk=process.env.ZAPFLOW_TEST_MEMORY==='0';
if(process.env.NODE_ENV!=='test'||(!disk&&process.env.ZAPFLOW_TEST_MEMORY!=='1')||(disk&&(!fs.existsSync('/.dockerenv')||!/^\/tmp\/clara-review-eval-[\w-]+$/.test(process.env.ZAPFLOW_DATA_DIR||''))))throw new Error('isolated test only');
process.env.ZAPFLOW_SEED_EXAMPLES='0';
if(process.argv.includes('--verify-restart')||process.argv.includes('--crash-after-reserve')||process.argv.includes('--verify-interrupted')){
  assert.ok(disk,'restart needs isolated disk');
  const {db,unidadeAtualId}=await import('../server/db.mjs');
  await import('../server/kanban.mjs');await import('../server/operations-workspace.mjs');
  const {deliverArtworkForReview}=await import('../server/clara-artwork-delivery.mjs');
  const {handleInboundMessage}=await import('../server/inbound.mjs');
  const {receptionBinding}=await import('../server/clara-pilot.mjs');
  const rows=db.prepare('SELECT * FROM clara_artwork_deliveries ORDER BY rowid').all();
  if(process.argv.includes('--crash-after-reserve')){
    const {id:versionId,order_id:orderId}=db.prepare('SELECT v.id,l.order_id FROM artwork_versions v JOIN order_lines l ON l.id=v.order_line_id ORDER BY v.rowid DESC LIMIT 1').get();
    const previous=rows.at(-1),c=db.prepare('SELECT * FROM contacts WHERE id=?').get(previous.contact_id);
    const route={kind:'phone',identity:c.phone,peer:c.phone+'@s.whatsapp.net',unitId:unidadeAtualId(),numeroId:previous.numero_id,account:'5566900000000@s.whatsapp.net',generation:'fixture-generation'};
    const binding=receptionBinding(route);
    await deliverArtworkForReview(orderId,versionId,{actorId:'fixture-admin',actorSessionId:'fixture-admin-session',verifiedBinding:()=>binding,send:async({receptionCheck})=>{assert.ok(receptionCheck());process.exit(0);}});
    assert.fail('process must stop during send attempt');
  }
  if(process.argv.includes('--verify-interrupted')){
    const last=rows.at(-1);assert.equal(last.status,'sending');
    assert.equal((await deliverArtworkForReview(last.order_id,last.version_id,{actorId:'fixture-admin',actorSessionId:'fixture-admin-session',verifiedBinding:()=>assert.fail('No route needed to replay prior attempt'),send:async()=>assert.fail('No retry after interrupted send')})).status,'uncertain');
    assert.equal(db.prepare('SELECT status FROM clara_artwork_deliveries WHERE version_id=?').get(last.version_id).status,'sending');
    console.log('PASS_ARTWORK_DELIVERY_INTERRUPTED no blind resend after process exits during send');process.exit(0);
  }
  assert.deepEqual(rows.map(r=>r.status),['sent','uncertain','sent']);
  const last=rows.at(-1),c=db.prepare('SELECT * FROM contacts WHERE id=?').get(last.contact_id);
  const route={kind:'phone',identity:c.phone,peer:c.phone+'@s.whatsapp.net',unitId:unidadeAtualId(),numeroId:last.numero_id,account:'5566900000000@s.whatsapp.net',generation:'fixture-generation'};
  const binding=receptionBinding(route);
  const forbidden=async()=>assert.fail('Previous delivery must not be repeated');
  for(const row of rows){
    const result=await deliverArtworkForReview(row.order_id,row.version_id,{actorId:'fixture-admin',actorSessionId:'fixture-admin-session',verifiedBinding:()=>binding,send:forbidden});assert.equal(result.status,row.status);
  }
  const before=db.prepare("SELECT count(*) n FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraArtworkFeedback') IS NOT NULL").get(c.id).n;
  await handleInboundMessage({phone:c.phone,numeroId:last.numero_id,text:'Aprovado.',waId:'fixture-restart-feedback',waRoute:route,verifyReceptionBinding:()=>binding,receptionAdmission:{isolated:true},send:forbidden});
  const notes=db.prepare("SELECT meta_json FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraArtworkFeedback') IS NOT NULL ORDER BY rowid").all(c.id);
  assert.equal(notes.length,before+1);const latest=JSON.parse(notes.at(-1).meta_json).claraArtworkFeedback;assert.equal(latest.classification,'positive');assert.equal(latest.versionId,last.version_id);assert.equal(latest.deliveryMessageId,last.message_id);
  assert.equal(db.prepare('SELECT count(*) n FROM clara_artwork_approvals').get().n,0);
  console.log('PASS_ARTWORK_DELIVERY_RESTART durable sent/uncertain no repeats and feedback bound to latest delivered version');process.exit(0);
}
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
ligarIaSimulada({resposta:()=> 'Olá, como podemos ajudar?'});
const operator='fixture-admin', actorSessionId='fixture-admin-session';
const now=new Date().toISOString();
redeDb.prepare("INSERT INTO auth_users(id,name,email,role,password_hash,dono,ativo,created_at,updated_at) VALUES (?,?,?,'admin',?,1,1,?,?)").run(operator,'Fixture admin','private-commercial@fixture.test',hashPassword('FixturePassword123'),now,now);
redeDb.prepare('INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,created_at,last_seen_at) VALUES (?,?,?,?,?,?)').run(actorSessionId,operator,'fixture-private-commercial-hash',new Date(Date.now()+3600000).toISOString(),now,now);
const a='5566900000101', b='5566900000102', sent=[];
const route=phone=>({kind:'phone',identity:phone,peer:phone+'@s.whatsapp.net',unitId:unidadeAtualId(),numeroId,account:'5566900000000@s.whatsapp.net',generation:'fixture-generation'});
const binding=phone=>receptionBinding(route(phone));
let sequence=0;
const turn=(phone,text,sessionId=null,isImage=false)=>handleInboundMessage({phone,numeroId,text,waId:'private-commercial-'+(++sequence),waRoute:route(phone),verifyReceptionBinding:()=>binding(phone),receptionAdmission:{isolated:true,sessionId},send:async(reply)=>{sent.push({phone,reply});return {sent:true};},...(isImage?{meta:{imageUrl:'/api/media/'+imageName},imageDataUrl:'data:image/png;base64,'+actual}:{})});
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
for(const [text,isImage] of [['Quero 10 canecas personalizadas.',false],['Preciso que desenhe uma flor azul na arte da caneca.',false],['PIX',false],['Retirada',false]]) await turn(a,text,session.id,isImage);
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
salvarAjustes({'aviso.whatsapp':false});
setSettingDaUnidade('clara_production_operator_id',operator);
setSettingDaUnidade('clara_production_whatsapp_enabled',true);
redeDb.prepare('INSERT INTO rede_avisos_whats(user_id,telefone,ativo,todos,atualizado_em) VALUES (?,?,1,0,?)').run(operator,'5500000000000',now);
process.env.ZAPFLOW_AVISO_SEM_SILENCIO='1';
const notices=[];
definirEnvioDeAvisos(async(phone,text,{numeroId})=>{notices.push({phone,text,numeroId});return {sent:true};});
const exactAuthority={actorSessionId,binding:binding(a)};
assert.throws(()=>decideClaraOrderReview(contact,note.id,'approve',operator),/privada indisponivel/);
assert.throws(()=>decideClaraOrderReview(contact,note.id,'approve',operator,{...exactAuthority,binding:binding(b)}),/privada indisponivel/);
const decision=decideClaraOrderReview(contact,note.id,'approve',operator,exactAuthority);
assert.ok(decision.orderId);
assert.equal(db.prepare('SELECT total_amount FROM orders WHERE id=?').get(decision.orderId).total_amount,275);
assert.equal(db.prepare('SELECT deposit_required_cents FROM orders WHERE id=?').get(decision.orderId).deposit_required_cents,13750);
assert.equal(db.prepare('SELECT COUNT(*) n FROM order_attachments WHERE order_id=?').get(decision.orderId).n,0);
assert.match(db.prepare('SELECT notes FROM orders WHERE id=?').get(decision.orderId).notes,/desenhe uma flor azul/);
const {assertProductionAssetsReady}=await import('../server/order-assets.mjs');
assert.throws(()=>assertProductionAssetsReady(decision.orderId,'em_producao'));
assert.equal(db.prepare('SELECT COUNT(*) n FROM clara_pix_intents').get().n,0);
assert.deepEqual(decideClaraOrderReview(contact,note.id,'approve',operator,exactAuthority),{orderId:decision.orderId,deduplicated:true});
await turn(a,'Qual o valor total?',session.id);
assert.equal(sent.length,beforeConfirm+2,'one safe reply during artwork wait');
assert.match(sent.at(-1).reply,/275,00/);
assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);
console.log('PASS_ARTWORK_DESIGN_INTAKE exact bound operator approval, one order, one receivable, pending artwork and no automatic bank charge');
const {customerRequestsDesignBrief}=await import('../server/ai-order-checklist.mjs');
assert.equal(customerRequestsDesignBrief(['Preciso que desenhe uma flor azul na arte da caneca.']),true);
for(const text of ['Vocês fazem desenhos na arte?', 'Não quero que desenhe uma flor.', 'Quero 10 canecas personalizadas.', 'Já tenho a arte pronta.']) assert.equal(customerRequestsDesignBrief([text]),false,text);

// Continue the same text-only design order after the private session has closed.
// The operator creates the artwork, records the customer's approval and requests the signal.
const {sendApprovedClaraSignal,claraArtworkSignalStatus}=await import('../server/clara-artwork-signal.mjs');
const {registerOrderAssetRoutes,approvedClaraArtwork}=await import('../server/order-assets.mjs');
const routes=new Map();registerOrderAssetRoutes({post:(p,f)=>routes.set(p,f),get(){}});
function requestAsset(route,params,body,actor=operator,authType='session'){
 let status=200,out;
 routes.get(route)({params,body,authType,authUser:{id:actor}},{status(n){status=n;return this},json(v){out=v;return v}});
 return {status,out};
}
function asset(route,params,body){
 const r=requestAsset(route,params,body);assert.ok(r.status<400,JSON.stringify(r.out));return r.out;
}
const orderId=decision.orderId;
const ledger=()=>db.prepare("SELECT id,amount_cents,discount_cents,paid_cents,status FROM fin_entries WHERE order_id=?").all(orderId);
const beforeLedger=ledger();assert.equal(beforeLedger.length,1);assert.equal(beforeLedger[0].paid_cents,0);
const mustNotSend=async()=>assert.fail('No Pix transport without customer-approved design');
const dispatch=(send)=>sendApprovedClaraSignal(orderId,{actorId:operator,actorSessionId,verifiedBinding:()=>binding(a),send});
setSettingDaUnidade('pix_config',{key:'design-fixture@example.invalid',merchantName:'Grafica Fixture',city:'PAULISTA'});
assert.equal(claraArtworkSignalStatus(orderId),'awaiting_art');
assert.equal((await dispatch(mustNotSend)).status,'awaiting_art');
const lineId=db.prepare('SELECT id FROM order_lines WHERE order_id=?').get(orderId).id;
const attachment=asset('/api/orders/:id/attachments',{id:orderId},{filename:'arte-flor-azul.png',dataUrl:'data:image/png;base64,'+actual,orderLineId:lineId}).attachment;
const versionRoute='/api/orders/:id/lines/:lineId/artwork-versions';
const reviewRoute='/api/orders/:id/artwork/:versionId/review';
const newVersion=()=>asset(versionRoute,{id:orderId,lineId},{attachmentId:attachment.id}).artwork;
const review=(v,body)=>asset(reviewRoute,{id:orderId,versionId:v.id},body);
const v1=newVersion();
const spec=await import('../server/clara-artwork-delivery.mjs').catch(()=>null);
assert.equal(typeof spec?.deliverArtworkForReview,'function','RED_ARTWORK_HUMAN_SEND missing explicit durable operation');
let calls=0;
const dispatchArt=(v,send=async({phone,numeroId:out,text,image,receptionCheck})=>{
  assert.equal(phone,a);assert.equal(out,numeroId);assert.ok(receptionCheck());
  assert.equal(image.toString('base64'),actual);assert.match(text,/aprova/i);calls++;
  return {sent:true,waId:'fixture-artwork-delivery-'+calls};
},override={})=>spec.deliverArtworkForReview(orderId,v.id,{actorId:operator,actorSessionId,verifiedBinding:()=>binding(a),send,...override});
assert.equal((await dispatchArt(v1,undefined,{actorSessionId:'invalid'})).status,'blocked');
assert.equal(calls,0);
assert.equal((await dispatchArt(v1)).status,'sent');
assert.equal((await dispatchArt(v1)).status,'sent');assert.equal(calls,1);
assert.equal((await dispatch(mustNotSend)).status,'awaiting_art');
const feedback=()=>db.prepare("SELECT meta_json FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraArtworkFeedback') IS NOT NULL ORDER BY rowid").all(contact).map(r=>JSON.parse(r.meta_json).claraArtworkFeedback);
const before=sent.length;
await turn(b,'Aprovado.');assert.equal(feedback().length,0);
await turn(a,'Gostei, mas troca a cor.');assert.equal(feedback().at(-1)?.classification,'negative');
await turn(a,'Acho que sim.');assert.equal(feedback().at(-1)?.classification,'ambiguous');
await turn(a,'Gostei, pode fazer assim.');assert.equal(feedback().at(-1)?.classification,'positive');
assert.equal(feedback().at(-1)?.versionId,v1.id);
assert.equal(sent.length,before);assert.equal((await dispatch(mustNotSend)).status,'awaiting_art');
const v2=newVersion();
assert.equal((await dispatchArt(v1)).status,'sent');assert.equal(calls,1);
await turn(a,'Aprovado.');assert.equal(feedback().length,3);
assert.equal((await dispatchArt(v2,async()=>{throw Error('transport result unknown')})).status,'uncertain');
assert.equal((await dispatchArt(v2,mustNotSend)).status,'uncertain');
assert.equal(db.prepare('SELECT count(*) n FROM clara_artwork_approvals').get().n,0);
assert.deepEqual(ledger(),beforeLedger);
console.log('PASS_REAL_ARTWORK_DELIVERY fake adapter only, scoped confirmed version, duplicate/uncertain terminal, internal feedback, no payment');
if(disk){
  const v3=newVersion();assert.equal((await dispatchArt(v3)).status,'sent');
  const {spawnSync}=await import('node:child_process');const {fileURLToPath}=await import('node:url');
  const result=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--verify-restart'],{env:process.env,stdio:'inherit'});
  assert.equal(result.status,0,'restart failed');
  const v4=newVersion();assert.ok(v4.id);
  const interrupted=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--crash-after-reserve'],{env:process.env,stdio:'inherit'});assert.equal(interrupted.status,0);
  const verified=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--verify-interrupted'],{env:process.env,stdio:'inherit'});assert.equal(verified.status,0);
}