import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (process.env.NODE_ENV !== 'test') throw new Error('Somente EVAL isolado.');
const disk = process.env.ZAPFLOW_TEST_MEMORY !== '1';
if (disk && (!fs.existsSync('/.dockerenv') || !/^\/tmp\/clara-homologation-eval-[\w-]+$/.test(process.env.ZAPFLOW_DATA_DIR || ''))) throw new Error('Disco exige Docker descartável e diretório temporário exclusivo.');
if (!disk) process.env.ZAPFLOW_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clara-homologation-eval-'));
process.env.ZAPFLOW_SEED_EXAMPLES = '0';
process.env.ZAPFLOW_CLARA_HOMOLOGATION_UNIT = 'uni_clara_fixture';
process.env.HOST = '127.0.0.1';
const listener = net.createServer();
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
process.env.PORT = String(listener.address().port);
await new Promise(resolve => listener.close(resolve));
const base = 'http://127.0.0.1:' + process.env.PORT;
const art = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPUlEQVR4nO3NAQkAAAwDoPUvvbU4HLSA6YFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUTyPxkx2OsrwSn2FgAAAABJRU5ErkJggg==';
const realFetch = globalThis.fetch;
let modelCalls = 0;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.origin === base) return realFetch(input, init);
  modelCalls++;
  throw new Error('EVAL não permite conexão externa: '+url.origin);
};
await import('../server/index.mjs');
const { db, naUnidade, setSettingDaUnidade } = await import('../server/db.mjs');
const { redeDb, ID_UNIDADE_PRINCIPAL, bancoDaUnidade } = await import('../server/rede.mjs');
const { createCatalogProduct } = await import('../server/catalog-v3.mjs');
let jar = new Map();
let phoneCounter = 100;
async function api(route, { method = 'GET', body, unit, cookie = true } = {}) {
  const response = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json', Origin: base,
    ...(cookie ? { Cookie: [...jar].map(([k,v])=>k+'='+v).join('; ') } : {}), ...(unit ? { 'x-zapflow-unidade': unit } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  for (const header of response.headers.getSetCookie()) {
    const [key, value] = header.split(';')[0].split('=');
    jar.set(key,value);
  }
  return { status: response.status, json: await response.json() };
}
const auth = { name:'Owner EVAL', email:'owner@fixture.test', password:'FixturePass123!' };
const unit = 'uni_clara_fixture', other = 'uni_other_fixture', principal = ID_UNIDADE_PRINCIPAL;
const now = new Date().toISOString();
const tables = ['orders','order_lines','fin_entries','fin_entry_payments','stock_movements','order_attachments','clara_pix_intents','avisos','avisos_whats'];
const snapshot = id => naUnidade(id, () => Object.fromEntries(tables.map(t => [t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])));
const orders = id => snapshot(id).orders;
async function setupContact(unit, label) {
  const result = await api('/api/contacts',{method:'POST',unit,body:{name:'EVAL '+label,phone:'556600000'+String(phoneCounter++)}});
  assert.equal(result.status,200,JSON.stringify(result)); return result.json.id;
}
async function textTurn(unit, id, text) {
  const result = await api('/api/contacts/'+id+'/send',{method:'POST',unit,body:{mode:'simulate_client',text}});
  assert.equal(result.status,200,JSON.stringify(result)); return result.json;
}
async function photo(unit,id) {
  const result = await api('/api/contacts/'+id+'/image-upload',{method:'POST',unit,body:{mode:'simulate_client',dataUrl:art,caption:'Segue a arte.'}});
  assert.equal(result.status,200,JSON.stringify(result)); return result.json;
}
async function throughSummary(unit,id, logistics='Retirada') {
  await textTurn(unit,id,'Quero 10 canecas personalizadas.');
  await photo(unit,id);
  await textTurn(unit,id,'PIX');
  return textTurn(unit,id,logistics);
}
try {
  await api('/api/auth/setup',{method:'POST',body:auth});
  if (!(await api('/api/auth/status')).json.authenticated) await api('/api/auth/login',{method:'POST',body:{email:auth.email,password:auth.password}});
  assert.equal((await api('/api/auth/status')).json.authenticated,true);
  if(process.argv.includes('--verify-restart')) {
    assert.ok(disk);
    const confirmed=naUnidade(unit,()=>db.prepare("SELECT * FROM clara_pix_intents WHERE status='confirmed'").all());
    assert.equal(confirmed.length,1);
    const orderId=confirmed[0].order_id;
    const get=()=>api('/api/orders/'+orderId+'/financial',{unit});
    const finance=(await get()).json;
    assert.equal(finance.claraPix.status,'confirmed');
    assert.equal(finance.receivedCents,13750);
    assert.equal(finance.outstandingCents,13750);
    assert.equal(finance.depositOutstandingCents,0);
    assert.equal(orders(unit).find(o=>o.id===orderId).op_stage,'em_producao');
    const before=snapshot(unit);
    assert.equal((await api('/api/orders/'+orderId+'/clara-pix-simulate',{unit,method:'POST',body:{}})).status,200);
    assert.deepEqual(snapshot(unit),before);
    assert.equal((await api('/api/avisos',{unit})).json.avisos.filter(n=>n.titulo.includes('Sinal recebido')).length,1);
    assert.equal(naUnidade(unit,()=>db.prepare("SELECT COUNT(*) n FROM avisos_whats w JOIN avisos a ON a.id=w.aviso_id WHERE a.chave=? AND w.status='simulado'").get('clara-production-ready:'+orderId).n),1);
    assert.equal(orders(principal).length,0);assert.equal(orders(other).length,0);
    console.log('PASS: reinício, sinal e saldo preservados, aviso único e repetição sem baixa adicional.');
    process.exit(0);
  }
  const company=redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id=?').get(principal).empresa_id;
  for(const id of [unit,other]){
    redeDb.prepare('INSERT INTO rede_unidades(id,empresa_id,nome,arquivo,criado_em,atualizado_em) VALUES (?,?,?,?,?,?)').run(id,company,id,id+'.sqlite',now,now);
    bancoDaUnidade(id);
  }
  for(const id of [principal,unit,other]) naUnidade(id,()=>{
    setSettingDaUnidade('clara_autonomous_order_enabled',true);
    setSettingDaUnidade('auto_reply_rules',{enabled:false,aiFallback:true,aiDebounceSec:0,welcome:{enabled:false},away:{enabled:false},keywords:[]});
    setSettingDaUnidade('ai_config',{provider:'ollama',model:'qwen3.5:9b',baseUrl:'http://127.0.0.1:11434',autoReply:true});
    setSettingDaUnidade('company_profile',{companyName:'Fixture',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'});
    createCatalogProduct({name:'Caneca personalizada',price:28,unit:'un',item_type:'service',track_stock:false,category:'Personalizados'});
  });
  const operator = redeDb.prepare('SELECT id FROM auth_users WHERE dono=1 AND ativo=1').get().id;
  redeDb.prepare('INSERT INTO rede_avisos_whats(user_id,telefone,ativo,todos,atualizado_em) VALUES(?,?,1,0,?)').run(operator,'5500000000000',now);
  naUnidade(unit,()=>setSettingDaUnidade('clara_production_operator_id',operator));
  const ready = orderId => naUnidade(unit,()=>db.prepare("SELECT a.responsavel_id,w.status,w.user_id FROM avisos a LEFT JOIN avisos_whats w ON w.aviso_id=a.id WHERE a.chave=?").all('clara-production-ready:'+orderId).map(row=>({...row})));
  const financial=async(orderId,id=unit)=>api('/api/orders/'+orderId+'/financial',{unit:id});
  const simulate=async(orderId,id=unit,body={})=>api('/api/orders/'+orderId+'/clara-pix-simulate',{unit:id,method:'POST',body});
  const approveArt=async order=>{
    const line=snapshot(unit).order_lines.find(l=>l.order_id===order.id);
    const attachment=snapshot(unit).order_attachments.find(a=>a.order_id===order.id);
    const version=await api('/api/orders/'+order.id+'/lines/'+line.id+'/artwork-versions',{unit,method:'POST',body:{attachmentId:attachment.id}});
    assert.equal(version.status,201);
    const approved=await api('/api/orders/'+order.id+'/artwork/'+version.json.artwork.id+'/review',{unit,method:'POST',body:{action:'approved',approvalSource:'supplied_ready'}});
    assert.equal(approved.status,200);
    return version.json.artwork.id;
  };
async function approveLabReview(unit,contact){
  const note=naUnidade(unit,()=>db.prepare("SELECT id FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraOrderReview.homologation')=1 AND json_extract(meta_json,'$.claraOrderDecision') IS NULL").get(contact));
  assert.ok(note,'operator review must precede persistence');
  const result=await api('/api/contacts/'+contact+'/clara-order-review',{unit,method:'POST',body:{noteId:note.id,action:'approve'}});
  assert.equal(result.status,200,JSON.stringify(result));assert.ok(result.json.orderId);
}
  const createOrder=async(label, approve=true)=>{
    const contact=await setupContact(unit,label);
    await throughSummary(unit,contact);
    const final=await textTurn(unit,contact,'Sim, confirmo.');
    assert.equal(orders(unit).filter(o=>o.contact_id===contact).length,0);await approveLabReview(unit,contact);
    const order=orders(unit).find(o=>o.contact_id===contact);
    assert.ok(order,JSON.stringify(final));if(approve)await approveArt(order);return {contact,order,reply:final.aiReply?.replyText};
  };
  const mainBefore=snapshot(principal),otherBefore=snapshot(other);
  const off=await createOrder('Pix desativado',false);
  assert.equal((await financial(off.order.id)).json.claraPix,undefined);
  for(const id of [principal,unit,other])naUnidade(id,()=>setSettingDaUnidade('clara_pix_homologation_enabled',true));
  const cardContact=await setupContact(unit,'Cartão não habilitado');
  await textTurn(unit,cardContact,'Quero 10 canecas personalizadas.');
  await photo(unit,cardContact); await textTurn(unit,cardContact,'Cartão'); await textTurn(unit,cardContact,'Retirada'); await textTurn(unit,cardContact,'Sim, confirmo.');await approveLabReview(unit,cardContact);
  const cardOrder=orders(unit).find(o=>o.contact_id===cardContact);
  assert.ok(cardOrder);assert.equal((await financial(cardOrder.id)).json.claraPix,undefined,'Cartão não entra no fluxo PIX');
  const a=await createOrder('Pix sinal teste',false);
  const before=await financial(a.order.id);
  assert.equal(before.status,200);
  assert.equal(before.json.depositOutstandingCents,13750);
  assert.equal(before.json.claraPix?.amountCents,13750,'cobrança do sinal de 50% criada junto ao pedido');
  assert.equal(before.json.claraPix?.status,'pending');
  assert.doesNotMatch(a.reply,/Sinal Pix de R\$\s*137,50 aguardando pagamento/s,'RED_HOMOLOGATION_ART: no actionable request before human artwork approval');
  assert.equal((await simulate(a.order.id)).status,409);
  assert.equal(before.json.claraPix.artworkPending,true);
  const signalStatus=method=>api('/api/orders/'+a.order.id+'/clara-pix-signal',{unit,method});
  assert.equal((await signalStatus('GET')).json.status,'homologation_awaiting_art');
  assert.equal((await signalStatus('POST')).json.status,'homologation_awaiting_art');
  const artLine=snapshot(unit).order_lines.find(l=>l.order_id===a.order.id);
  const artAttachment=snapshot(unit).order_attachments.find(f=>f.order_id===a.order.id);
  const newVersion=async(attachmentId)=>{const r=await api('/api/orders/'+a.order.id+'/lines/'+artLine.id+'/artwork-versions',{unit,method:'POST',body:{attachmentId}});assert.equal(r.status,201);return r.json.artwork.id;};
  const review=(id,action,approvalSource)=>api('/api/orders/'+a.order.id+'/artwork/'+id+'/review',{unit,method:'POST',body:{action,...(approvalSource?{approvalSource}:{})}});
  const firstVersion=await newVersion(artAttachment.id);
  assert.equal((await review(firstVersion,'rejected')).status,200);
  assert.equal((await simulate(a.order.id)).status,409,'client refuses: no receipt');
  assert.equal((await signalStatus('GET')).json.status,'homologation_awaiting_art');
  const {default:sharp}=await import('sharp');
  const replacementPng=await sharp({create:{width:100,height:100,channels:3,background:'#2176ae'}}).png().toBuffer();
  const replacement=await api('/api/orders/'+a.order.id+'/attachments',{unit,method:'POST',body:{orderLineId:artLine.id,dataUrl:'data:image/png;base64,'+replacementPng.toString('base64'),filename:'arte-revisada.png'}});
  assert.equal(replacement.status,200);
  assert.notEqual(replacement.json.attachment.sha256,artAttachment.sha256,'new version must represent a different human-created arte');
  const secondVersion=await newVersion(replacement.json.attachment.id);
  assert.equal((await review(firstVersion,'approved','customer_approved')).status,409,'a rejected/stale version cannot authorize a later version');
  assert.equal((await review(secondVersion,'approved')).status,200,'generic approval is not a human provenance record');
  assert.equal((await simulate(a.order.id)).status,409);
  assert.equal((await signalStatus('GET')).json.status,'homologation_awaiting_art');
  const pendingMessages=()=>naUnidade(unit,()=>db.prepare("SELECT body,meta_json FROM messages WHERE contact_id=? AND (json_extract(meta_json,'$.claraHomologationPixRequest')=1 OR json_extract(meta_json,'$.claraHomologationPixCopy')=1) ORDER BY rowid").all(a.contact));
  assert.equal(pendingMessages().length,0,'no request until explicit human approval of latest art');
  assert.equal((await review(secondVersion,'approved','customer_approved')).status,200);
  const approvedVersion=secondVersion;
  const parts=pendingMessages();
  assert.equal(parts.length,2,'RED_HOMOLOGATION_QR: QR plus separate Pix copy message only after current human approval');
  const qrMeta=JSON.parse(parts[0].meta_json),copyMeta=JSON.parse(parts[1].meta_json);
  assert.equal(qrMeta.simulated,true);assert.equal(copyMeta.simulated,true);
  assert.notEqual(qrMeta.sent,true);assert.notEqual(copyMeta.sent,true);
  assert.equal(qrMeta.pix.amount,137.50);
  assert.match(qrMeta.pix.qrDataUrl,/^data:image\/(?:png|svg\+xml);base64,/);
  assert.equal(parts[1].body,qrMeta.pix.brCode);
  assert.match(parts[1].body,/pagamento@zapflow\.invalid/);
  assert.match(parts[1].body,/5406137\.50/);
  assert.ok(!parts[1].body.includes(a.order.id));
  assert.ok(!parts[0].body.includes(a.order.id));
  assert.match(parts[0].body,/TESTE, não pagar/);
  assert.equal(qrMeta.pix.description,'TESTE - NAO PAGAR');
  assert.equal(qrMeta.pix.merchantName,'ZAPFLOW TESTE');
  // Re-render the persisted SVG through the installed image decoder and compare
  // every rendered module (including quiet zone) to the exact raw-code encoder.
  const {default:QRCode}=await import('qrcode');
  const matrix=QRCode.create(parts[1].body).modules;
  const side=(matrix.size+8)*8;
  const svg=Buffer.from(qrMeta.pix.qrDataUrl.split(',')[1],'base64');
  const {data,info}=await sharp(svg).resize(side,side,{fit:'fill'}).removeAlpha().raw().toBuffer({resolveWithObject:true});
  assert.equal(info.width,side);assert.equal(info.height,side);
  for(let y=0;y<matrix.size+8;y++)for(let x=0;x<matrix.size+8;x++){
    const ink=x>=4&&y>=4&&x<matrix.size+4&&y<matrix.size+4&&Boolean(matrix.get(y-4,x-4));
    assert.equal(data[((y*8+4)*side+x*8+4)*info.channels]<128,ink,`QR module ${x},${y}`);
  }
  const payload=parts[1].body.slice(0,-4);
  let crc=0xffff;
  for(const c of payload){crc^=c.charCodeAt(0)<<8;for(let i=0;i<8;i++)crc=(crc&0x8000?crc<<1^0x1021:crc<<1)&0xffff;}
  assert.equal(parts[1].body.slice(-4),crc.toString(16).toUpperCase().padStart(4,'0'));


  assert.equal((await financial(a.order.id)).json.claraPix.artworkPending,false);
  assert.equal((await signalStatus('GET')).json.status,'homologation_ready');
  assert.equal((await signalStatus('POST')).json.status,'homologation_ready');
  assert.equal(naUnidade(unit,()=>db.prepare('SELECT COUNT(*) n FROM clara_artwork_pix_delivery').get().n),0);
  const requestCount=()=>naUnidade(unit,()=>db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraHomologationPixRequest')=1").get(a.contact).n);
  assert.equal(requestCount(),1);
  assert.equal((await api('/api/orders/'+a.order.id+'/artwork/'+approvedVersion+'/review',{unit,method:'POST',body:{action:'approved',approvalSource:'supplied_ready'}})).status,200);
  assert.equal(requestCount(),1);assert.equal(pendingMessages().length,2);
  redeDb.prepare('UPDATE rede_avisos_whats SET ativo=0 WHERE user_id=?').run(operator);
  assert.doesNotMatch(a.reply,/\[TESTE\]|simulad|Sandbox/i);
  const { assertProductionAuthorized }=await import('../server/order-financial-workflow.mjs');
  assert.throws(()=>naUnidade(unit,()=>assertProductionAuthorized(a.order.id,'em_producao')),/sinal/);
  const { authorizeProductionException, setOrderPaymentTerms }=await import('../server/order-financial-workflow.mjs');
  const gateCase=process.argv.find(arg=>arg.startsWith('--gate-case='))?.split('=')[1];
  const assertSignalBlocked=(orderId)=>assert.throws(()=>naUnidade(unit,()=>assertProductionAuthorized(orderId,'em_producao')),/sinal|revisão/i);
  if(!gateCase || gateCase==='exception') {
    assert.throws(()=>naUnidade(unit,()=>authorizeProductionException(a.order.id,{actor:'fixture',actorRole:'owner',reason:'Justificativa do operador EVAL'})),/sinal|revisão/i);
    naUnidade(unit,()=>db.prepare('INSERT INTO order_production_exceptions(id,order_id,actor,reason,created_at,active) VALUES(?,?,?,?,?,1)').run('legacy_fixture',a.order.id,'fixture','Exceção histórica',now));
    assertSignalBlocked(a.order.id);
    if(gateCase) process.exit(0);
  }
  if(!gateCase || gateCase==='terms') {
    const altered=await createOrder('Termos alterados antes da confirmação');
    naUnidade(unit,()=>setOrderPaymentTerms(altered.order.id,{kind:'delivery_100'}));
    assertSignalBlocked(altered.order.id);
    if(gateCase) process.exit(0);
  }
  if(!gateCase || gateCase==='ledger') {
    const entered=await createOrder('Baixa manual antes da confirmação');
    const { registerEntryPayment }=await import('../server/finance-v3.mjs');
    naUnidade(unit,()=>registerEntryPayment(db.prepare("SELECT id FROM fin_entries WHERE origin_type='order' AND origin_ref_id=?").get(entered.order.id).id,{amount_cents:13750,actor:'fixture'}));
    assert.equal((await financial(entered.order.id)).json.depositOutstandingCents,0);
    assertSignalBlocked(entered.order.id);
    naUnidade(unit,()=>registerEntryPayment(db.prepare("SELECT id FROM fin_entries WHERE origin_type='order' AND origin_ref_id=?").get(off.order.id).id,{amount_cents:13750,actor:'fixture'}));
    assert.doesNotThrow(()=>naUnidade(unit,()=>assertProductionAuthorized(off.order.id,'em_producao')));
    if(gateCase) process.exit(0);
    console.log('PASS sinal automático: exceção manual, termos e baixa manual não substituem confirmação.');
  }
  await textTurn(unit,a.contact,'Já paguei, confira o comprovante.');
  assert.equal((await financial(a.order.id)).json.depositOutstandingCents,13750);
  assert.equal((await simulate(a.order.id,principal)).status,403);
  assert.equal((await simulate(a.order.id,other)).status,403);
  assert.equal((await simulate(off.order.id)).status,404);
  const { applyVerifiedClaraPixConfirmation }=await import('../server/clara-pix-homologation.mjs');
  const event={provider:'simulated',reference:before.json.claraPix.reference,paymentReference:'simulated:'+before.json.claraPix.reference,currency:'BRL',status:'confirmed',amountCents:13750};
  const ledger=()=>naUnidade(unit,()=>db.prepare('SELECT * FROM fin_entry_payments ORDER BY rowid').all());
  const initialLedger=ledger();
  assert.throws(()=>naUnidade(unit,()=>applyVerifiedClaraPixConfirmation({...event,amountCents:100},'fixture')),/divergente/i);
  assert.deepEqual(ledger(),initialLedger);
  assert.throws(()=>naUnidade(unit,()=>applyVerifiedClaraPixConfirmation({...event,status:'pending'},'fixture')),/confirm/i);
  assert.throws(()=>naUnidade(unit,()=>applyVerifiedClaraPixConfirmation({...event,currency:'USD'},'fixture')),/confirm/i);
  assert.throws(()=>naUnidade(unit,()=>applyVerifiedClaraPixConfirmation({...event,reference:'fixture_unknown',paymentReference:'simulated:fixture_unknown'},'fixture')),/não encontrada/i);
  const receipt=await simulate(a.order.id);
  assert.equal(receipt.status,200,JSON.stringify(receipt));
  assert.equal(receipt.json.receivedCents,13750);
  assert.equal(receipt.json.outstandingCents,13750);
  assert.equal(receipt.json.depositOutstandingCents,0);
  assert.equal(receipt.json.claraPix.status,'confirmed');
  assert.equal((await signalStatus('GET')).json.status,'homologation_confirmed');
  assert.equal(ledger().length,initialLedger.length+1);
  assert.doesNotThrow(()=>naUnidade(unit,()=>assertProductionAuthorized(a.order.id,'em_producao')));
  assert.equal(orders(unit).find(o=>o.id===a.order.id).op_stage,'fila_producao','RED_CLARA_CUSTOMER_QUEUE: após sinal e arte vigente, fila deve persistir sem iniciar produção');
  const avisos=await api('/api/avisos',{unit});
  assert.equal(avisos.status,200);
  assert.equal(avisos.json.avisos.filter(n=>n.titulo.includes('Sinal recebido')).length,1);
  assert.equal(naUnidade(unit,()=>db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraPixConfirmation')=1").get(a.contact).n),1);
  const receiptText=naUnidade(unit,()=>db.prepare("SELECT body FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraPixConfirmation')=1").get(a.contact).body);
  assert.match(receiptText,/Sinal Pix de R\$\s*137,50 confirmado/);
  assert.match(receiptText,/fila de produção/i);
  assert.doesNotMatch(receiptText,/\[TESTE\]|simulad|Sandbox/i);
  assert.ok(!receiptText.includes(a.order.id));
  const receiptNotice=avisos.json.avisos.find(n=>n.titulo.includes('Sinal recebido'));
  assert.ok(!receiptNotice.texto.includes(a.order.id),'simulated signal notice must not disclose technical ID');
  assert.match(receiptNotice.texto,/10.*Caneca/i);
  assert.equal((await simulate(a.order.id)).status,200);
  assert.equal(ledger().length,initialLedger.length+1);
  assert.equal((await api('/api/avisos',{unit})).json.avisos.filter(n=>n.titulo.includes('Sinal recebido')).length,1);
  const movePix=()=>api('/api/kanban/move',{unit,method:'POST',body:{board:'operational',entityId:a.order.id,toStage:'em_producao',override:true,overrideReason:'EVAL Pix confirmado'}});
  const pixLine=snapshot(unit).order_lines.find(l=>l.order_id===a.order.id);
  const pixAttachment=snapshot(unit).order_attachments.find(l=>l.order_id===a.order.id);
  const version=await api('/api/orders/'+a.order.id+'/lines/'+pixLine.id+'/artwork-versions',{unit,method:'POST',body:{attachmentId:pixAttachment.id}});
  assert.equal(version.status,201);
  const artBlocked=await movePix();
  assert.equal(artBlocked.status,409);assert.match(artBlocked.json.error,/arte/i);
  assert.deepEqual(ready(a.order.id),[],'sem aviso de produção antes da versão vigente');
  redeDb.prepare('UPDATE rede_avisos_whats SET ativo=0 WHERE user_id=?').run(operator);
  const approved=await api('/api/orders/'+a.order.id+'/artwork/'+version.json.artwork.id+'/review',{unit,method:'POST',body:{action:'approved',approvalSource:'customer_approved'}});
  assert.equal(approved.status,200);
  assert.deepEqual(ready(a.order.id),[],'operador sem consentimento não recebe');
  redeDb.prepare('UPDATE rede_avisos_whats SET ativo=1 WHERE user_id=?').run(operator);
  const { pauseClaraReview } = await import('../server/clara-order-runtime.mjs');
  naUnidade(unit,()=>pauseClaraReview(a.contact,'Conferência humana do EVAL.'));
  assert.equal((await api('/api/orders/'+a.order.id+'/artwork/'+version.json.artwork.id+'/review',{unit,method:'POST',body:{action:'approved',approvalSource:'customer_approved'}})).status,200);
  assert.deepEqual(ready(a.order.id),[],'revisão pendente não libera aviso');
  const paymentProof=naUnidade(unit,()=>db.prepare("SELECT p.id,p.note FROM fin_entry_payments p JOIN clara_pix_intents i ON i.entry_id=p.entry_id WHERE i.order_id=?").get(a.order.id));
  naUnidade(unit,()=>db.prepare('UPDATE fin_entry_payments SET note=? WHERE id=?').run('Fixture: recibo divergente',paymentProof.id));
  try {
    assertSignalBlocked(a.order.id);
    assert.equal((await api('/api/contacts/'+a.contact+'/automation',{unit,method:'POST',body:{paused:false}})).status,200);
    assert.deepEqual(ready(a.order.id),[],'retomada não libera aviso com recibo financeiro divergente');
  } finally {
    naUnidade(unit,()=>db.prepare('UPDATE fin_entry_payments SET note=? WHERE id=?').run(paymentProof.note,paymentProof.id));
  }
  if(gateCase==='notice-receipt') process.exit(0);
  const resumedNotice=await api('/api/contacts/'+a.contact+'/automation',{unit,method:'POST',body:{paused:false}});
  assert.equal(resumedNotice.status,200);
  assert.equal(resumedNotice.json.aiPausedUntil,null);
  assert.equal(resumedNotice.json.productionNoticeError,undefined);
  const expectedReady=[{responsavel_id:operator,status:'simulado',user_id:operator}];
  assert.deepEqual(ready(a.order.id),expectedReady,'retomada reavalia prontidão sem repetir aprovação da arte');
  assert.equal((await api('/api/contacts/'+a.contact+'/automation',{unit,method:'POST',body:{paused:false}})).status,200);
  assert.deepEqual(ready(a.order.id),expectedReady,'nova retomada não duplica aviso');
  if(gateCase==='notice') process.exit(0);
  assert.equal((await api('/api/orders/'+a.order.id+'/artwork/'+version.json.artwork.id+'/review',{unit,method:'POST',body:{action:'approved',approvalSource:'customer_approved'}})).status,200);
  assert.deepEqual(ready(a.order.id),[{responsavel_id:operator,status:'simulado',user_id:operator}],'aviso único simulado ao operador após ambos aprovados');
  assert.equal((await api('/api/orders/'+a.order.id+'/artwork/'+version.json.artwork.id+'/review',{unit,method:'POST',body:{action:'approved',approvalSource:'customer_approved'}})).status,200);
  assert.equal(ready(a.order.id).length,1);
  const moved=await movePix();
  assert.equal(moved.status,200,JSON.stringify(moved));
  assert.equal(orders(unit).find(o=>o.id===a.order.id).op_stage,'em_producao');
  const afterMove=snapshot(unit);
  assert.equal((await simulate(a.order.id)).status,200);
  assert.deepEqual(snapshot(unit),afterMove,'repetir sinal depois da producao nao altera o pedido');
  assert.equal((await financial(a.order.id)).json.receivedCents,13750);
  console.log('PASS PIX_PRODUCTION_E2E: arte obrigatoria, sinal confirmado, movimento persistido e recebimento unico.');
  if(!disk){
    const blocked=await createOrder('Fila bloqueada pelo operador');
    naUnidade(unit,()=>db.prepare("INSERT INTO production_blockers(id,order_id,reason,status,actor,created_at) VALUES (?,?,?,'open',?,?)").run('queue-blocker',blocked.order.id,'Fixture: revisar antes da fila',operator,now));
    assert.equal((await simulate(blocked.order.id)).status,200,'recebimento confirmado não pode ser descartado por bloqueio de produção');
    assert.equal(orders(unit).find(o=>o.id===blocked.order.id).op_stage,'recebido');
    assert.equal((await financial(blocked.order.id)).json.receivedCents,13750);
    assert.deepEqual(ready(blocked.order.id),[],'no production-ready notice while an open blocker exists');
    const body=naUnidade(unit,()=>db.prepare("SELECT body FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraPixConfirmation')=1").get(blocked.contact).body);
    assert.match(body,/137,50 confirmado/);assert.doesNotMatch(body,/fila de produção/i);
    console.log('PASS paid receipt persists with production blocker; no queue claim');
    if(gateCase==='queue-blocker')process.exit(0);
  }
  const c=await createOrder('Cancela antes do sinal');
  await textTurn(unit,c.contact,'Quero cancelar e receber o sinal de volta.');
  assert.equal((await simulate(c.order.id)).status,409);
  assert.equal((await financial(c.order.id)).json.depositOutstandingCents,13750);
  const changed=await createOrder('Condição alterada');
  naUnidade(unit,()=>db.prepare('UPDATE orders SET deposit_required_cents=14000 WHERE id=?').run(changed.order.id));
  assert.equal((await simulate(changed.order.id)).status,409);
  const manual=await createOrder('Pagamento manual anterior');
  const { registerEntryPayment }=await import('../server/finance-v3.mjs');
  naUnidade(unit,()=>registerEntryPayment(db.prepare("SELECT id FROM fin_entries WHERE origin_type='order' AND origin_ref_id=?").get(manual.order.id).id,{amount_cents:1000,actor:'fixture'}));
  assert.equal((await simulate(manual.order.id)).status,409);
  const fail=await createOrder('Rollback de aviso');
  const beforeFail=ledger();
  naUnidade(unit,()=>db.exec("CREATE TRIGGER fixture_reject_notice BEFORE INSERT ON avisos BEGIN SELECT RAISE(ABORT, 'EVAL rollback'); END"));
  assert.equal((await simulate(fail.order.id)).status,409);
  assert.deepEqual(ledger(),beforeFail);
  assert.equal((await financial(fail.order.id)).json.claraPix.status,'pending');
  naUnidade(unit,()=>db.exec('DROP TRIGGER fixture_reject_notice'));
  const disabled=await createOrder('Desabilitado depois');
  naUnidade(unit,()=>setSettingDaUnidade('clara_pix_homologation_enabled',false));
  assert.equal((await simulate(disabled.order.id)).status,403);
  assert.equal((await financial(disabled.order.id)).json.depositOutstandingCents,13750);
  naUnidade(unit,()=>setSettingDaUnidade('clara_pix_homologation_enabled',true));
  const ownerJar=new Map(jar);
  const anonymous=await api('/api/orders/'+disabled.order.id+'/clara-pix-simulate',{unit,method:'POST',body:{},cookie:false});
  assert.equal(anonymous.status,401);jar=ownerJar;
  const cargos=(await api('/api/rede/cargos')).json.cargos;
  const gerente=cargos.find(c=>c.nome==='Gestor de unidade');
  const manager={nome:'Gestor EVAL',email:'manager@fixture.test',senha:'FixturePass123!',acessos:[{tipo:'unidade',alvoId:unit,cargoId:gerente.id}]};
  assert.equal((await api('/api/rede/pessoas',{method:'POST',body:manager})).status,200);
  jar=new Map();assert.equal((await api('/api/auth/login',{method:'POST',body:{email:manager.email,password:manager.senha}})).status,200);
  assert.equal((await simulate(disabled.order.id)).status,403);
  jar=ownerJar;
  assert.deepEqual(snapshot(principal),mainBefore);assert.deepEqual(snapshot(other),otherBefore);
  assert.equal(modelCalls,0);
  console.log('PASS: cobrança criada com pedido, 50% exatamente, sem baixa por conversa; evento confirmado único, aviso e mensagem, saldo restante, isolamento, revisão em divergências e rollback.');
  process.exit(0);
} catch(error){console.error(error);process.exit(1);}

