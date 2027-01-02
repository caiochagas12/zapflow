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
  naUnidade(unit,()=>setSettingDaUnidade('clara_pix_homologation_enabled',true));
  const {definirEnvioDeAvisos}=await import('../server/avisos.mjs');
  let transportCalls=0;
  definirEnvioDeAvisos(async()=>{transportCalls++;throw new Error('No external delivery in homologation');});
  const mainBefore=snapshot(principal),otherBefore=snapshot(other);
  const contact=await setupContact(unit,'Aviso de revisao');
  await throughSummary(unit,contact);
  await textTurn(unit,contact,'Sim, confirmo.');
  assert.equal(orders(unit).filter(o=>o.contact_id===contact).length,0);
  const note=naUnidade(unit,()=>db.prepare("SELECT id FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraOrderReview.homologation')=1 AND json_extract(meta_json,'$.claraOrderDecision') IS NULL").get(contact));
  assert.ok(note,'persisted review pending before human registration');
  const pending=()=>naUnidade(unit,()=>db.prepare("SELECT a.id,a.titulo,a.texto,a.responsavel_id,w.status,w.user_id FROM avisos a LEFT JOIN avisos_whats w ON w.aviso_id=a.id WHERE a.cliente_id=? AND a.tipo='clara_order_review_pending'").all(contact));
  const reviewRows=pending();assert.equal(reviewRows.length,1,'RED_LAB_REVIEW_NOTICE exactly one pending review before operator registration');
  const r=reviewRows[0];assert.equal(r.responsavel_id,operator);assert.equal(r.user_id,operator);assert.equal(r.status,'simulado');
  assert.match(r.titulo,/TESTE.*Pedido aguardando revisão/i);assert.match(r.texto,/10[^0-9]+Caneca personalizada/i);assert.match(r.texto,/275,00/);assert.match(r.texto,/briefing/i);assert.doesNotMatch(r.texto,/ord_[a-f0-9]+/i);
  const pendingInbox=await api('/api/avisos',{unit});assert.ok(pendingInbox.json.avisos.some(a=>a.id===r.id));
  const approve=()=>api('/api/contacts/'+contact+'/clara-order-review',{unit,method:'POST',body:{noteId:note.id,action:'approve'}});
  const approved=await approve();assert.equal(approved.status,200);assert.ok(approved.json.orderId);
  const order=orders(unit).find(o=>o.id===approved.json.orderId);assert.ok(order);
  const registration=()=>naUnidade(unit,()=>db.prepare("SELECT a.id,a.titulo,a.texto,a.responsavel_id,w.status,w.user_id FROM avisos a LEFT JOIN avisos_whats w ON w.aviso_id=a.id WHERE a.chave=?").all('clara-order-registered:'+order.id));
  const rows=registration();
  assert.equal(rows.length,1,'RED_LAB_REGISTERED_NOTICE exactly one notice before artwork or Pix');
  const n=rows[0];
  assert.equal(n.responsavel_id,operator);assert.equal(n.user_id,operator);assert.equal(n.status,'simulado');
  assert.match(n.titulo,/TESTE.*Pedido registrado/i);assert.match(n.texto,/10[^0-9]+Caneca personalizada/i);assert.match(n.texto,/275,00/);assert.match(n.texto,/briefing/i);assert.match(n.texto,/arte/i);assert.ok(!n.texto.includes(order.id));
  assert.equal(naUnidade(unit,()=>db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraHomologationPixRequest')=1").get(contact).n),0);
  assert.equal(naUnidade(unit,()=>db.prepare('SELECT COUNT(*) n FROM fin_entry_payments').get().n),0);
  assert.equal(naUnidade(unit,()=>db.prepare('SELECT COUNT(*) n FROM artwork_versions').get().n),0);
  const repeated=await approve();assert.equal(repeated.status,200);assert.equal(repeated.json.deduplicated,true);assert.equal(repeated.json.orderId,order.id);assert.deepEqual(registration(),rows);assert.deepEqual(pending(),reviewRows);
  const inbox=await api('/api/avisos',{unit});assert.equal(inbox.status,200);assert.ok(inbox.json.avisos.some(a=>a.id===n.id));
  assert.deepEqual(snapshot(principal),mainBefore);assert.deepEqual(snapshot(other),otherBefore);assert.equal(transportCalls,0);
  console.log('PASS_CLARA_LAB_REGISTERED_NOTICE before artwork/Pix, exact recipient, simulated, once, visible, no external delivery or technical identifier');
  process.exit(0);
} catch(error) { console.error(error); process.exit(1); }
