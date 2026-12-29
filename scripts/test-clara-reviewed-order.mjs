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
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM fin_entries WHERE origin_type='order'").get().n,1);
  console.log('PASS review persisted across restart without duplicate');process.exit(0);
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
for(const [qty,hours,phone] of [[20,48,'556600002008'],[40,72,'556600002009']]){const candidate=await confirmed(phone,qty);const meta=JSON.parse(candidate.note.meta_json);const summary=db.prepare('SELECT body,meta_json FROM messages WHERE id=?').get(meta.claraOrderReview.summaryId);assert.equal(JSON.parse(summary.meta_json).claraQuote.deadlineHours,hours);assert.match(summary.body,new RegExp(hue(hours),'i'));assert.match(candidate.note.body,new RegExp(hue(hours),'i'));assert.equal(decide(candidate,'reject').orderId,null);}
function hue(hours){return hours+'h ap[oó]s pagamento do sinal';}
async function beginAnotherOrder(candidate){
  assert.notEqual(resumeAutomation(candidate.contact.id).scopeReviewBlocked,true);
  await turn(candidate.contact.phone,'Quero 2 canecas personalizadas.');
  const runtime=readClaraOrderRuntime(candidate.contact.id);
  assert.equal(runtime?.quantity,2);
  assert.ok(!runtime?.artwork?.received,'new order must not reuse previous artwork');
  assert.equal(runtime?.payment,null,'new order must not reuse previous payment');
  const reply=db.prepare("SELECT body,meta_json FROM messages WHERE contact_id=? AND sender='ai' ORDER BY rowid DESC LIMIT 1").get(candidate.contact.id);
  assert.ok(!JSON.parse(reply.meta_json).claraQuote,'new order must gather new facts before quotation');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);
}
await beginAnotherOrder(first);
const cancelled=await confirmed('556600002001');await turn(cancelled.contact.phone,'Quero cancelar.');assert.throws(()=>decide(cancelled));
const stale=await confirmed('556600002002');db.prepare('UPDATE products SET price=29 WHERE id=?').run(product.id);assert.throws(()=>decide(stale));db.prepare('UPDATE products SET price=28 WHERE id=?').run(product.id);
const off=await confirmed('556600002003');editarNumero(numeroId,{claraPilotMode:'off'});assert.throws(()=>decide(off));editarNumero(numeroId,{claraPilotMode:'order_review'});
const ambiguous=await confirmed('556600002004');const ar=JSON.parse(ambiguous.note.meta_json);db.prepare("UPDATE messages SET meta_json=json_set(meta_json,'$.ambiguous',json('true')) WHERE id=?").run(ar.claraOrderReview.summaryId);assert.throws(()=>decide(ambiguous));
const missing=await confirmed('556600002005');fs.unlinkSync(path.join(folder,imageName));assert.throws(()=>decide(missing));fs.writeFileSync(path.join(folder,imageName),Buffer.from(actual,'base64'));
const rollback=await confirmed('556600002007');
const beforeAttachments=db.prepare('SELECT COUNT(*) n FROM order_attachments').get().n;
const beforeFiles=fs.readdirSync(path.join(DATA_DIR,'media','orders'),{recursive:true}).filter(f=>String(f).endsWith('.png')).length;
db.exec("CREATE TRIGGER fixture_attach_abort BEFORE INSERT ON order_attachments BEGIN SELECT RAISE(ABORT,'fixture attachment failure'); END");
try{assert.throws(()=>decide(rollback),/fixture attachment failure/);}finally{db.exec('DROP TRIGGER fixture_attach_abort');}
assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);assert.equal(db.prepare("SELECT COUNT(*) n FROM fin_entries WHERE origin_type='order'").get().n,1);assert.equal(db.prepare('SELECT COUNT(*) n FROM order_attachments').get().n,beforeAttachments);
assert.equal(fs.readdirSync(path.join(DATA_DIR,'media','orders'),{recursive:true}).filter(f=>String(f).endsWith('.png')).length,beforeFiles);
assert.equal(JSON.parse(db.prepare('SELECT meta_json FROM messages WHERE id=?').get(rollback.note.id).meta_json).claraOrderDecision,undefined);
const rejected=await confirmed('556600002006');assert.equal(decide(rejected,'reject').orderId,null);assert.throws(()=>decide(rejected));await beginAnotherOrder(rejected);
assert.throws(()=>decideClaraOrderReview(first.contact.id,rejected.note.id,'approve','fixture-operator'));
assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);assert.equal(db.prepare("SELECT COUNT(*) n FROM fin_entries WHERE origin_type='order'").get().n,1);
console.log('PASS review note binds exact accepted summary; approval/idempotence, cancellation, stale price, off, ambiguous delivery, missing artwork, rejection; pending 50%, no payment/charge');
