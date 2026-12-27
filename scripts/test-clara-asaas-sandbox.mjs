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
const { installAsaasSandboxFixture } = await import('./lib/asaas-sandbox-fixture.mjs');
const fixture=installAsaasSandboxFixture(base);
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
  return { status: response.status, json: await response.json(), cacheControl:response.headers.get('cache-control') };
}
const auth = { name:'Owner EVAL', email:'owner@fixture.test', password:'FixturePass123!' };
const unit = 'uni_clara_fixture', other = 'uni_other_fixture', principal = ID_UNIDADE_PRINCIPAL;
const now = new Date().toISOString();
const tables = ['orders','order_lines','fin_entries','fin_entry_payments','stock_movements','order_attachments','clara_pix_intents','avisos'];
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
  const financial=async(orderId,id=unit)=>api('/api/orders/'+orderId+'/financial',{unit:id});
  const sync=async(orderId,id=unit)=>api('/api/orders/'+orderId+'/clara-asaas-sync',{unit:id,method:'POST',body:{}});
  const qr=async(orderId,id=unit,cookie=true)=>api('/api/orders/'+orderId+'/clara-asaas-qr',{unit:id,method:'POST',body:{},cookie});
  const confirm=async(orderId,id=unit)=>api('/api/orders/'+orderId+'/clara-asaas-confirm-test',{unit:id,method:'POST',body:{}});
  if(process.argv.includes('--verify-restart')){
    assert.ok(disk);
    const paid=naUnidade(unit,()=>db.prepare("SELECT * FROM clara_pix_intents WHERE provider='asaas_sandbox' AND status='confirmed'").all());
    assert.equal(paid.length,3);
    for(const intent of paid){
      const f=(await financial(intent.order_id)).json;
      assert.equal(f.claraPix.status,'confirmed');assert.equal(f.receivedCents,13750);assert.equal(f.outstandingCents,13750);
    }
    assert.equal(orders(principal).length,0);assert.equal(orders(other).length,0);
    assert.equal((await api('/api/avisos',{unit})).json.avisos.filter(n=>n.titulo.includes('Sinal recebido')).length,3);
    console.log('PASS: cobranças recebidas, saldo e avisos persistiram após reinício; nenhuma chamada ao provedor no restart do EVAL.');
    process.exit(0);
  }
  const company=redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id=?').get(principal).empresa_id;
  for(const id of [unit,other]){
    redeDb.prepare('INSERT INTO rede_unidades(id,empresa_id,nome,arquivo,criado_em,atualizado_em) VALUES (?,?,?,?,?,?)').run(id,company,id,id+'.sqlite',now,now);bancoDaUnidade(id);
  }
  for(const id of [principal,unit,other])naUnidade(id,()=>{
    setSettingDaUnidade('clara_autonomous_order_enabled',true);
    setSettingDaUnidade('clara_pix_homologation_enabled',true);
    setSettingDaUnidade('clara_pix_homologation_provider','asaas_sandbox');
    setSettingDaUnidade('ai_config',{provider:'ollama',model:'qwen3.5:9b',baseUrl:'http://127.0.0.1:11434',autoReply:true});
    setSettingDaUnidade('company_profile',{companyName:'Fixture',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'});
    createCatalogProduct({name:'Caneca personalizada',price:28,unit:'un',item_type:'service',track_stock:false,category:'Personalizados'});
  });
  const mainBefore=snapshot(principal),otherBefore=snapshot(other);
  const createOrder=async(label)=>{
    const contact=await setupContact(unit,label);await throughSummary(unit,contact);
    const final=await textTurn(unit,contact,'Sim, confirmo.');
    const order=orders(unit).find(o=>o.contact_id===contact);assert.ok(order,JSON.stringify(final));
    return {contact,order,reply:final.aiReply?.replyText};
  };
  const a=await createOrder('Asaas fluxo');
  const initial=(await financial(a.order.id)).json;
  assert.equal(initial.claraPix?.provider,'asaas_sandbox','pedido usa provedor sandbox explicitamente selecionado');
  assert.equal(initial.claraPix.amountCents,13750);
  assert.equal(initial.depositOutstandingCents,13750);
  assert.match(a.reply,/Asaas Sandbox/);
  assert.equal(fixture.calls.length,0,'nenhuma chamada ao provedor na transação do pedido');
  assert.equal((await api('/api/orders/'+a.order.id+'/clara-pix-simulate',{unit,method:'POST',body:{}})).status,409);
  assert.equal((await sync(a.order.id,principal)).status,403);
  assert.equal((await sync(a.order.id,other)).status,403);
  const envToken=process.env.ZAPFLOW_CLARA_ASAAS_SANDBOX_TOKEN;
  process.env.ZAPFLOW_CLARA_ASAAS_SANDBOX_TOKEN='production-not-allowed';
  assert.equal((await sync(a.order.id)).status,403);assert.equal(fixture.calls.length,0);
  process.env.ZAPFLOW_CLARA_ASAAS_SANDBOX_TOKEN=envToken;
  fixture.customerSafe=false;
  assert.equal((await sync(a.order.id)).status,409);
  assert.equal(fixture.created,0);fixture.customerSafe=true;
  fixture.customerDocument=null;
  const missingDoc=await sync(a.order.id);
  assert.equal(missingDoc.status,409);assert.match(missingDoc.json.error,/CPF ou CNPJ/);
  assert.equal(fixture.created,0);assert.equal((await financial(a.order.id)).json.claraPix.createAttempted,false);
  fixture.customerDocument='11111111111';
  assert.equal((await sync(a.order.id)).status,409);assert.equal(fixture.created,0);
  fixture.customerDocument='24971563790';
  assert.equal((await sync(a.order.id)).status,409);assert.equal(fixture.created,0);
  fixture.customerDocument='11.222.333/0001-81';
  const {verifySandboxCustomer,asaasSandboxConfig}=await import('../server/asaas-sandbox.mjs');
  await verifySandboxCustomer(asaasSandboxConfig());
  fixture.customerDocument='24971563792';
  assert.equal((await qr(a.order.id)).status,409,'QR antes de emitir');
  const generated=await sync(a.order.id);
  assert.equal(generated.status,200,JSON.stringify(generated));
  assert.equal(generated.json.claraPix.providerStatus,'PENDING');
  assert.equal(generated.json.depositOutstandingCents,13750);
  assert.equal(fixture.created,1);
  const payment=fixture.payments.get(generated.json.claraPix.providerPaymentId);
  assert.equal(payment.value,137.50);
  assert.equal(payment.externalReference,initial.claraPix.reference);
  assert.equal(payment.customer,fixture.customerId);assert.equal(payment.billingType,'PIX');
  await sync(a.order.id);assert.equal(fixture.created,1);
  const beforeQr=fixture.calls.length;
  assert.equal((await qr(a.order.id,principal)).status,403);
  assert.equal((await qr(a.order.id,other)).status,403);
  const qrJar=new Map(jar);assert.equal((await qr(a.order.id,unit,false)).status,401);jar=qrJar;
  assert.equal(fixture.calls.length,beforeQr);
  for(const mode of ['payload','crc','image','expired']){
    fixture.qrMode=mode;assert.equal((await qr(a.order.id)).status,409);
    assert.equal((await financial(a.order.id)).json.depositOutstandingCents,13750);
  }
  fixture.qrMode='valid';
  const shown=await qr(a.order.id);
  assert.equal(shown.status,200,JSON.stringify(shown));assert.equal(shown.cacheControl,'no-store');
  assert.ok(shown.json.pixQr.encodedImage.startsWith('iVBOR'));
  assert.match(shown.json.pixQr.payload,/^000201/);
  assert.ok(new Date(shown.json.pixQr.expiresAt)>new Date());
  assert.equal(shown.json.depositOutstandingCents,13750);
  assert.equal(fixture.created,1);
  assert.equal((await financial(a.order.id)).json.pixQr,undefined,'QR nao persiste no resumo');
  assert.equal((await qr(a.order.id)).status,200);
  assert.equal(fixture.created,1);
  fixture.timeoutOnGet=true;
  assert.equal((await sync(a.order.id)).status,409);
  assert.equal((await financial(a.order.id)).json.claraPix.providerStatus,'UNAVAILABLE');
  assert.equal((await financial(a.order.id)).json.depositOutstandingCents,13750);
  assert.equal((await sync(a.order.id)).json.claraPix.providerStatus,'PENDING');
  payment.status='CONFIRMED';
  assert.equal((await sync(a.order.id)).json.depositOutstandingCents,13750,'CONFIRMED não é liquidação final');
  assert.equal((await qr(a.order.id)).status,409,'CONFIRMED nao mostra QR');
  payment.status='RECEIVED';
  const { pollClaraAsaasSandbox }=await import('../server/clara-pix-homologation.mjs');
  await naUnidade(unit,()=>pollClaraAsaasSandbox());
  let f=(await financial(a.order.id)).json;
  assert.equal(f.receivedCents,13750);assert.equal(f.outstandingCents,13750);assert.equal(f.depositOutstandingCents,0);
  assert.equal(f.claraPix.status,'confirmed');
  assert.equal((await qr(a.order.id)).status,409,'RECEIVED nao mostra QR');
  const beforeReplay=snapshot(unit);
  await sync(a.order.id);await naUnidade(unit,()=>pollClaraAsaasSandbox());
  assert.deepEqual(snapshot(unit),beforeReplay);
  const b=await createOrder('Recuperação timeout');
  fixture.timeoutOnCreate=true;
  assert.equal((await sync(b.order.id)).status,409);
  assert.equal(fixture.created,2);
  const recovered=await sync(b.order.id);
  assert.equal(recovered.status,200,JSON.stringify(recovered));assert.equal(fixture.created,2,'não repete criação após timeout');
  const bPayment=fixture.payments.get(recovered.json.claraPix.providerPaymentId);
  bPayment.status='RECEIVED';
  naUnidade(unit,()=>db.prepare("UPDATE clara_pix_intents SET provider_status='RECEIVED' WHERE order_id=?").run(b.order.id));
  await naUnidade(unit,()=>pollClaraAsaasSandbox());
  assert.equal((await financial(b.order.id)).json.depositOutstandingCents,0,'retoma baixa interrompida depois da consulta recebida');
  const c=await createOrder('Confirmação externa de teste');
  const cGen=await sync(c.order.id);assert.equal(cGen.status,200);
  const cPaid=await confirm(c.order.id);
  assert.equal(cPaid.status,200,JSON.stringify(cPaid));assert.equal(cPaid.json.depositOutstandingCents,0);
  assert.equal(fixture.confirmCalls,1);await confirm(c.order.id);assert.equal(fixture.confirmCalls,1);
  const wrong=await createOrder('Valor divergente');
  const wrongGen=await sync(wrong.order.id);
  const wrongPay=fixture.payments.get(wrongGen.json.claraPix.providerPaymentId);wrongPay.status='RECEIVED';wrongPay.value=1;
  assert.equal((await sync(wrong.order.id)).status,409);
  assert.equal((await financial(wrong.order.id)).json.depositOutstandingCents,13750);
  const cxl=await createOrder('Cancelado em revisão');
  const cxlGen=await sync(cxl.order.id);
  await textTurn(unit,cxl.contact,'Quero cancelar e receber meu sinal de volta.');
  assert.equal((await qr(cxl.order.id)).status,409,'cancelamento em revisao impede QR');
  fixture.payments.get(cxlGen.json.claraPix.providerPaymentId).status='RECEIVED';
  assert.equal((await sync(cxl.order.id)).status,409);
  assert.equal((await financial(cxl.order.id)).json.depositOutstandingCents,13750);
  const none=await createOrder('Sem criação confirmada');
  fixture.failWithoutCreate=true;const countBefore=fixture.created;
  assert.equal((await sync(none.order.id)).status,409);
  const attempts=fixture.calls.filter(c=>c.method==='POST'&&c.path==='/v3/payments').length;
  assert.equal((await sync(none.order.id)).status,409);
  assert.equal(fixture.calls.filter(c=>c.method==='POST'&&c.path==='/v3/payments').length,attempts);
  assert.equal(fixture.created,countBefore,'falha sem fatura não permite POST duplicado');
  const disabled=await createOrder('Desativação');
  naUnidade(unit,()=>setSettingDaUnidade('clara_pix_homologation_provider','simulated'));
  const callsBefore=fixture.calls.length;
  assert.equal((await sync(disabled.order.id)).status,403);
  assert.equal(fixture.calls.length,callsBefore);
  naUnidade(unit,()=>setSettingDaUnidade('clara_pix_homologation_provider','asaas_sandbox'));
  const ownerJar=new Map(jar);
  assert.equal((await api('/api/orders/'+disabled.order.id+'/clara-asaas-sync',{unit,method:'POST',body:{},cookie:false})).status,401);jar=ownerJar;
  const cargos=(await api('/api/rede/cargos')).json.cargos;
  const gerente=cargos.find(c=>c.nome==='Gestor de unidade');
  const manager={nome:'Gestor EVAL',email:'manager@fixture.test',senha:'FixturePass123!',acessos:[{tipo:'unidade',alvoId:unit,cargoId:gerente.id}]};
  assert.equal((await api('/api/rede/pessoas',{method:'POST',body:manager})).status,200);
  jar=new Map();assert.equal((await api('/api/auth/login',{method:'POST',body:{email:manager.email,password:manager.senha}})).status,200);
  const callsManager=fixture.calls.length;assert.equal((await qr(disabled.order.id)).status,403);assert.equal((await sync(disabled.order.id)).status,403);assert.equal(fixture.calls.length,callsManager);jar=ownerJar;
  assert.deepEqual(snapshot(principal),mainBefore);assert.deepEqual(snapshot(other),otherBefore);
  assert.equal(fixture.modelCalls,0);
  console.log('PASS: API Sandbox simulada, cobrança 50%, CONFIRMED não libera, RECEIVED libera uma vez, timeout sem duplicar, confirmação teste, divergências, permissões e isolamento.');
  process.exit(0);
} catch(error){console.error(error);process.exit(1);}

