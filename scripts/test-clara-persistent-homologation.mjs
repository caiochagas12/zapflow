import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const realReception = process.argv.includes('--real-reception');
const realMugs = process.argv.includes('--real-mugs');
const boundedReal = realReception || realMugs;
if (boundedReal) {
  const inDocker=fs.existsSync('/.dockerenv');
  if (realReception && inDocker) throw new Error('EVAL de recepção exige Ollama no host local.');
  if (realMugs) {
    const ocr=spawnSync('tesseract',['--list-langs'],{encoding:'utf8',windowsHide:true});
    if(ocr.status!==0 || !/\bpor\b/.test(ocr.stdout||'') || !/\beng\b/.test(ocr.stdout||'')){
      console.error('BLOCKED: OCR português/inglês indisponível. Nenhuma pontuação.');
      process.exit(2);
    }
    if(inDocker){
      const routes=fs.readFileSync('/proc/net/route','utf8').trim().split('\n').slice(1);
      const routes6=fs.readFileSync('/proc/net/ipv6_route','utf8').trim().split('\n');
      if(routes.some(l=>l.trim().split(/\s+/)[1]==='00000000')||routes6.some(l=>l.trim().split(/\s+/)[1]==='00'&&!l.trim().endsWith('lo')))throw new Error('EVAL de canecas em Docker exige rede interna sem rota externa.');
    }
  }
  process.env.NODE_ENV = 'test';
  process.env.ZAPFLOW_TEST_MEMORY = '1';
  delete process.env.TRACKING_PUBLIC_PORT;
  if(!inDocker)await import('./lib/test-network-isolation.mjs');
}
if (process.env.NODE_ENV !== 'test') throw new Error('Somente EVAL isolado.');
const disk = process.env.ZAPFLOW_TEST_MEMORY !== '1';
const realModel = boundedReal || process.argv.includes('--real-model');
if (realModel && disk) throw new Error('EVAL real exige banco em memória.');
const modelBase = realModel && fs.existsSync('/.dockerenv') ? 'http://host.docker.internal:11434' : 'http://127.0.0.1:11434';
if (disk && (!fs.existsSync('/.dockerenv') || !/^\/tmp\/clara-homologation-eval-[\w-]+$/.test(process.env.ZAPFLOW_DATA_DIR || ''))) throw new Error('Disco exige Docker descartável e diretório temporário exclusivo.');
if (!disk) process.env.ZAPFLOW_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clara-homologation-eval-'));
if (boundedReal) {
  const temporary = path.resolve(process.env.ZAPFLOW_DATA_DIR);
  const root = path.resolve(os.tmpdir());
  process.on('exit',()=>{
    if (path.dirname(temporary)===root && path.basename(temporary).startsWith('clara-homologation-eval-')) {
      try { fs.rmSync(temporary,{recursive:true,force:true,maxRetries:3}); } catch {}
    }
  });
}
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
const receptionStarted = Date.now();
const receptionMetrics = [];
let receptionBlocked = false;
if (boundedReal) {
  try {
    const tags = await realFetch(modelBase+'/api/tags',{signal:AbortSignal.timeout(10000),redirect:'error'});
    assert.ok(tags.ok && (await tags.json()).models.some(m=>m.name==='qwen3.5:9b'));
  } catch {
    console.error('BLOCKED: Qwen 9B local indisponível, nenhuma pontuação.');
    process.exit(2);
  }
}
let modelCalls = 0;
const modelRequests = [];
const modelResponses = [];
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.origin === base) return realFetch(input, init);
  if (realModel && url.href === modelBase+'/api/chat') {
    modelCalls++;
    modelRequests.push(JSON.parse(init.body));
    if (!boundedReal) return realFetch(input,{...init,redirect:'error'});
    if (receptionMetrics.length >= 30 || Date.now()-receptionStarted>360000) {
      receptionBlocked=true;
      throw new Error('Orçamento local do EVAL atingido');
    }
    const start=performance.now();
    const m={ok:false,input:null,output:null,ms:0};
    receptionMetrics.push(m);
    try {
      const response=await realFetch(input,{...init,redirect:'error'});
      if(response.ok){
        const data=await response.clone().json();
        m.ok=Boolean(data.message?.content?.trim());
        m.input=data.prompt_eval_count??null;
        m.output=data.eval_count??null;
      }
      return response;
    } finally { m.ms=Math.round(performance.now()-start); }
  }
  if (url.href === 'http://127.0.0.1:11434/api/chat' && modelResponses.length) {
    const body = JSON.parse(init.body);
    modelCalls++;
    modelRequests.push(body);
    return new Response(JSON.stringify({model:body.model,message:{content:modelResponses.shift()},prompt_eval_count:10,eval_count:5}),{status:200,headers:{'Content-Type':'application/json'}});
  }
  if (boundedReal) receptionBlocked=true;
  modelCalls++;
  throw new Error('EVAL não permite conexão externa: '+url.origin);
};
await import('../server/index.mjs');
const { db, naUnidade, setSettingDaUnidade } = await import('../server/db.mjs');
const { redeDb, ID_UNIDADE_PRINCIPAL, bancoDaUnidade } = await import('../server/rede.mjs');
const { createCatalogProduct } = await import('../server/catalog-v3.mjs');
const { handleInboundMessage } = await import('../server/inbound.mjs');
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
  const result = await api('/api/contacts',{method:'POST',unit,body:{name:boundedReal?label:'EVAL '+label,phone:'556600000'+String(phoneCounter++)}});
  assert.equal(result.status,200,JSON.stringify(result)); return result.json.id;
}
async function textTurn(unit, id, text) {
  const result = await api('/api/contacts/'+id+'/send',{method:'POST',unit,body:{mode:'simulate_client',text}});
  assert.equal(result.status,200,JSON.stringify(result)); return result.json;
}
async function normalTurn(id,text) {
  const contact=naUnidade(other,()=>db.prepare('SELECT phone,name FROM contacts WHERE id=?').get(id));
  const sent=[];
  const result=await naUnidade(other,()=>handleInboundMessage({phone:contact.phone,name:contact.name,text,send:async message=>(sent.push(message),{sent:true})}));
  return {replyText:sent.at(-1)||null,paused:Boolean(result.paused),sentCount:sent.length};
}
const comparable = body => JSON.stringify(body).replace(/\[productId: [^\]]+\]/g,'[productId: fixture]').replace(/Data e hora agora: [^\(]+\(fuso/g,'Data e hora agora: fixture (fuso');
async function approveLabReview(unit,contact){
  const note=naUnidade(unit,()=>db.prepare("SELECT id FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraOrderReview.homologation')=1 AND json_extract(meta_json,'$.claraOrderDecision') IS NULL").get(contact));
  assert.ok(note,'operator review must precede persistence');
  const result=await api('/api/contacts/'+contact+'/clara-order-review',{unit,method:'POST',body:{noteId:note.id,action:'approve'}});
  assert.equal(result.status,200,JSON.stringify(result));assert.ok(result.json.orderId);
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
    setSettingDaUnidade('auto_reply_rules',{enabled:true,aiFallback:true,aiDebounceSec:0,welcome:{enabled:true,text:'Boas-vindas por regra (fixture)'},away:{enabled:false},keywords:[]});
    setSettingDaUnidade('ai_config',{ provider:'ollama',model:'qwen3.5:9b',baseUrl:boundedReal?modelBase:'http://127.0.0.1:11434',autoReply:true });
    setSettingDaUnidade('company_profile',{companyName:'Fixture',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'});
    createCatalogProduct({name:'Caneca personalizada',price:28,unit:'un',item_type:'service',track_stock:false,category:'Personalizados'});
  });
  if (!disk && !realModel && !process.argv.includes('--resume-only') && !process.argv.includes('--conversation-polish-only')) {
    const revised = await setupContact(unit,'quantidade e pagamento revisados');
    const original = await throughSummary(unit,revised);
    assert.match(original.aiReply?.replyText || '',/10 unidades.*275,00/s);
    const quantity = await textTurn(unit,revised,'Mude para 20');
    assert.match(quantity.aiReply?.replyText || '',/20 unidades.*555,00/s,'a correção curta deve atualizar a cotação');
    assert.match(quantity.aiReply?.replyText || '',/48h/);
    const method = await textTurn(unit,revised,'Prefiro pagar no cartão.');
    assert.match(method.aiReply?.replyText || '',/20 unidades.*560,00/s,'mudar pagamento não pode restaurar a quantidade antiga');
    assert.match(method.aiReply?.replyText || '',/48h/);
    const state = naUnidade(unit,()=>JSON.parse(db.prepare('SELECT state_json FROM clara_order_runtime WHERE contact_id=?').get(revised).state_json));
    assert.equal(state.quantity,20);
    assert.equal(state.payment,'cartão');
    assert.equal(state.artwork.received,true);
    assert.equal(orders(unit).length,0,'alterações não autorizam a criação');
    const before = snapshot(unit);
    const cancel = await textTurn(unit,revised,'Quero cancelar.');
    assert.equal(cancel.paused,true);
    assert.equal(cancel.aiReply?.replyText ?? cancel.reply ?? null,null);
    const afterCancel = naUnidade(unit,()=>db.prepare("SELECT body,meta_json FROM messages WHERE contact_id=? ORDER BY rowid DESC LIMIT 1").get(revised));
    assert.equal(JSON.parse(afterCancel.meta_json).claraCancellationReview,true);
    await textTurn(unit,revised,'Sim, confirmo.');
    assert.deepEqual(snapshot(unit),before,'cancelamento pendente bloqueia confirmação posterior');
    console.log('PASS: correção de quantidade e meio de pagamento preserva arte, novo prazo, total e revisão silenciosa.');
    if(process.argv.includes('--quantity-change-only'))process.exit(0);
  }
  if (!realModel && !process.argv.includes('--resume-only')) {
    const fresh = await setupContact(unit,'linguagem comercial');
    assert.equal((await textTurn(unit,fresh,'Ola boa noite')).aiReply?.replyText,'Olá, como podemos ajudar?');
    const bulk = 'Preciso de 20 canecas para presente da minha empresa, todas com o nome de cada um e uma foto da logo da empresa';
    assert.equal((await textTurn(unit,fresh,bulk)).aiReply?.replyText,'Claro! Pode nos enviar o logo e a lista de nomes.');
    const quoteReply = (await photo(unit,fresh)).reply || '';
    assert.match(quoteReply,/R\$ 560,00/);
    assert.match(quoteReply,/R\$ 555,00/);
    assert.match(quoteReply,/50%/);
    assert.doesNotMatch(quoteReply,/recebi a arte|\?/i);
    assert.equal(orders(unit).length,0);
    const originalProfile=naUnidade(unit,()=>db.prepare("SELECT value FROM settings WHERE key='company_profile'").get().value);
    try {
      naUnidade(unit,()=>{
        db.prepare("UPDATE products SET price=30 WHERE name='Caneca personalizada'").run();
        setSettingDaUnidade('company_profile',{...JSON.parse(originalProfile),pixDiscountPercent:10});
      });
      const changedRate=await setupContact(unit,'configuração alterada');
      await textTurn(unit,changedRate,'Quero 20 canecas personalizadas.');
      const changedReply=(await photo(unit,changedRate)).reply || '';
      assert.match(changedReply,/R\$ 600,00/);
      assert.match(changedReply,/R\$ 540,00/);
      assert.doesNotMatch(changedReply,/560,00|555,00/);
    } finally {
      naUnidade(unit,()=>{
        db.prepare("UPDATE products SET price=28 WHERE name='Caneca personalizada'").run();
        setSettingDaUnidade('company_profile',JSON.parse(originalProfile));
      });
    }
    console.log('PASS: saudação, pedido de logo e nomes, cotação e sinal sem pergunta repetitiva.');
    if(process.argv.includes('--conversation-polish-only'))process.exit(0);
  }
  if (!realModel) {
    const r = await setupContact(unit,'retomada manual');
    await textTurn(unit,r,'Quero 20 canecas personalizadas.');
    await photo(unit,r);
    const manual = await api('/api/contacts/'+r+'/send',{method:'POST',unit,body:{mode:'human',text:'no pix'}});
    assert.equal(manual.status,200);
    const paused = await textTurn(unit,r,'no pix');
    assert.equal(paused.paused,true);
    const replies = () => naUnidade(unit,()=>db.prepare("SELECT body FROM messages WHERE contact_id=? AND sender='ai' ORDER BY rowid").all(r));
    const count = replies().length;
    const resumed = await api('/api/contacts/'+r+'/automation',{method:'POST',unit,body:{paused:false}});
    assert.equal(resumed.status,200);
    assert.equal(resumed.json.resumedTurn,true,'retomar IA deve processar a mensagem recebida durante a pausa manual');
    assert.equal(replies().length,count+1);
    assert.match(replies().at(-1).body,/retirar na loja ou receber por entrega/i);
    assert.equal((await api('/api/contacts/'+r+'/automation',{method:'POST',unit,body:{paused:false}})).json.resumedTurn,false);
    assert.equal(replies().length,count+1,'não duplicar resposta em nova retomada');
    assert.equal(orders(unit).length,0,'retomada não é confirmação de pedido');
    const addressContact=await setupContact(unit,'endereço e retomada');
    await textTurn(unit,addressContact,'Preciso de 20 canecas personalizadas para presentear minha equipe, com nomes e logo da empresa.');
    await photo(unit,addressContact); await textTurn(unit,addressContact,'no pix');
    const addressReplies=()=>naUnidade(unit,()=>db.prepare("SELECT body FROM messages WHERE contact_id=? AND sender='ai' ORDER BY rowid").all(addressContact));
    const beforeAddress=addressReplies().length;
    const beforeModel=modelCalls;
    modelResponses.push(JSON.stringify({kind:'human_review'}));
    const missingAddress=await textTurn(unit,addressContact,'Retirar na loja, qual o endereço de vocês?');
    modelResponses.length=0;
    assert.equal(missingAddress.paused,true);assert.equal(addressReplies().length,beforeAddress);
    modelResponses.push(JSON.stringify({kind:'human_review'}));
    const stillMissing=await api('/api/contacts/'+addressContact+'/automation',{method:'POST',unit,body:{paused:false}});
    modelResponses.length=0;
    assert.equal(stillMissing.json.resumedTurn,false,'retomada sem fato confirmado não declara resposta');
    assert.equal(addressReplies().length,beforeAddress);
    naUnidade(unit,()=>db.prepare("UPDATE messages SET body=?,meta_json=json_remove(meta_json,'$.pickupAddressReview') WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraReview')=1").run('A solicitação precisa de revisão humana. Atendimento pausado.',addressContact));
    assert.equal((await textTurn(unit,addressContact,'qual o endereço para retirada?')).paused,true);
    const {pauseClaraReview}=await import('../server/clara-order-runtime.mjs');
    naUnidade(unit,()=>pauseClaraReview(addressContact,'A solicitação precisa de revisão humana. Atendimento pausado.'));
    assert.equal(addressReplies().length,beforeAddress,'histórico legado com duas revisões continua silencioso');
    const addressProfile=naUnidade(unit,()=>JSON.parse(db.prepare("SELECT value FROM settings WHERE key='company_profile'").get().value));
    const publicPickup='Rua Exemplo, 123, Bairro Teste, Recife - PE, CEP 12345-678';
    naUnidade(unit,()=>setSettingDaUnidade('company_profile',{...addressProfile,pickupAddress:publicPickup}));
    modelResponses.push(JSON.stringify({kind:'human_review'}));
    const resumedAddress=await api('/api/contacts/'+addressContact+'/automation',{method:'POST',unit,body:{paused:false}});
    modelResponses.length=0;
    assert.equal(resumedAddress.json.resumedTurn,true,'retomada deve reprocessar a revisão Clara após cadastrar endereço');
    assert.equal(addressReplies().length,beforeAddress+1,'resposta real deve persistir');
    assert.ok(addressReplies().at(-1).body.includes(publicPickup),'endereço público configurado, não inventado');
    const conciseAddressReply=addressReplies().at(-1).body;
    assert.equal(conciseAddressReply,'Nosso endereço para retirada é '+publicPickup+'.\n\nConfirmando: 20 unidades de Caneca personalizada; pagamento via PIX. Total com desconto de R$ 5,00 no PIX: R$ 555,00. Sinal de 50%: R$ 277,50. Retirada na loja. Prazo mínimo: 48h após pagamento do sinal. Está correto?','resposta direta, resumo comercial conciso e sem repetir mensagens do cliente');
    const addressQuote=naUnidade(unit,()=>JSON.parse(db.prepare("SELECT meta_json FROM messages WHERE contact_id=? AND sender='ai' ORDER BY rowid DESC LIMIT 1").get(addressContact).meta_json).claraQuote);
    assert.equal(addressQuote.text,conciseAddressReply,'recibo vinculado ao texto exato');
    assert.match(addressQuote.briefing,/nomes e logo da empresa/,'instruções originais permanecem no registro interno');
    assert.match(addressQuote.briefing,/qual o endereço para retirada\?/);
    assert.equal(addressQuote.images.length,1);
    assert.equal(modelCalls,beforeModel,'nem endereço ausente nem cadastrado precisa do modelo');
    assert.equal((await api('/api/contacts/'+addressContact+'/automation',{method:'POST',unit,body:{paused:false}})).json.resumedTurn,false);
    assert.equal(addressReplies().length,beforeAddress+1);
    const addressInquiry=await setupContact(unit,'endereço sem pedido');
    assert.equal((await textTurn(unit,addressInquiry,'qual o endereço para retirada?')).aiReply?.replyText,'Nosso endereço para retirada é '+publicPickup+'.');
    assert.equal(orders(unit).length,0,'pergunta de endereço não cria pedido');
    const stored=await api('/api/company-profile',{unit});
    assert.equal(stored.json.pickupAddress,publicPickup);
    assert.equal((await api('/api/company-profile',{unit,method:'PUT',body:{...stored.json,pickupAddress:publicPickup}})).json.companyProfile.pickupAddress,publicPickup);
    naUnidade(unit,()=>setSettingDaUnidade('company_profile',addressProfile));
    console.log('PASS PICKUP_ADDRESS_RESUME: endereço ausente revisa em silêncio, configuração conhecida retoma e preserva resumo, sem modelo ou duplicação.');
    const cancel = await setupContact(unit,'cancelamento pendente');
    await textTurn(unit,cancel,'Quero 20 canecas personalizadas.');
    await api('/api/contacts/'+cancel+'/automation',{method:'POST',unit,body:{paused:true,hours:2}});
    await textTurn(unit,cancel,'Quero cancelar o pedido e receber meu sinal de volta.');
    const before = naUnidade(unit,()=>db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND sender='ai'").get(cancel).n);
    await api('/api/contacts/'+cancel+'/automation',{method:'POST',unit,body:{paused:false}});
    assert.equal(naUnidade(unit,()=>db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND sender='ai'").get(cancel).n),before);
    assert.ok(naUnidade(unit,()=>db.prepare("SELECT id FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraCancellationReview')=1").get(cancel)));
    assert.ok(naUnidade(unit,()=>db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(cancel).ai_paused_until));
    console.log('PASS: retomada de pausa manual com contexto, sem duplicar, cancelamento em revisão silenciosa.');
    if(process.argv.includes('--resume-only')) {
      assert.equal(orders(unit).length,0);
      const revision=await textTurn(unit,addressContact,'Na verdade, 16.');
      assert.match(revision.aiReply?.replyText || '',/Confirmando: 16 unidades.*443,00.*221,50.*48h/s,'correção curta após resumo com endereço recalcula quantidade, total, sinal e prazo');
      const revisedQuote=naUnidade(unit,()=>JSON.parse(db.prepare("SELECT meta_json FROM messages WHERE contact_id=? AND sender='ai' ORDER BY rowid DESC LIMIT 1").get(addressContact).meta_json).claraQuote);
      assert.equal(revisedQuote.items[0].quantity,16);
      assert.equal(revisedQuote.images.length,1);
      assert.equal(revisedQuote.logistics,'retirada');
      assert.equal(revisedQuote.payment,'PIX');
      assert.equal(orders(unit).length,0,'correção não é aceite');
      await textTurn(unit,addressContact,'Sim, confirmo.');
      assert.equal(orders(unit).length,0);await approveLabReview(unit,addressContact);
      assert.equal(orders(unit).length,1,'revisão humana após aceite cria um pedido');
      const order=orders(unit)[0];
      assert.equal(order.deposit_required_cents,22150);
      assert.match(order.notes,/nomes e logo da empresa/);
      assert.ok(order.notes.includes(revision.aiReply.replyText),'registro conserva exatamente a cotação aceita');
      assert.equal(snapshot(unit).order_attachments.length,1);
      await textTurn(unit,addressContact,'Sim, confirmo.');
      assert.equal(orders(unit).length,1,'aceite repetido não duplica');
      console.log('PASS: aceite do resumo conciso preserva briefing, arte, sinal e idempotência.');
      process.exit(0);
    }
  }
  if (realMugs) {
    const {runMugs}=await import('./lib/clara-real-mugs.mjs');
    const code=await runMugs({unit,principal,other,setupContact,textTurn,photo,api,db,naUnidade,setSettingDaUnidade,modelRequests,metrics:receptionMetrics,blocked:()=>receptionBlocked,started:receptionStarted});
    process.exit(code);
  }
  if (realReception) {
    if (process.argv.includes('--qualification-normal')) {
      const {runNormalQualification}=await import('./lib/clara-local-normal-qualification.mjs');
      process.exit(await runNormalQualification({unit,principal,other,setupContact,normalTurn,db,naUnidade,setSettingDaUnidade,createCatalogProduct,modelRequests,metrics:receptionMetrics,blocked:()=>receptionBlocked,started:receptionStarted}));
    }
    const {runReception}=await import(process.argv.includes('--qualification-long')
      ? './lib/clara-local-qualification.mjs'
      : './lib/clara-real-reception.mjs');
    const code=await runReception({unit,principal,other,setupContact,textTurn,db,naUnidade,setSettingDaUnidade,createCatalogProduct,modelRequests,metrics:receptionMetrics,blocked:()=>receptionBlocked,started:receptionStarted});
    process.exit(code);
  }
  if (realModel) {
    const config={provider:'ollama',model:'qwen3.5:9b',baseUrl:modelBase,autoReply:true};
    for(const id of [unit,other])naUnidade(id,()=>{
      setSettingDaUnidade('ai_config',config);
      setSettingDaUnidade('active_packs',[]);
      setSettingDaUnidade('company_profile',{companyName:'D Artes',serviceRules:'Atendemos empresas e pessoas físicas. Aceitamos Pix e cartões de crédito e débito. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'});
    });
    const before=snapshot(unit);
    const question='Vocês atendem empresas?';
    const c1=await setupContact(unit,'conversa comercial');
    const c2=await setupContact(other,'conversa comercial');
    const simulated=await textTurn(unit,c1,question);
    const normal=await normalTurn(c2,question);
    for (const reply of [simulated.aiReply?.replyText,normal.replyText]) {
      assert.match(reply||'',/sim|empresa|pessoa jurídica/i);
      assert.doesNotMatch(reply||'',/\[TESTE\]|simulad|homologa|Sandbox/i);
    }
    assert.equal(simulated.paused,false);
    assert.equal(normal.paused,false);
    assert.equal(modelCalls,2);
    assert.equal(modelRequests[0].model,modelRequests[1].model);
    assert.deepEqual(modelRequests[0].options,modelRequests[1].options);
    assert.equal(comparable(modelRequests[0]),comparable(modelRequests[1]));
    assert.doesNotMatch(JSON.stringify(modelRequests),/homologação|simulação|\[TESTE\]|Sandbox/i);
    naUnidade(unit,()=>setSettingDaUnidade('clara_autonomous_order_enabled',true));
    const c=await setupContact(unit,'revisão');
    const reply=await textTurn(unit,c,'Ola boa noite, me fale sobre astronomia.');
    assert.equal(reply.aiReply?.replyText,null);
    assert.equal(reply.paused,true);
    const c3=await setupContact(other,'revisão');
    const normalReview=await normalTurn(c3,'Ola boa noite, me fale sobre astronomia.');
    assert.equal(normalReview.replyText,null);
    assert.equal(normalReview.sentCount,0);
    assert.equal(normalReview.paused,true);
    assert.equal(modelCalls,4,'quatro respostas do Qwen local, sem substituição');
    assert.deepEqual(snapshot(unit),before);
    assert.equal(orders(other).length,0);
    console.log('PASS Qwen local: atendimento normal e homologação com mesmo modelo, revisão silenciosa, sem efeitos comerciais. Chamadas reais:',modelCalls);
    process.exit(0);
  }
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
  const delayed = await setupContact(unit,'mensagens agrupadas');
  naUnidade(unit,()=>setSettingDaUnidade('auto_reply_rules',{enabled:false,aiFallback:true,aiDebounceSec:1,welcome:{enabled:false},away:{enabled:false},keywords:[]}));
  assert.equal((await textTurn(unit,delayed,'Ola')).scheduled,true);
  assert.equal((await textTurn(unit,delayed,'boa noite')).scheduled,true);
  const delayedRows = ()=>naUnidade(unit,()=>db.prepare("SELECT body,meta_json FROM messages WHERE contact_id=? AND sender='ai'").all(delayed));
  for(let i=0;i<30 && !delayedRows().length;i++)await new Promise(resolve=>setTimeout(resolve,200));
  assert.equal(delayedRows().length,1,'mesma janela de agrupamento da entrada convencional');
  assert.match(delayedRows()[0].body,/como podemos ajudar/);
  assert.equal(JSON.parse(delayedRows()[0].meta_json).simulated,true);
  assert.notEqual(JSON.parse(delayedRows()[0].meta_json).sent,true,'nada foi entregue ao WhatsApp');
  naUnidade(unit,()=>setSettingDaUnidade('auto_reply_rules',{enabled:false,aiFallback:true,aiDebounceSec:0,welcome:{enabled:false},away:{enabled:false},keywords:[]}));
  const forbiddenInbound = await naUnidade(unit,()=>handleInboundMessage({phone:'556600009999',text:'Ola boa noite',send:async()=>{throw new Error('Transporte nunca permitido na unidade fictícia');}}));
  assert.equal(forbiddenInbound.blocked,true);
  for (const message of ['Ola boa noite', 'Ol\u00e1, boa noite! Tudo bem?', 'Oi, bom dia!', 'Oi boa tarde', 'Boa noite, tudo bom?']) {
    const greetingContact = await setupContact(unit,'sauda\u00e7\u00e3o');
    const response = await textTurn(unit,greetingContact,message);
    assert.match(response.aiReply?.replyText || '',/como podemos ajudar/,message);
    assert.equal(response.paused,false,message);
    assert.equal(naUnidade(unit,()=>db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(greetingContact).ai_paused_until),null,message);
  }
  const mixedGreeting = await setupContact(unit,'sauda\u00e7\u00e3o com pedido fora de escopo');
  modelResponses.push(JSON.stringify({kind:'human_review'}));
  const review = await textTurn(unit,mixedGreeting,'Ola boa noite, me fale sobre astronomia.');
  assert.equal(review.paused,true);
  assert.equal(review.aiReply?.replyText,null);
  assert.equal(naUnidade(unit,()=>db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND sender='ai'").get(mixedGreeting).n),0);
  assert.equal(modelRequests.length,1,'mesmo adaptador deve decidir quando a resposta não é determinística');
  assert.ok(naUnidade(unit,()=>db.prepare("SELECT id FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraReview')=1").get(mixedGreeting)));
  const fallback = await setupContact(unit,'conversa natural');
  modelResponses.push('Trabalhamos com personalizados.');
  const answer = await textTurn(unit,fallback,'Vocês atendem empresas?');
  assert.equal(answer.aiReply?.replyText,'Trabalhamos com personalizados.');
  const ordinary = await setupContact(other,'conversa normal');
  modelResponses.push('Trabalhamos com personalizados.');
  const normal = await normalTurn(ordinary,'Vocês atendem empresas?');
  assert.equal(normal.replyText,answer.aiReply?.replyText);
  assert.equal(normal.sentCount,1);
  assert.equal(comparable(modelRequests[1]),comparable(modelRequests[2]),'mesmo modelo, instruções, contexto e parâmetros');
  assert.doesNotMatch(JSON.stringify(modelRequests[1]),/homologação|simulação|\[TESTE\]|Sandbox/i);
  const ordinaryReview = await setupContact(other,'revisão normal');
  modelResponses.push(JSON.stringify({kind:'human_review'}));
  const normalReview = await normalTurn(ordinaryReview,'Ola boa noite, me fale sobre astronomia.');
  assert.equal(normalReview.paused,true);
  assert.equal(normalReview.replyText,null);
  assert.equal(normalReview.sentCount,0);
  assert.equal(comparable(modelRequests[0]),comparable(modelRequests[3]));
  const noPaidProvider = await setupContact(unit,'provedor não permitido');
  naUnidade(unit,()=>setSettingDaUnidade('ai_config',{provider:'openai',model:'gpt-5-mini',apiKey:'fixture-not-a-real-key',autoReply:true}));
  const blocked = await textTurn(unit,noPaidProvider,'Vocês atendem empresas?');
  assert.equal(blocked.aiReply?.replyText,null);
  assert.equal(modelCalls,4,'nenhum provedor pago pode ser chamado no laboratório');
  naUnidade(unit,()=>setSettingDaUnidade('ai_config',{provider:'ollama',model:'qwen3.5:9b',baseUrl:'http://127.0.0.1:11434',autoReply:true}));
  assert.deepEqual(snapshot(unit),beforeGreeting);
  const greeting = await textTurn(unit,id,'Oi, tudo bem?');
  assert.match(greeting.aiReply?.replyText || '',/como podemos ajudar/);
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
  assert.equal(orders(unit).length,0);await approveLabReview(unit,id);
  assert.equal(orders(unit).length,1,'revisão humana autorizada persiste exatamente um pedido');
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
  const shippingReview = await throughSummary(unit,shipping,'Envio');
  assert.equal(shippingReview.aiReply?.replyText,null);
  assert.equal(shippingReview.paused,true);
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
  assert.equal((await api('/api/contacts/'+managerContact+'/automation',{method:'POST',unit,body:{paused:false}})).status,403,'gestor não dono não pode retomar um turno de homologação persistente');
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
  assert.equal(modelCalls,4,'somente os quatro cenários de paridade usam fixture do modelo');
  assert.equal(modelResponses.length,0);
  console.log('PASS: retirada, sinal, arte, repetição, cancelamento/envio, preço, flag, isolamento, número cadastrado, sessão e permissões.');
  console.log('Modelo:',modelCalls,'chamadas simuladas; nenhum acesso externo.');
  if(disk) console.log('Pedido persistido:',order.id);
  process.exit(0);
} catch (error) { console.error(error); process.exit(1); }

