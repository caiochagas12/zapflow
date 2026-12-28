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
const tables = ['orders','order_lines','fin_entries','stock_movements','order_attachments'];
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
  if (process.argv.includes('--verify-restart')) {
    assert.ok(disk);
    const rows = orders(unit);
    assert.equal(rows.length,1);
    assert.equal(rows[0].customer_origin,'Homologação Clara');
    assert.equal(snapshot(unit).fin_entries[0].status,'pending');
    assert.equal(snapshot(unit).order_attachments.length,1);
    assert.equal(orders(principal).length,0);
    assert.equal(orders(other).length,0);
    const boot = await api('/api/bootstrap',{unit});
    assert.equal(boot.status,200);
    assert.ok(boot.json.orders.some(o=>o.id===rows[0].id));
    const attachment=snapshot(unit).order_attachments[0];
    const download = await fetch(base+'/api/orders/'+rows[0].id+'/attachments/'+attachment.id,{headers:{'x-zapflow-unidade':unit,Origin:base,Cookie:[...jar].map(([k,v])=>k+'='+v).join('; ')}});
    assert.equal(download.status,200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()),Buffer.from(art.split(',')[1],'base64'));
    await textTurn(unit,rows[0].contact_id,'Sim, confirmo.');
    assert.equal(orders(unit).length,1,'confirmação depois do restart não duplica');
    console.log('PASS: reinício de processo, pedido e anexo persistidos, pedido visível no bootstrap, outras unidades sem pedidos.');
    process.exit(0);
  }
  const company = redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id=?').get(principal).empresa_id;
  for (const id of [unit, other]) {
    redeDb.prepare('INSERT INTO rede_unidades(id,empresa_id,nome,arquivo,criado_em,atualizado_em) VALUES (?,?,?,?,?,?)').run(id,company,id,id+'.sqlite',now,now);
    bancoDaUnidade(id);
  }
  for (const id of [principal,unit,other]) naUnidade(id,()=>{
    setSettingDaUnidade('clara_autonomous_order_enabled',true);
    setSettingDaUnidade('ai_config',{ provider:'ollama',model:'qwen3.5:9b',baseUrl:'http://127.0.0.1:11434',autoReply:true });
    setSettingDaUnidade('company_profile',{companyName:'Fixture',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'});
    createCatalogProduct({name:'Caneca personalizada',price:28,unit:'un',item_type:'service',track_stock:false,category:'Personalizados'});
  });
  const mainBefore = snapshot(principal), otherBefore = snapshot(other);
  const { claraHomologationAllowed } = await import('../server/clara-order-runtime.mjs');
  assert.equal(claraHomologationAllowed(),false,'sem contexto explícito');
  assert.equal(naUnidade(principal,claraHomologationAllowed),false,'principal bloqueada');
  assert.equal(naUnidade(other,claraHomologationAllowed),false,'unidade diferente bloqueada');
  assert.equal(naUnidade(unit,claraHomologationAllowed),true);
  const defaultOff = await setupContact(unit,'flag desativada');
  naUnidade(unit,()=>setSettingDaUnidade('clara_autonomous_order_enabled',false));
  await throughSummary(unit,defaultOff); await textTurn(unit,defaultOff,'Sim, confirmo.');
  assert.equal(orders(unit).length,0,'flag desativada impede criação');
  naUnidade(unit,()=>setSettingDaUnidade('clara_autonomous_order_enabled',true));
  const id = await setupContact(unit,'retirada');
  const beforeGreeting = snapshot(unit);
  for (const message of ['Ola boa noite', 'Ol\u00e1, boa noite! Tudo bem?', 'Oi, bom dia!', 'Oi boa tarde', 'Boa noite, tudo bom?']) {
    const greetingContact = await setupContact(unit,'sauda\u00e7\u00e3o');
    const response = await textTurn(unit,greetingContact,message);
    assert.match(response.aiReply?.replyText || '',/Como posso ajudar/,message);
    assert.equal(response.paused,false,message);
    assert.equal(naUnidade(unit,()=>db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(greetingContact).ai_paused_until),null,message);
  }
  const mixedGreeting = await setupContact(unit,'sauda\u00e7\u00e3o com pedido fora de escopo');
  const review = await textTurn(unit,mixedGreeting,'Ola boa noite, me fale sobre astronomia.');
  assert.equal(review.paused,true);
  assert.doesNotMatch(review.aiReply?.replyText || '',/Como posso ajudar/);
  assert.deepEqual(snapshot(unit),beforeGreeting);
  const greeting = await textTurn(unit,id,'Oi, tudo bem?');
  assert.match(greeting.aiReply?.replyText || '',/Como posso ajudar/);
  const quantity = await textTurn(unit,id,'Quero canecas personalizadas.');
  assert.match(quantity.aiReply?.replyText || '',/Qual quantidade você precisa/);
  await textTurn(unit,id,'10');
  await photo(unit,id);
  await textTurn(unit,id,'PIX');
  const summary = await textTurn(unit,id,'Retirada');
  assert.match(summary.aiReply?.replyText || '',/Confirmando: 10 unidades.*275,00/s);
  assert.match(summary.aiReply?.replyText || '',/Retirada na loja.*24h/s);
  assert.equal(orders(unit).length,0);
  await textTurn(unit,id,'Sim, confirmo.');
  assert.equal(orders(unit).length,1,'simulação autorizada precisa persistir exatamente um pedido');
  const order = orders(unit)[0];
  assert.equal(order.customer_origin,'Homologação Clara');
  assert.match(order.notes,/PEDIDO DE TESTE/);
  assert.equal(order.deposit_required_cents,13750);
  assert.equal(order.logistics_state,'retirada');
  assert.equal(snapshot(unit).fin_entries[0].status,'pending');
  assert.equal(snapshot(unit).order_attachments.length,1);
  await textTurn(unit,id,'Sim, confirmo.');
  assert.equal(orders(unit).length,1);
  const beforeCancel = snapshot(unit);
  await textTurn(unit,id,'Quero cancelar e receber meu sinal de volta.');
  assert.deepEqual(snapshot(unit),beforeCancel);
  assert.ok(naUnidade(unit,()=>db.prepare("SELECT id FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraCancellationReview')=1").get(id)));
  const shipping = await setupContact(unit,'envio');
  await throughSummary(unit,shipping,'Envio');
  assert.equal(orders(unit).length,1);
  assert.ok(naUnidade(unit,()=>db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(shipping).ai_paused_until));
  for (const id of [principal,other]) {
    const c = await setupContact(id,'bloqueado');
    await throughSummary(id,c);
    await textTurn(id,c,'Sim, confirmo.');
    assert.equal(orders(id).length,0);
  }
  const changed = await setupContact(unit,'preço alterado');
  await throughSummary(unit,changed);
  naUnidade(unit,()=>db.prepare('UPDATE products SET price=29 WHERE name=?').run('Caneca personalizada'));
  await textTurn(unit,changed,'Sim, confirmo.');
  assert.equal(orders(unit).length,1,'preço alterado bloqueia transação');
  naUnidade(unit,()=>db.prepare('UPDATE products SET price=28 WHERE name=?').run('Caneca personalizada'));
  const mixed = await setupContact(unit,'histórico comum');
  naUnidade(unit,()=>setSettingDaUnidade('clara_autonomous_order_enabled',false));
  await textTurn(unit,mixed,'Quero 10 canecas personalizadas.');
  naUnidade(unit,()=>setSettingDaUnidade('clara_autonomous_order_enabled',true));
  await photo(unit,mixed); await textTurn(unit,mixed,'PIX'); await textTurn(unit,mixed,'Retirada'); await textTurn(unit,mixed,'Sim, confirmo.');
  assert.equal(orders(unit).length,1,'conversa comum não autoriza pedido de homologação');
  const registered = await setupContact(unit,'número cadastrado');
  naUnidade(unit,()=>db.prepare('INSERT INTO wa_numeros(id,nome,provedor,webhook_token,ativo,criado_em,atualizado_em) VALUES (?,?,?,?,0,?,?)').run('wa_fixture','Fixture','fixture','fixture',now,now));
  assert.equal(naUnidade(unit,claraHomologationAllowed),false);
  await throughSummary(unit,registered); await textTurn(unit,registered,'Sim, confirmo.');
  assert.equal(orders(unit).length,1,'número cadastrado bloqueia homologação');
  naUnidade(unit,()=>db.prepare('DELETE FROM wa_numeros WHERE id=?').run('wa_fixture'));
  const unauthorized = await setupContact(unit,'sem sessão');
  const ownerJar = new Map(jar);
  const noAuth = await api('/api/contacts/'+unauthorized+'/send',{method:'POST',unit,cookie:false,body:{mode:'simulate_client',text:'Sim, confirmo.'}});
  assert.equal(noAuth.status,401);
  jar=ownerJar;
  const cargos=(await api('/api/rede/cargos')).json.cargos;
  const gestor=cargos.find(c=>c.nome==='Gestor de unidade');
  assert.ok(gestor);
  const manager={nome:'Gestor EVAL',email:'manager@fixture.test',senha:'FixturePass123!',acessos:[{tipo:'unidade',alvoId:unit,cargoId:gestor.id}]};
  assert.equal((await api('/api/rede/pessoas',{method:'POST',body:manager})).status,200);
  jar=new Map();
  assert.equal((await api('/api/auth/login',{method:'POST',body:{email:manager.email,password:manager.senha}})).status,200);
  const managerContact=await setupContact(unit,'gestor não dono');
  await throughSummary(unit,managerContact); await textTurn(unit,managerContact,'Sim, confirmo.');
  assert.equal(orders(unit).length,1,'gestor não dono não habilita modo persistente');
  jar=ownerJar;
  if(disk) {
    const { handleInboundMessage } = await import('../server/inbound.mjs');
    const { pastaDeMidia } = await import('../server/media-storage.mjs');
    await naUnidade(unit,async()=>{
      const folder=pastaDeMidia(unit); fs.mkdirSync(folder,{recursive:true});
      fs.writeFileSync(path.join(folder,'img_fixture_live.png'),Buffer.from(art.split(',')[1],'base64'));
      const send=async()=>({sent:true});
      const inbound=(text,waId,image=false)=>handleInboundMessage({phone:'556600000999',name:'EVAL entrada normal',text,waId,send,...(image?{meta:{imageUrl:'/api/media/img_fixture_live.png'},imageDataUrl:art}:{})});
      await inbound('Quero 10 canecas personalizadas.','fixture-live-1');
      await inbound('Segue a arte.','fixture-live-2',true);
      await inbound('PIX','fixture-live-3');
      await inbound('Retirada','fixture-live-4');
      await inbound('Sim, confirmo.','fixture-live-5');
    });
    assert.equal(orders(unit).length,1,'entrada convencional não autoriza persistência em disco');
  }
  assert.deepEqual(snapshot(principal),mainBefore);
  assert.deepEqual(snapshot(other),otherBefore);
  assert.equal(modelCalls,0,'scenarios determinísticos sem chamadas de modelo');
  console.log('PASS: retirada, sinal, arte, repetição, cancelamento/envio, preço, flag, isolamento, número cadastrado, sessão e permissões.');
  console.log('Modelo:',modelCalls,'chamadas simuladas; nenhum acesso externo.');
  if(disk) console.log('Pedido persistido:',order.id);
  process.exit(0);
} catch (error) { console.error(error); process.exit(1); }

