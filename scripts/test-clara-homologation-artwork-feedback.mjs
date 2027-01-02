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
  const id=await setupContact(unit,'arte sob revisao');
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
  const version=await api('/api/orders/'+approval.json.orderId+'/lines/'+line.id+'/artwork-versions',{unit,method:'POST',body:{attachmentId:attachment.json.attachment.id}});
  assert.equal(version.status,201);
  assert.equal((await signal()).json.status,'homologation_awaiting_art');
  async function sendArt(v){
    if(!process.argv.includes('--explicit-delivery'))return api('/api/contacts/'+id+'/image-upload',{unit,method:'POST',body:{mode:'human',caption:'Segue a arte para aprovação.',dataUrl:art}});
    const endpoint='/api/orders/'+approval.json.orderId+'/artwork/'+v.json.artwork.id+'/send-for-review';
    assert.equal((await api(endpoint,{unit})).json.status,'ready');
    const result=await api(endpoint,{unit,method:'POST',body:{}});assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.json.status,'sent');assert.equal(result.json.simulated,true);
    const duplicate=await api(endpoint,{unit,method:'POST',body:{}});assert.equal(duplicate.json.status,'sent');
    result.json.messageId=naUnidade(unit,()=>db.prepare('SELECT message_id FROM clara_artwork_deliveries WHERE version_id=?').get(v.json.artwork.id).message_id);
    const media=naUnidade(unit,()=>JSON.parse(db.prepare('SELECT meta_json FROM messages WHERE id=?').get(result.json.messageId).meta_json).imageUrl);
    assert.match(media,/^\/api\/orders\/[^/]+\/attachments\/[^?]+\?u=uni_clara_fixture$/);
    const cookie=[...jar].map(([k,v])=>k+'='+v).join('; ');
    const response=await fetch(base+media,{headers:{Cookie:cookie}});assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/^image\/png/);
    assert.equal(Buffer.from(await response.arrayBuffer()).toString('base64'),art.split(',')[1]);
    const wrong=await fetch(base+media.replace('uni_clara_fixture','uni_other_fixture'),{headers:{Cookie:cookie}});assert.ok(wrong.status>=400);
    return result;
  }
  const humanArt=await sendArt(version);
  assert.equal(humanArt.status,200,JSON.stringify(humanArt));
  const feedback=()=>naUnidade(unit,()=>db.prepare("SELECT body,meta_json FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraArtworkFeedback') IS NOT NULL ORDER BY rowid").all(id).map(r=>JSON.parse(r.meta_json).claraArtworkFeedback));
  const outbound=()=>naUnidade(unit,()=>db.prepare("SELECT count(*) n FROM messages WHERE contact_id=? AND sender='ai'").get(id).n);
  const before=outbound();
  const check=async(text,expected)=>{
    const result=await textTurn(unit,id,text);
    assert.ok(!result.aiReply?.replyText);assert.equal(outbound(),before);
    const last=feedback().at(-1);assert.equal(last?.classification,expected,'RED_ARTWORK_FEEDBACK '+text);
    assert.equal(last.versionId,version.json.artwork.id);assert.equal(last.deliveryMessageId,humanArt.json.messageId);
  };
  await check('Gostei, mas troca a cor.','negative');
  await check('Acho que sim.','ambiguous');
  await check('Gostei, pode fazer assim.','positive');
  assert.equal((await signal()).json.status,'homologation_awaiting_art');
  assert.equal(orders(unit).length,1);assert.equal(snapshot(unit).fin_entries.length,1);
  assert.equal(snapshot(unit).fin_entries[0].paid_cents,0);
  assert.equal(naUnidade(unit,()=>db.prepare("SELECT count(*) n FROM clara_artwork_approvals").get().n),0);
  const count=feedback().length;
  // A new version with identical bytes still requires a new operator delivery.
  const replacement=await api('/api/orders/'+approval.json.orderId+'/lines/'+line.id+'/artwork-versions',{unit,method:'POST',body:{attachmentId:attachment.json.attachment.id}});
  assert.equal(replacement.status,201);
  await textTurn(unit,id,'Pode fazer assim.');
  assert.equal(feedback().length,count);assert.equal(outbound(),before);
  const redelivered=await sendArt(replacement);
  assert.equal(redelivered.status,200);
  // Preserve an existing manual pause: observations do not change it or reply.
  const forever='9999-12-31T23:59:59.999Z';
  naUnidade(unit,()=>db.prepare('UPDATE contacts SET ai_paused_until=? WHERE id=?').run(forever,id));
  await textTurn(unit,id,'Aprovado.');
  assert.equal(feedback().length,count+1);
  assert.equal(feedback().at(-1).versionId,replacement.json.artwork.id);
  assert.equal(feedback().at(-1).deliveryMessageId,redelivered.json.messageId);
  assert.equal(naUnidade(unit,()=>db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(id).ai_paused_until),forever);
  naUnidade(unit,()=>setSettingDaUnidade('guardrails_config',{pausa:{ligado:true}}));
  await textTurn(unit,id,'Aprovado.');assert.equal(feedback().length,count+1);assert.equal(outbound(),before);
  naUnidade(unit,()=>setSettingDaUnidade('guardrails_config',{pausa:{ligado:false}}));
  assert.equal((await signal()).json.status,'homologation_awaiting_art');
  assert.equal(naUnidade(unit,()=>db.prepare('SELECT count(*) n FROM clara_artwork_approvals').get().n),0);
  console.log('PASS_ARTWORK_FEEDBACK exact human artwork version; mixed negative, ambiguous, positive; no automatic response or approval');
  process.exit(0);
}catch(err){console.error(err);process.exit(1);}