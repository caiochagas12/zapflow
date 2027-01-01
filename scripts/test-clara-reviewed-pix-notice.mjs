import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const disk=process.env.ZAPFLOW_TEST_MEMORY==='0';
if(process.env.NODE_ENV!=='test'||(!disk&&process.env.ZAPFLOW_TEST_MEMORY!=='1')||(disk&&(!fs.existsSync('/.dockerenv')||!/^\/tmp\/clara-review-eval-[\w-]+$/.test(process.env.ZAPFLOW_DATA_DIR||''))))throw new Error('isolated test only');
process.env.ZAPFLOW_SEED_EXAMPLES='0';
const {DATA_DIR,db,setSettingDaUnidade,unidadeAtualId}=await import('../server/db.mjs');
const {createCatalogProduct}=await import('../server/catalog-v3.mjs');
const {criarNumero,editarNumero}=await import('../server/wa-numeros.mjs');
const {handleInboundMessage,resumeAutomation}=await import('../server/inbound.mjs');
const {readClaraOrderRuntime}=await import('../server/clara-order-runtime.mjs');
const {pastaDeMidia}=await import('../server/media-storage.mjs');
await import('../server/kanban.mjs');await import('../server/operations-workspace.mjs');await import('../server/clara-pix-homologation.mjs');
const {decideClaraOrderReview}=await import('../server/clara-operational-order.mjs');
if(process.argv.includes('--verify-restart')){
  assert.ok(disk);
  const contact=db.prepare('SELECT id FROM contacts WHERE phone=?').get('556600002000');
  const note=db.prepare("SELECT id,meta_json FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraOrderDecision.action')='approve'").get(contact.id);
  const expected=JSON.parse(note.meta_json).claraOrderDecision.orderId;
  assert.deepEqual(decideClaraOrderReview(contact.id,note.id,'approve','fixture-operator'),{orderId:expected,deduplicated:true});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,8);
  const notice=db.prepare('SELECT id,responsavel_id FROM avisos WHERE chave=?').get('clara-production-ready:'+expected);
  assert.ok(notice);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM clara_operator_pix_receipts WHERE order_id=?').get(expected).n,3);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM avisos_whats WHERE aviso_id=? AND status='enviado'").get(notice.id).n,1);
  const {recordReviewedClaraProductionNotice}=await import('../server/clara-production-notice.mjs');
  setSettingDaUnidade('clara_production_operator_id',notice.responsavel_id);
  assert.equal(recordReviewedClaraProductionNotice(expected),false);
  console.log('PASS reviewed Pix provenance and unique notice persisted across restart');
  process.exit(0);
}
const numeroId=criarNumero({nome:'Fixture',cor:'#123456',provedor:'baileys'}).numero.id;
editarNumero(numeroId,{claraPilotMode:'order_review'});
setSettingDaUnidade('agent_routing',{mode:'single',primaryAgentId:'ag_sdr'});
setSettingDaUnidade('ai_config',{provider:'ollama',model:'qwen3.5:9b',baseUrl:'http://127.0.0.1:11434',autoReply:true});
setSettingDaUnidade('auto_reply_rules',{enabled:true,aiFallback:true,aiDebounceSec:0,welcome:{enabled:false},away:{enabled:false},keywords:[]});
setSettingDaUnidade('company_profile',{companyName:'Grafica Fixture',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'});
const product=createCatalogProduct({name:'Caneca personalizada',price:28,unit:'un',item_type:'service',track_stock:false,category:'Personalizados'});
const imageName='img_clara_review_fixture.png';
const actual='iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPUlEQVR4nO3NAQkAAAwDoPUvvbU4HLSA6YFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUTyPxkx2OsrwSn2FgAAAABJRU5ErkJggg==';
const folder=pastaDeMidia(unidadeAtualId());fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,imageName),Buffer.from(actual,'base64'));
let seq=0;
async function turn(phone,text,isImage=false){return handleInboundMessage({phone,numeroId,text,waId:'review-fixture-'+(++seq),send:async()=>({sent:true}),...(isImage?{meta:{imageUrl:'/api/media/'+imageName},imageDataUrl:'data:image/png;base64,'+actual}:{})});}
async function confirmed(phone,quantity=10){for(const [text,isImage] of [[`Quero ${quantity} canecas personalizadas.`],['Segue a arte.',true],['PIX'],['Retirada'],['Sim, confirmo.']]) await turn(phone,text,isImage); const contact=db.prepare('SELECT * FROM contacts WHERE phone=?').get(phone);const note=db.prepare("SELECT * FROM messages WHERE contact_id=? AND sender='note' ORDER BY rowid DESC LIMIT 1").get(contact.id);assert.ok(JSON.parse(note?.meta_json||'{}').claraOrderReview,'review note must bind exact accepted summary');return {contact,note};}
const first=await confirmed('556600002000');
assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,0);
const decide=({contact,note},action='approve')=>decideClaraOrderReview(contact.id,note.id,action,'fixture-operator');
const approved=decide(first);
assert.ok(approved.orderId);assert.equal(approved.deduplicated,false);
assert.deepEqual(decide(first),{orderId:approved.orderId,deduplicated:true});
assert.throws(()=>decide(first,'reject'));
const order=db.prepare('SELECT * FROM orders WHERE id=?').get(approved.orderId);assert.equal(order.deposit_required_cents,13750);assert.equal(order.op_stage,'recebido');assert.equal(order.total_amount,275);assert.equal(order.deadline_at,null);assert.equal(order.expected_delivery_at,null);assert.match(order.notes,/24h ap[oó]s pagamento do sinal/i);
const receivable=db.prepare("SELECT * FROM fin_entries WHERE origin_type='order' AND order_id=?").all(order.id);assert.equal(receivable.length,1);assert.equal(receivable[0].paid_cents,0);
assert.equal(db.prepare('SELECT COUNT(*) n FROM clara_pix_intents').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) n FROM fin_pix_charges').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) n FROM order_attachments WHERE order_id=?').get(order.id).n,1);

const {redeDb}=await import('../server/rede.mjs');
const {registerOrderFinancialRoutes,assertProductionAuthorized,authorizeProductionException}=await import('../server/order-financial-workflow.mjs');
const {registerFinanceV3Routes}=await import('../server/finance-routes-v3.mjs');
const {registerOrderAssetRoutes}=await import('../server/order-assets.mjs');
const {definirEnvioDeAvisos}=await import('../server/avisos.mjs');
const {uid}=await import('../server/db.mjs');
const now=new Date().toISOString();
const operator=uid('usr');
redeDb.prepare("INSERT INTO auth_users(id,name,email,role,password_hash,dono,ativo,created_at,updated_at) VALUES (?, 'Fixture operator', ?, 'admin', 'x', 1, 1, ?, ?)").run(operator,operator+'@fixture.test',now,now);
redeDb.prepare('INSERT INTO rede_avisos_whats(user_id,telefone,ativo,todos,atualizado_em) VALUES (?,?,1,0,?)').run(operator,'5500000000000',now);
setSettingDaUnidade('clara_production_operator_id',operator);
setSettingDaUnidade('clara_production_whatsapp_enabled',true);
const {salvarAjustes,lerAjuste}=await import('../server/ajustes.mjs');
salvarAjustes({'aviso.whatsapp':false});assert.equal(lerAjuste('aviso.whatsapp'),false);
const otherOperator=uid('usr');
redeDb.prepare("INSERT INTO auth_users(id,name,email,role,password_hash,dono,ativo,created_at,updated_at) VALUES (?, 'Other fixture owner', ?, 'admin', 'x', 1, 1, ?, ?)").run(otherOperator,otherOperator+'@fixture.test',now,now);
redeDb.prepare('INSERT INTO rede_avisos_whats(user_id,telefone,ativo,todos,atualizado_em) VALUES (?,?,1,1,?)').run(otherOperator,'5500000000001',now);
process.env.ZAPFLOW_AVISO_SEM_SILENCIO='1';
const outbound=[];
definirEnvioDeAvisos(async(phone,text,{numeroId})=>{if(text.includes("Pedido liberado para produ"))outbound.push({phone,text,numeroId});return {sent:true};});
const handlers=new Map();
const router={post:(route,fn)=>handlers.set(route,fn),get(){},patch(){},delete(){},put(){},use(){}};
registerOrderAssetRoutes(router);registerOrderFinancialRoutes(router);registerFinanceV3Routes(router);
function invoke(route,params,body,authType='session'){
  let status=200,value;
  const req={params,body,authUser:{id:operator},authType};
  const res={status(n){status=n;return this;},json(v){value=v;return this;}};
  handlers.get(route)(req,res);
  assert.ok(status<400,JSON.stringify(value));return value;
}
const line=db.prepare('SELECT id FROM order_lines WHERE order_id=?').get(order.id);
const attachment=db.prepare('SELECT id FROM order_attachments WHERE order_id=?').get(order.id);
const {artwork}=invoke('/api/orders/:id/lines/:lineId/artwork-versions',{id:order.id,lineId:line.id},{attachmentId:attachment.id});
const notices=()=>db.prepare("SELECT * FROM avisos WHERE chave=?").all('clara-production-ready:'+order.id);
assert.equal(notices().length,0,'no payment, no notice');
invoke('/api/orders/:id/artwork/:versionId/review',{id:order.id,versionId:artwork.id},{action:'approved'});
assert.equal(notices().length,0,'approved art alone is insufficient');
invoke('/api/orders/:id/payment',{id:order.id},{amount_cents:13749,method:'pix'});
assert.equal(notices().length,0,'one cent short is insufficient');
invoke('/api/finance/v3/entries/:id/payment',{id:receivable[0].id},{amount_cents:1,method:'pix'});
assert.equal(notices().length,1,'confirmed 50% plus approved art must produce one notice');
assert.equal(notices()[0].responsavel_id,operator);
assert.match(notices()[0].texto,/sinal confirmado/i);
assert.doesNotThrow(()=>assertProductionAuthorized(order.id,'em_producao'));
assert.equal(db.prepare('SELECT paid_cents FROM fin_entries WHERE id=?').get(receivable[0].id).paid_cents,13750);
assert.equal(db.prepare('SELECT op_stage FROM orders WHERE id=?').get(order.id).op_stage,'recebido','notice must not move production');
invoke('/api/orders/:id/payment',{id:order.id},{amount_cents:13750,method:'pix'});
assert.equal(notices().length,1,'final payment must not repeat notice');
await new Promise(resolve=>setTimeout(resolve,50));
assert.equal(outbound.length,1,'one WhatsApp dispatch');
assert.equal(outbound[0].phone,'5500000000000','only configured production operator');
assert.equal(outbound[0].numeroId,numeroId,'send from the order origin number');
assert.match(outbound[0].text,/sinal confirmado/i);
for (const message of [notices()[0].texto, outbound[0].text]) {
  assert.ok(!message.includes(order.id), 'production readiness must not disclose technical order identifiers');
  assert.match(message,/10.*Caneca/i);
  assert.match(message,/275,00/);
}
assert.equal(db.prepare("SELECT status FROM avisos_whats WHERE aviso_id=? AND user_id=?").get(notices()[0].id,operator)?.status,'enviado');
console.log('PASS reviewed customer order: operator-confirmed Pix threshold and approved art, exactly one notice');
async function nextOrder(phone){
  const c=await confirmed(phone), decision=decide(c), id=decision.orderId;
  const entry=db.prepare("SELECT id FROM fin_entries WHERE order_id=? AND origin_type='order'").get(id);
  const line=db.prepare('SELECT id FROM order_lines WHERE order_id=?').get(id);
  const attachment=db.prepare('SELECT id FROM order_attachments WHERE order_id=?').get(id);
  const {artwork}=invoke('/api/orders/:id/lines/:lineId/artwork-versions',{id,lineId:line.id},{attachmentId:attachment.id});
  return {id,entryId:entry.id,artworkId:artwork.id,phone};
}
const count=id=>db.prepare('SELECT COUNT(*) n FROM avisos WHERE chave=?').get('clara-production-ready:'+id).n;
const artApprove=o=>invoke('/api/orders/:id/artwork/:versionId/review',{id:o.id,versionId:o.artworkId},{action:'approved'});
const pay=(o,cents,method='pix',auth='session')=>invoke('/api/orders/:id/payment',{id:o.id},{amount_cents:cents,method},auth);
const defer=()=>new Promise(resolve=>setTimeout(resolve,50));

const paymentFirst=await nextOrder('556600002010');
assert.throws(()=>assertProductionAuthorized(paymentFirst.id,'em_producao'),e=>e.code==='DEPOSIT_REQUIRED');
assert.throws(()=>authorizeProductionException(paymentFirst.id,{actor:operator,actorRole:'owner',reason:'Fixture exception'}),e=>e.code==='DEPOSIT_REQUIRED');
pay(paymentFirst,13750);assert.equal(count(paymentFirst.id),0,'no art approval, no notice');
artApprove(paymentFirst);await defer();assert.equal(count(paymentFirst.id),1);assert.equal(outbound.length,2);

const withoutSession=await nextOrder('556600002011');
artApprove(withoutSession);pay(withoutSession,13750,'pix','api');await defer();
assert.equal(count(withoutSession.id),0,'payment ledger without authenticated operator receipt is not enough');
assert.throws(()=>assertProductionAuthorized(withoutSession.id,'em_producao'),e=>e.code==='DEPOSIT_REQUIRED');
assert.equal(outbound.length,2);

const wrongMethod=await nextOrder('556600002012');
artApprove(wrongMethod);pay(wrongMethod,13750,'credito');await defer();
assert.equal(count(wrongMethod.id),0,'card is not verified Pix');assert.equal(outbound.length,2);

const refunded=await nextOrder('556600002013');
pay(refunded,13750);
invoke('/api/orders/:id/refund',{id:refunded.id},{amount_cents:13750});
artApprove(refunded);await defer();assert.equal(count(refunded.id),0,'refunded signal blocks');
assert.throws(()=>assertProductionAuthorized(refunded.id,'em_producao'),e=>e.code==='DEPOSIT_REQUIRED');assert.equal(outbound.length,2);

const cancelled=await nextOrder('556600002014');
await turn(cancelled.phone,'Quero cancelar.');
pay(cancelled,13750);artApprove(cancelled);await defer();
assert.equal(count(cancelled.id),0,'cancellation remains under review');
assert.throws(()=>assertProductionAuthorized(cancelled.id,'em_producao'),e=>e.code==='DEPOSIT_REQUIRED');assert.equal(outbound.length,2);

const revoked=await nextOrder('556600002015');
pay(revoked,13750);
artApprove(revoked);
setSettingDaUnidade('clara_production_operator_id',null);
await defer();
assert.equal(count(revoked.id),1,'internal notice already persisted');
assert.equal(outbound.length,2,'revocation before dispatch prevents external delivery');
setSettingDaUnidade('clara_production_operator_id',operator);
setSettingDaUnidade('clara_production_whatsapp_enabled',false);
const off=await nextOrder('556600002016');
pay(off,13750);artApprove(off);await defer();
assert.equal(count(off.id),1,'internal alert when WhatsApp scope disabled');
assert.equal(outbound.length,2,'dedicated WhatsApp opt-in required');
assert.equal(lerAjuste('aviso.whatsapp'),false,'general notices remain off');
console.log('PASS payment/art in either order; wrong method, unverified actor, refund, cancellation and revoked recipient do not send');
console.log('PASS scoped production notification with general WhatsApp notices off; dedicated opt-in required');