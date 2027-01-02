import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if(process.env.NODE_ENV!=='test'||process.env.ZAPFLOW_TEST_MEMORY!=='1')throw new Error('Somente banco de teste isolado.');
process.env.ZAPFLOW_CLARA_HOMOLOGATION_UNIT='uni_clara_parity_fixture';
process.env.ZAPFLOW_TESTE_PASTA_WA=fs.mkdtempSync(path.join(os.tmpdir(),'clara-parity-'));
const {db,naUnidade,setSettingDaUnidade,uid}=await import('../server/db.mjs');
const {redeDb,ID_UNIDADE_PRINCIPAL,bancoDaUnidade}=await import('../server/rede.mjs');
const {createCatalogProduct}=await import('../server/catalog-v3.mjs');
const {handleInboundMessage,handleClaraHomologationTurn}=await import('../server/inbound.mjs');
const {pastaDeMidia}=await import('../server/media-storage.mjs');
await import('../server/kanban.mjs');
await import('../server/operations-workspace.mjs');
await import('../server/clara-pix-homologation.mjs');
const validPng='iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPUlEQVR4nO3NAQkAAAwDoPUvvbU4HLSA6YFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUTyPxkx2OsrwSn2FgAAAABJRU5ErkJggg==';
const art='data:image/png;base64,'+validPng, imageName='img_clara_parity_fixture.png';
const real=ID_UNIDADE_PRINCIPAL, lab=process.env.ZAPFLOW_CLARA_HOMOLOGATION_UNIT;
const now=new Date().toISOString();
const company=redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id=?').get(real).empresa_id;
redeDb.prepare('INSERT INTO rede_unidades(id,empresa_id,nome,arquivo,criado_em,atualizado_em) VALUES (?,?,?,?,?,?)').run(lab,company,'Fixture',lab+'.sqlite',now,now);
bancoDaUnidade(lab);
const {hashPassword}=await import('../server/auth-security.mjs');
const {decideClaraOrderReview}=await import('../server/clara-operational-order.mjs');
const operator='parity-fixture-owner',actorSessionId='parity-fixture-session';
redeDb.prepare("INSERT INTO auth_users(id,name,email,role,password_hash,dono,ativo,created_at,updated_at) VALUES (?,?,?,'admin',?,1,1,?,?)").run(operator,'Fixture owner','parity@fixture.invalid',hashPassword('FixturePassword123'),now,now);
redeDb.prepare('INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,created_at,last_seen_at) VALUES (?,?,?,?,?,?)').run(actorSessionId,operator,'parity-fixture-hash',new Date(Date.now()+3600000).toISOString(),now,now);
const profile={companyName:'Gráfica Fixture',pickupAddress:'Rua Exemplo, 123, Recife - PE',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'};
for(const unit of [real,lab])naUnidade(unit,()=>{
  setSettingDaUnidade('clara_autonomous_order_enabled',unit===lab);
  setSettingDaUnidade('clara_pix_homologation_enabled',true);
  setSettingDaUnidade('clara_pix_homologation_provider','simulated');
  setSettingDaUnidade('agent_routing',{mode:'single',primaryAgentId:'ag_sdr'});
  setSettingDaUnidade('ai_config',{provider:'ollama',model:'qwen3.5:9b',baseUrl:'http://127.0.0.1:11434',autoReply:true});
  setSettingDaUnidade('auto_reply_rules',{enabled:true,aiFallback:true,aiDebounceSec:0,welcome:{enabled:false},away:{enabled:false},keywords:[]});
  setSettingDaUnidade('company_profile',profile);
  createCatalogProduct({name:'Caneca personalizada',price:28,unit:'un',item_type:'service',track_stock:false,category:'Personalizados'});
  const folder=pastaDeMidia(unit);fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,imageName),Buffer.from(validPng,'base64'));
});
const originalFetch=globalThis.fetch;
let calls=0,sequence=100;
globalThis.fetch=async()=>{calls++;throw new Error('Não usar modelo nem rede para decisão comercial determinística.');};
const tables=['orders','order_lines','fin_entries','stock_movements','order_attachments','clara_pix_intents'];
const snapshot=unit=>naUnidade(unit,()=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])));
const setup=unit=>naUnidade(unit,()=>{
  const id=uid('cnt'),phone='556600000'+String(sequence++);
  db.prepare("INSERT INTO contacts(id,name,phone,stage,niche,deal_value,dossier_json,created_at,last_message_at) VALUES (?,?,?,'novo','geral',0,'{}',?,?)").run(id,'Cliente fixture',phone,now,now);
  return {id,phone};
});
const pair=()=>[setup(real),setup(lab)];
async function turn(unit,contact,text,image=false){
  return naUnidade(unit,async()=>{
    const before=db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND sender='ai'").get(contact.id).n;
    const sent=[];
    const settings=image?{meta:{imageUrl:'/api/media/'+imageName},imageDataUrl:art}:{};
    const result=unit===lab?await handleClaraHomologationTurn(contact.id,text,settings):await handleInboundMessage({phone:contact.phone,name:'Cliente fixture',text,waId:'parity-'+(++sequence),send:async message=>(sent.push(message),{sent:true}),...settings});
    const after=db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND sender='ai'").get(contact.id).n;
    const row=after>before?db.prepare("SELECT body,meta_json FROM messages WHERE contact_id=? AND sender='ai' ORDER BY rowid DESC LIMIT 1").get(contact.id):null;
    if(unit===real)assert.deepEqual(sent,row?[row.body]:[],'transporte de fixture reflete mensagem persistida');
    return {reply:row?.body??null,quote:JSON.parse(row?.meta_json||'{}').claraQuote,paused:!!db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(contact.id).ai_paused_until,result};
  });
}
async function same(contacts,text,image=false){
  const a=await turn(real,contacts[0],text,image),b=await turn(lab,contacts[1],text,image);
  assert.equal(a.reply,b.reply,'PARITY_REPLY '+text);
  assert.equal(a.paused,b.paused,'PARITY_PAUSE '+text);
  return [a,b];
}
async function collect(contacts,quantity=20){
  await same(contacts,'Quero '+quantity+' canecas personalizadas.');
  await same(contacts,'Segue a arte.',true);
  const [r]=await same(contacts,'PIX');
  assert.match(r.reply,/retirar na loja ou receber por entrega/i);
}
const initialReal=snapshot(real),initialLab=snapshot(lab);
try{
  const good=pair();
  await collect(good);
  const unbound=await same(good,'Sim, confirmo.');
  assert.ok(unbound.every(r=>/retirar na loja ou receber/.test(r.reply)));
  assert.deepEqual(snapshot(real),initialReal);assert.deepEqual(snapshot(lab),initialLab);
  const quotes=await same(good,'Retirar na loja, qual o endereço de vocês?');
  for(const r of quotes){assert.match(r.reply,/Rua Exemplo.*Confirmando: 20 unidades.*555,00.*277,50.*48h/s);assert.equal(r.quote?.logistics,'retirada');}
  const revised=await same(good,'Na verdade, 16.');
  for(const r of revised){assert.match(r.reply,/16 unidades.*443,00.*221,50.*48h/s);assert.equal(r.quote?.items[0].quantity,16);}
  assert.deepEqual(snapshot(real),initialReal);
  assert.deepEqual(snapshot(lab),initialLab);
  const a=await turn(real,good[0],'Sim, confirmo.'),b=await turn(lab,good[1],'Sim, confirmo.');
  assert.equal(a.reply,'Recebi sua confirmação. A equipe vai conferir e registrar o pedido.');
  assert.match(b.reply,/^Recebemos seu pedido!/);
  assert.doesNotMatch(b.reply,/registrado|chave Pix/);
  assert.ok(a.paused&&b.paused);
  assert.deepEqual(snapshot(real),initialReal);
  assert.deepEqual(snapshot(lab),initialLab,'fictitious acceptance also waits for operator');
  const note=naUnidade(lab,()=>db.prepare("SELECT id FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraOrderReview.homologation')=1").get(good[1].id));
  assert.ok(note);
  const approval=naUnidade(lab,()=>decideClaraOrderReview(good[1].id,note.id,'approve',operator,{actorSessionId,homologation:true}));
  assert.ok(approval.orderId);
  const saved=snapshot(lab);assert.equal(saved.orders.length,1);assert.equal(saved.orders[0].deposit_required_cents,22150);
  assert.equal(saved.clara_pix_intents.length,1);assert.equal(saved.clara_pix_intents[0].amount_cents,22150);assert.equal(saved.clara_pix_intents[0].provider,'simulated');assert.equal(saved.clara_pix_intents[0].status,'pending');
  await same(good,'Sim, confirmo.');
  assert.deepEqual(snapshot(lab),saved);
  console.log('PASS IDENTICAL_CHECKOUT_AND_ISOLATED_EFFECTS');
  const shipping=pair();await collect(shipping);
  const s=await same(shipping,'Quero receber por entrega.');
  assert.ok(s.every(r=>r.paused&&r.reply===null));
  const cancelled=pair();await collect(cancelled);
  const cancel=await same(cancelled,'Quero cancelar o pedido.');
  assert.ok(cancel.every(r=>r.paused&&r.reply===null));
  const outOfRange=pair();await collect(outOfRange,101);
  const quantity=await same(outOfRange,'Retirada');
  assert.ok(quantity.every(r=>r.paused&&r.reply===null));
  const stale=pair();await collect(stale);await same(stale,'Retirada');
  for(const unit of [real,lab])naUnidade(unit,()=>db.prepare("UPDATE products SET price=29 WHERE name='Caneca personalizada'").run());
  const staleResult=await same(stale,'Sim, confirmo.');
  assert.ok(staleResult.every(r=>r.reply===null&&r.paused));
  assert.equal(snapshot(lab).orders.length,1);
  assert.deepEqual(snapshot(real),initialReal);
  assert.equal(calls,0);
  console.log('PASS SHIPPING_CANCELLATION_RANGE_AND_STALE_QUOTE_SILENT_REVIEW');
  console.log('PASS CLARA_COMMERCIAL_PARITY');
}finally{globalThis.fetch=originalFetch;}
