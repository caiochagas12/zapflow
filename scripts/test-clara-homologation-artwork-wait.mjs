import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
if(process.env.NODE_ENV!=='test'||process.env.ZAPFLOW_TEST_MEMORY!=='1')throw new Error('Synthetic memory EVAL only');
process.env.ZAPFLOW_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'clara-artwork-wait-fixture-'));
process.env.ZAPFLOW_SEED_EXAMPLES='0';
process.env.ZAPFLOW_CLARA_HOMOLOGATION_UNIT='uni_clara_fixture';
process.env.HOST='127.0.0.1';
const listener=net.createServer();
await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
process.env.PORT=String(listener.address().port);
await new Promise(resolve=>listener.close(resolve));
const base='http://127.0.0.1:'+process.env.PORT;
const art='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPUlEQVR4nO3NAQkAAAwDoPUvvbU4HLSA6YFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUTyPxkx2OsrwSn2FgAAAABJRU5ErkJggg==';
const originalFetch=globalThis.fetch;
globalThis.fetch=async(input,init)=>{
  const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
  if(url.origin===base)return originalFetch(input,init);
  throw new Error('EVAL forbids external transport or model: '+url.origin);
};
await import('../server/index.mjs');
const {db,naUnidade,setSettingDaUnidade}=await import('../server/db.mjs');
const {redeDb,ID_UNIDADE_PRINCIPAL,bancoDaUnidade}=await import('../server/rede.mjs');
const {createCatalogProduct}=await import('../server/catalog-v3.mjs');
const jar=new Map(),unit='uni_clara_fixture',other='uni_other_fixture',principal=ID_UNIDADE_PRINCIPAL;
const tables=['orders','order_lines','fin_entries','order_attachments'];
const phaseOne=process.argv.includes('--phase-one');
const snapshot=id=>naUnidade(id,()=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])));
const orders=id=>snapshot(id).orders;
async function api(route,{method='GET',body,unit:scope}={}){
  const response=await fetch(base+route,{method,headers:{'Content-Type':'application/json',Origin:base,Cookie:[...jar].map(([k,v])=>k+'='+v).join('; '),...(scope?{'x-zapflow-unidade':scope}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  for(const header of response.headers.getSetCookie()){const [key,value]=header.split(';')[0].split('=');jar.set(key,value);}
  return {status:response.status,json:await response.json()};
}
async function setupContact(scope,label){
  const r=await api('/api/contacts',{method:'POST',unit:scope,body:{name:'EVAL '+label,phone:'556600000101'}});
  assert.equal(r.status,200);return r.json.id;
}
async function textTurn(scope,id,text){
  const r=await api('/api/contacts/'+id+'/send',{method:'POST',unit:scope,body:{mode:'simulate_client',text}});
  assert.equal(r.status,200,JSON.stringify(r));return r.json;
}
try{
  const auth={name:'Owner EVAL',email:'owner@fixture.test',password:'FixturePass123!'};
  await api('/api/auth/setup',{method:'POST',body:auth});
  if(!(await api('/api/auth/status')).json.authenticated)await api('/api/auth/login',{method:'POST',body:{email:auth.email,password:auth.password}});
  assert.equal((await api('/api/auth/status')).json.authenticated,true);
  const company=redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id=?').get(principal).empresa_id,now=new Date().toISOString();
  for(const id of [unit,other]){
    redeDb.prepare('INSERT INTO rede_unidades(id,empresa_id,nome,arquivo,criado_em,atualizado_em) VALUES (?,?,?,?,?,?)').run(id,company,id,id+'.sqlite',now,now);
    bancoDaUnidade(id);
  }
  naUnidade(unit,()=>{
    setSettingDaUnidade('clara_autonomous_order_enabled',true);
    setSettingDaUnidade('auto_reply_rules',{enabled:true,aiFallback:true,aiDebounceSec:0,welcome:{enabled:false},away:{enabled:false},keywords:[]});
    setSettingDaUnidade('ai_config',{provider:'ollama',model:'qwen3.5:9b',baseUrl:'http://127.0.0.1:11434',autoReply:true});
    setSettingDaUnidade('company_profile',{companyName:'Fixture',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'});
    createCatalogProduct({name:'Caneca personalizada',price:28,unit:'un',item_type:'service',track_stock:false,category:'Personalizados'});
  });
  naUnidade(unit,()=>{setSettingDaUnidade('clara_pix_homologation_enabled',true);setSettingDaUnidade('clara_pix_homologation_provider','simulated');});
  if(phaseOne){
    const operator=redeDb.prepare('SELECT id FROM auth_users WHERE dono=1 AND ativo=1').get().id;
    redeDb.prepare('INSERT INTO rede_avisos_whats(user_id,telefone,ativo,todos,atualizado_em) VALUES(?,?,1,0,?)').run(operator,'5500000000000',now);
    naUnidade(unit,()=>setSettingDaUnidade('clara_production_operator_id',operator));
    const {definirEnvioDeAvisos}=await import('../server/avisos.mjs');
    definirEnvioDeAvisos(async()=>{throw new Error('No external delivery in phase one EVAL');});
  }
  const id=await setupContact(unit,'arte sob revisao');
  if(phaseOne){assert.match((await textTurn(unit,id,'Oi, bom dia!')).aiReply?.replyText||'',/olá|bom dia/i);assert.match((await textTurn(unit,id,'Quanto ficam 10 canecas e qual o prazo?')).aiReply?.replyText||'',/280,00.*24h/s);}
  await textTurn(unit,id,'Quero 10 canecas personalizadas.');
  await textTurn(unit,id,'Preciso que desenhe uma flor azul na arte da caneca.');
  await textTurn(unit,id,'PIX');
  const summary=await textTurn(unit,id,'Retirada');
  assert.match(summary.aiReply?.replyText||'',/10 unidades.*275,00/s,'RED_HOMOLOGATION_DESIGN_SUMMARY');
  const confirm=await textTurn(unit,id,'Sim, confirmo.');
  assert.match(confirm.aiReply?.replyText||'',/Recebemos seu pedido/i);
  assert.equal(orders(unit).length,0,'RED_HOMOLOGATION_REVIEW no autonomous order');
  assert.equal(snapshot(unit).fin_entries.length,0);
  const note=naUnidade(unit,()=>db.prepare("SELECT id,meta_json FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraOrderReview.homologation')=1").get(id));
  assert.ok(note,'operator review visible');
  if(phaseOne){const pending=naUnidade(unit,()=>db.prepare("SELECT titulo,texto FROM avisos WHERE cliente_id=? AND tipo='clara_order_review_pending'").all(id));assert.equal(pending.length,1,'RED_PHASE_ONE_NOTICE');assert.match(pending[0].texto,/10.*275,00/s);}
  const invalid=await api('/api/contacts/'+id+'/clara-order-review',{method:'POST',unit:other,body:{noteId:note.id,action:'approve'}});
  assert.ok(invalid.status>=400);assert.equal(orders(other).length,0);
  const approval=await api('/api/contacts/'+id+'/clara-order-review',{method:'POST',unit,body:{noteId:note.id,action:'approve'}});
  assert.equal(approval.status,200,JSON.stringify(approval));assert.ok(approval.json.orderId);
  assert.equal(orders(unit).length,1);assert.equal(snapshot(unit).fin_entries.length,1);
  assert.equal(orders(unit)[0].total_amount,275);assert.equal(orders(unit)[0].deposit_required_cents,13750);
  assert.equal(snapshot(unit).order_attachments.length,0);
  if(process.argv.includes('--edited-order')){
    // A synthetic legacy edit changes the line, while the original total remains unchanged.
    naUnidade(unit,()=>db.prepare('UPDATE order_lines SET ordered_qty=ordered_qty+1 WHERE order_id=?').run(approval.json.orderId));
    const stopped=await textTurn(unit,id,'Qual o prazo?');
    assert.ok(!stopped.aiReply?.replyText,'RED_EDITED_ORDER_WAIT changed frozen item must not receive stale commercial information');
    assert.equal(orders(unit).length,1);assert.equal(snapshot(unit).fin_entries.length,1);
    assert.equal(naUnidade(unit,()=>db.prepare("SELECT count(*) n FROM messages WHERE json_extract(meta_json,'$.claraHomologationPixRequest')=1").get().n),0);
    console.log('PASS_EDITED_ORDER_WAIT frozen item change requires review with no commercial side effect');process.exit(0);
  }
  const info=await textTurn(unit,id,'Qual o valor total?');
  assert.match(info.aiReply?.replyText||'',/275,00/);
  assert.match((await textTurn(unit,id,'Como está a arte?')).aiReply?.replyText||'',/equipe.*arte/i);
  assert.match((await textTurn(unit,id,'Me manda o Pix')).aiReply?.replyText||'',/aprovação da arte/i);
  assert.equal(orders(unit).length,1);
  assert.equal(snapshot(unit).fin_entries.length,1);
  assert.equal(naUnidade(unit,()=>db.prepare("SELECT count(*) n FROM messages WHERE json_extract(meta_json,'$.claraHomologationPixRequest')=1").get().n),0);
  const duplicate=await api('/api/contacts/'+id+'/clara-order-review',{method:'POST',unit,body:{noteId:note.id,action:'approve'}});
  assert.equal(duplicate.status,200);assert.equal(duplicate.json.orderId,approval.json.orderId);
  const signal=()=>api('/api/orders/'+approval.json.orderId+'/clara-pix-signal',{unit,method:'POST'});
  assert.equal((await signal()).json.status,'homologation_awaiting_art');
  const line=snapshot(unit).order_lines[0];
  const attachment=await api('/api/orders/'+approval.json.orderId+'/attachments',{unit,method:'POST',body:{filename:'flor-azul-fixture.png',dataUrl:art,orderLineId:line.id}});
  assert.equal(attachment.status,200,JSON.stringify(attachment));
  let version=await api('/api/orders/'+approval.json.orderId+'/lines/'+line.id+'/artwork-versions',{unit,method:'POST',body:{attachmentId:attachment.json.attachment.id}});
  assert.equal(version.status,201);
  assert.equal((await signal()).json.status,'homologation_awaiting_art');
  if(phaseOne){
    const sendArt=()=>api('/api/orders/'+approval.json.orderId+'/artwork/'+version.json.artwork.id+'/send-for-review',{unit,method:'POST',body:{}});
    const feedback=()=>naUnidade(unit,()=>db.prepare("SELECT meta_json FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraArtworkFeedback') IS NOT NULL ORDER BY rowid").all(id).map(r=>JSON.parse(r.meta_json).claraArtworkFeedback));
    const noPix=()=>assert.equal(naUnidade(unit,()=>db.prepare("SELECT count(*) n FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraHomologationPixRequest')=1").get(id).n),0);
    const first=await sendArt();assert.equal(first.status,200,'RED_PHASE_ONE_ART_SEND human sending operation unavailable');assert.equal(first.json.status,'sent');assert.equal(first.json.simulated,true);
    const firstFeedback=await textTurn(unit,id,'Gostei, mas troca a cor.');assert.ok(!firstFeedback.aiReply?.replyText);assert.equal(feedback().at(-1)?.classification,'negative');assert.equal(feedback().at(-1)?.versionId,version.json.artwork.id);noPix();
    const rejected=await api('/api/orders/'+approval.json.orderId+'/artwork/'+version.json.artwork.id+'/review',{unit,method:'POST',body:{action:'rejected'}});assert.equal(rejected.status,200);
    const {default:sharp}=await import('sharp');const updated='data:image/png;base64,'+(await sharp({create:{width:100,height:100,channels:3,background:'#123456'}}).png().toBuffer()).toString('base64');
    const replacement=await api('/api/orders/'+approval.json.orderId+'/attachments',{unit,method:'POST',body:{filename:'flor-revisada-fixture.png',dataUrl:updated,orderLineId:line.id}});assert.equal(replacement.status,200);
    const oldVersion=version.json.artwork.id;version=await api('/api/orders/'+approval.json.orderId+'/lines/'+line.id+'/artwork-versions',{unit,method:'POST',body:{attachmentId:replacement.json.attachment.id}});assert.equal(version.status,201);assert.notEqual(version.json.artwork.id,oldVersion);
    assert.equal((await sendArt()).json.status,'sent');
    const good=await textTurn(unit,id,'Gostei, pode fazer assim.');assert.ok(!good.aiReply?.replyText);assert.equal(feedback().at(-1)?.classification,'positive');assert.equal(feedback().at(-1)?.versionId,version.json.artwork.id);noPix();
  }
  const artReview=()=>api('/api/orders/'+approval.json.orderId+'/artwork/'+version.json.artwork.id+'/review',{unit,method:'POST',body:{action:'approved',approvalSource:'customer_approved'}});
  assert.equal((await artReview()).status,200);
  assert.equal((await signal()).json.status,'homologation_ready');
  const notices=()=>naUnidade(unit,()=>db.prepare("SELECT id,body,meta_json FROM messages WHERE contact_id=? AND (json_extract(meta_json,'$.claraHomologationPixRequest')=1 OR json_extract(meta_json,'$.claraHomologationPixCopy')=1) ORDER BY rowid").all(id));
  const delivered=notices();assert.equal(delivered.length,2,'one simulated QR and one separate copy');
  const [qr,copy]=delivered, qrMeta=JSON.parse(qr.meta_json),copyMeta=JSON.parse(copy.meta_json);
  assert.match(qr.body,/137,50/);assert.doesNotMatch(qr.body,/ord_[a-f0-9]+|000201|pagamento@zapflow\.invalid/i);
  assert.equal(qrMeta.simulated,true);assert.equal(copyMeta.simulated,true);
  assert.equal(qrMeta.pix.amount,137.50);assert.match(qrMeta.pix.qrDataUrl,/^data:image\/svg\+xml;base64,/);
  assert.equal(copyMeta.qrMessageId,qr.id);assert.equal(copy.body,qrMeta.pix.brCode);assert.match(copy.body,/pagamento@zapflow\.invalid/);
  assert.doesNotMatch(copy.body,/[\r\n]|ord_[a-f0-9]+/i);
  assert.notEqual(qrMeta.sent,true);assert.notEqual(copyMeta.sent,true);
  assert.equal((await artReview()).status,200);assert.deepEqual(notices(),delivered);
  assert.equal(naUnidade(unit,()=>db.prepare('SELECT count(*) n FROM clara_artwork_pix_delivery').get().n),0);
  assert.equal(snapshot(unit).fin_entries[0].paid_cents,0);
  if(phaseOne){
    const confirmDeposit=()=>api('/api/orders/'+approval.json.orderId+'/clara-pix-simulate',{unit,method:'POST',body:{}});
    const receipt=await confirmDeposit();assert.equal(receipt.status,200);assert.equal(receipt.json.claraPix.status,'confirmed');
    const paid=snapshot(unit).fin_entries[0];assert.equal(paid.paid_cents,13750);assert.equal(paid.amount_cents-paid.discount_cents-paid.paid_cents,13750);
    assert.equal(orders(unit)[0].op_stage,'fila_producao','RED_PHASE_ONE_QUEUE verified deposit and art must persist queue');
    const paidMessages=()=>naUnidade(unit,()=>db.prepare("SELECT body,meta_json FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraPixConfirmation')=1").all(id));
    const messages=paidMessages();assert.equal(messages.length,1);assert.match(messages[0].body,/137,50 confirmado.*fila de produção/is);assert.doesNotMatch(messages[0].body,/ord_[a-f0-9]+/i);assert.equal(JSON.parse(messages[0].meta_json).simulated,true);
    const payments=()=>naUnidade(unit,()=>db.prepare("SELECT * FROM fin_entry_payments ORDER BY rowid").all());const ledger=payments();assert.equal(ledger.length,1);await confirmDeposit();assert.deepEqual(payments(),ledger);assert.deepEqual(paidMessages(),messages);assert.deepEqual(notices(),delivered);
    assert.equal(orders(unit).length,1);assert.equal(orders(principal).length,0);assert.equal(orders(other).length,0);
    console.log('PASS_CLARA_PHASE_ONE greeting quote human review, rejected and revised artwork, exact human approval, simulated Pix QR and copy, operator receipt, one queued order and customer confirmation');process.exit(0);
  }
  await textTurn(unit,id,'Quero mais 2 canecas.');
  assert.equal(orders(unit).length,1);
  assert.equal(orders(principal).length,0);assert.equal(orders(other).length,0);
  console.log('PASS_HOMOLOGATION_ARTWORK_WAIT normal UI simulation, explicit scoped human review, informational wait with no charge or duplicate');
  process.exit(0);
}catch(err){console.error(err);process.exit(1);}
