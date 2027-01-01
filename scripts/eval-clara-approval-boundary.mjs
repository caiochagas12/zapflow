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

const {pastaDeMidia}=await import('../server/media-storage.mjs');
await import('../server/kanban.mjs');await import('../server/operations-workspace.mjs');await import('../server/clara-pix-homologation.mjs');
const {decideClaraOrderReview}=await import('../server/clara-operational-order.mjs');
function assertBoundaryCounts(total){
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,total);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM fin_entries WHERE origin_type='order'").get().n,total);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM order_attachments').get().n,total);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM clara_pix_intents').get().n,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM fin_pix_charges').get().n,0);
}
const phase=process.argv[2];
const phone='556600002000';
const lookupContact=()=>db.prepare('SELECT * FROM contacts WHERE phone=?').get(phone);
const latestQuote=contact=>db.prepare("SELECT id,body,meta_json FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraQuote') IS NOT NULL ORDER BY rowid DESC LIMIT 1").get(contact.id);
function verifyQuote(summary,quantity,total){const quote=JSON.parse(summary.meta_json).claraQuote;assert.equal(quote.items[0].quantity,quantity);assert.equal(quote.totalCents,total);assert.equal(quote.payment,'PIX');assert.equal(quote.deadlineHours,24);assert.equal(quote.text,summary.body);}
if(phase==='--boundary-http-final'){
  assert.ok(disk);const contact=lookupContact();
  const notes=db.prepare("SELECT id,meta_json FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraOrderReview') IS NOT NULL ORDER BY rowid").all(contact.id);assert.equal(notes.length,2);assertBoundaryCounts(2);
  const {startTestServer}=await import('./lib/servidor-de-teste.mjs');
  const instance=await startTestServer({env:{ZAPFLOW_TEST_MEMORY:'0',ZAPFLOW_DATA_DIR:DATA_DIR,ZAPFLOW_SEED_EXAMPLES:'0',NODE_OPTIONS:''}});
  try{for(const [i,note] of notes.entries()){const meta=JSON.parse(note.meta_json);const order=db.prepare('SELECT * FROM orders WHERE id=?').get(meta.claraOrderDecision.orderId);assert.equal(order.client_request_id,'clara_'+meta.claraOrderReview.summaryId);assert.equal(order.total_amount,[275,51][i]);assert.equal(order.deposit_required_cents,[13750,2550][i]);const r=await instance.api('/api/contacts/'+contact.id+'/clara-order-review',{method:'POST',body:{noteId:note.id,action:'approve'}});assert.equal(r.status,200,r.text);assert.equal(r.json.orderId,order.id);assert.equal(r.json.deduplicated,true);}assertBoundaryCounts(2);console.log('PASS_APPROVAL_BOUNDARY_FINAL_RESTART orders=2 replays=2 new_effects=0');}finally{await instance.stopAndWait();}process.exit(0);
}
if(process.argv.includes('--boundary-restart')||process.argv.includes('--boundary-http-check')||process.argv.includes('--boundary-http-restart')){
  assert.ok(disk);
  const contact=db.prepare('SELECT * FROM contacts WHERE phone=?').get('556600002000');
  const notes=db.prepare("SELECT id,meta_json FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraOrderReview') IS NOT NULL ORDER BY rowid").all(contact.id);
  assert.equal(notes.length,2);
  const [first,second]=notes.map(n=>({...n,meta:JSON.parse(n.meta_json)}));
  const firstOrder=first.meta.claraOrderDecision.orderId;
  verifyQuote(db.prepare('SELECT * FROM messages WHERE id=?').get(first.meta.claraOrderReview.summaryId),10,27500);
  verifyQuote(db.prepare('SELECT * FROM messages WHERE id=?').get(second.meta.claraOrderReview.summaryId),2,5100);
  assert.equal(second.meta.claraOrderDecision,undefined);
  assert.ok(Date.parse(contact.ai_paused_until)>Date.now());
  assertBoundaryCounts(1);
  const http=process.argv.some(a=>a.startsWith('--boundary-http-'));
  let instance;
  try {
    if(http){
      const {startTestServer}=await import('./lib/servidor-de-teste.mjs');
      instance=await startTestServer({env:{ZAPFLOW_TEST_MEMORY:'0',ZAPFLOW_DATA_DIR:DATA_DIR,ZAPFLOW_SEED_EXAMPLES:'0',NODE_OPTIONS:''}});
      const route='/api/contacts/'+contact.id+'/clara-order-review';
      const denied=await instance.novoCliente()(route,{method:'POST',body:{noteId:second.id,action:'approve'}});
      assert.ok([401,403].includes(denied.status),denied.text);
      assertBoundaryCounts(1);
      assert.equal(JSON.parse(db.prepare('SELECT meta_json FROM messages WHERE id=?').get(second.id).meta_json).claraOrderDecision,undefined);
      if(process.argv.includes('--boundary-http-check')){
        console.log('PASS_APPROVAL_BOUNDARY_HTTP_PENDING unauthorized rejected; first=1 second=0');
        await instance.stopAndWait();const base=instance.base;instance=undefined;
        for(let i=0;i<100;i++){try{await fetch(base+'/api/health',{signal:AbortSignal.timeout(100)});}catch{process.exit(0);}await new Promise(r=>setTimeout(r,25));}
        throw new Error('fixture did not stop');
      }
    }
    const decide=async note=>{
      if(!instance)return decideClaraOrderReview(contact.id,note.id,'approve','fixture-operator');
      const r=await instance.api('/api/contacts/'+contact.id+'/clara-order-review',{method:'POST',body:{noteId:note.id,action:'approve'}});
      assert.equal(r.status,200,r.text);assert.equal(r.json.ok,true);return {orderId:r.json.orderId,deduplicated:r.json.deduplicated};
    };
  assert.deepEqual(await decide(first),{orderId:firstOrder,deduplicated:true});
  assertBoundaryCounts(1);
  const accepted=await decide(second);
  assert.ok(accepted.orderId);assert.notEqual(accepted.orderId,firstOrder);assert.equal(accepted.deduplicated,false);
  assertBoundaryCounts(2);
  assert.deepEqual(await decide(second),{orderId:accepted.orderId,deduplicated:true});
  assert.deepEqual(await decide(first),{orderId:firstOrder,deduplicated:true});
  assertBoundaryCounts(2);
  assert.deepEqual(db.prepare('SELECT total_amount FROM orders ORDER BY total_amount').all().map(r=>r.total_amount),[51,275]);
  console.log('PASS_APPROVAL_BOUNDARY_RESTART first=1 second=1 replay=0 receivables=2 attachments=2 charges=0');
  }finally{if(instance)await instance.stopAndWait();}
  process.exit(0);
}
assert.ok(disk && ['--boundary-intent','--boundary-first','--boundary-second'].includes(phase));
let numeroId;
if(phase==='--boundary-intent'){
numeroId=criarNumero({nome:'Fixture',cor:'#123456',provedor:'baileys'}).numero.id;
editarNumero(numeroId,{claraPilotMode:'order_review'});
setSettingDaUnidade('agent_routing',{mode:'single',primaryAgentId:'ag_sdr'});
setSettingDaUnidade('ai_config',{provider:'ollama',model:'qwen3.5:9b',baseUrl:'http://127.0.0.1:11434',autoReply:true});
setSettingDaUnidade('auto_reply_rules',{enabled:true,aiFallback:true,aiDebounceSec:0,welcome:{enabled:false},away:{enabled:false},keywords:[]});
setSettingDaUnidade('company_profile',{companyName:'Grafica Fixture',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'});
const product=createCatalogProduct({name:'Caneca personalizada',price:28,unit:'un',item_type:'service',track_stock:false,category:'Personalizados'});
}else{numeroId=lookupContact().wa_numero_id;}
const imageName='img_clara_review_fixture.png';
const actual='iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPUlEQVR4nO3NAQkAAAwDoPUvvbU4HLSA6YFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUTyPxkx2OsrwSn2FgAAAABJRU5ErkJggg==';
const folder=pastaDeMidia(unidadeAtualId());if(phase==='--boundary-intent'){fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,imageName),Buffer.from(actual,'base64'));}else assert.ok(fs.existsSync(path.join(folder,imageName)));
let seq=0;
async function turn(phone,text,isImage=false){return handleInboundMessage({phone,numeroId,text,waId:'review-fixture-'+phase+'-'+(++seq),send:async()=>({sent:true}),...(isImage?{meta:{imageUrl:'/api/media/'+imageName},imageDataUrl:'data:image/png;base64,'+actual}:{})});}
async function confirmed(phone,quantity=10){for(const [text,isImage] of [[`Quero ${quantity} canecas personalizadas.`],['Segue a arte.',true],['PIX'],['Retirada'],['Sim, confirmo.']]) await turn(phone,text,isImage); const contact=db.prepare('SELECT * FROM contacts WHERE phone=?').get(phone);const note=db.prepare("SELECT * FROM messages WHERE contact_id=? AND sender='note' ORDER BY rowid DESC LIMIT 1").get(contact.id);assert.ok(JSON.parse(note?.meta_json||'{}').claraOrderReview,'review note must bind exact accepted summary');return {contact,note};}
if(phase==='--boundary-intent'){
  for(const [text,isImage] of [['Quero 10 canecas personalizadas.'],['Segue a arte.',true],['PIX'],['Retirada']]) await turn(phone,text,isImage);
  verifyQuote(latestQuote(lookupContact()),10,27500);
  assertBoundaryCounts(0);
  console.log('PASS_APPROVAL_BOUNDARY_INTENT quantity=10 total=27500 no_order');process.exit(0);
}
const contact=lookupContact();
if(phase==='--boundary-first'){
  const quote=latestQuote(contact);verifyQuote(quote,10,27500);assertBoundaryCounts(0);
  await turn(phone,'Sim, confirmo.');
  const note=db.prepare("SELECT id,meta_json FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraOrderReview.summaryId')=?").get(contact.id,quote.id);assert.ok(note);
  const approved=decideClaraOrderReview(contact.id,note.id,'approve','fixture-operator');
  assert.ok(approved.orderId);assert.equal(approved.deduplicated,false);assertBoundaryCounts(1);
  console.log('PASS_APPROVAL_BOUNDARY_FIRST_COMMIT orders=1');process.exit(0);
}
const first=db.prepare("SELECT id,meta_json FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraOrderDecision.action')='approve'").get(contact.id);
const firstOrder=JSON.parse(first.meta_json).claraOrderDecision.orderId;
assertBoundaryCounts(1);assert.deepEqual(decideClaraOrderReview(contact.id,first.id,'approve','fixture-operator'),{orderId:firstOrder,deduplicated:true});assertBoundaryCounts(1);
assert.notEqual(resumeAutomation(contact.id).scopeReviewBlocked,true);
const second=await confirmed(phone,2);
assert.notEqual(second.note.id,first.id);
assert.equal(JSON.parse(second.note.meta_json).claraOrderDecision,undefined);
assert.ok(Date.parse(db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(contact.id).ai_paused_until)>Date.now());
assertBoundaryCounts(1);
console.log('PASS_APPROVAL_BOUNDARY_PENDING first=1 second=0 review=required receivables=1 attachments=1 charges=0');
process.exit(0);