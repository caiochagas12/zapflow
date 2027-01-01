import assert from 'node:assert/strict';
assert.equal(process.env.NODE_ENV,'test');
assert.equal(process.env.ZAPFLOW_TEST_MEMORY,'1');
const {db,setSetting,uid}=await import('../server/db.mjs');
const {createCatalogProduct}=await import('../server/catalog-v3.mjs');
const {handleInboundMessage}=await import('../server/inbound.mjs');
const {ligarIaSimulada}=await import('./lib/ia-simulada.mjs');

const profile={companyName:'Gráfica Horizonte',businessHours:'Atendemos das 8h às 18h, de segunda a sábado.',serviceRules:'Atendemos empresas e pessoas físicas. Aceitamos Pix e cartões de crédito e débito. CANECAS: prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'};
setSetting('company_profile',profile);
setSetting('agent_routing',{mode:'single',primaryAgentId:'ag_sdr'});
setSetting('auto_reply_rules',{enabled:false,aiFallback:true,aiDebounceSec:0,welcome:{enabled:false},away:{enabled:false},keywords:[]});
setSetting('clara_autonomous_order_enabled',false);
for(const [name,price,unit] of [['Caneca personalizada',28,'un'],['Adesivo 4x4 A4',8,'folha'],['Camiseta personalizada',45,'un']]) createCatalogProduct({name,price,unit,item_type:'service',track_stock:false,category:'Personalizados'});
createCatalogProduct({name:'Chaveiro personalizado',price:12,unit:'un',item_type:'physical',track_stock:true,stock:0,category:'Personalizados'});
let sequence=0;
const snapshot=()=>Object.fromEntries(['orders','order_lines','fin_entries','fin_entry_payments','stock_movements','clara_pix_intents'].map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]));
const initial=snapshot();
async function turn(text,reply,history=[]) {
  const id=uid('cnt'),phone='556600010'+String(++sequence).padStart(3,'0'),now=new Date().toISOString();
  db.prepare("INSERT INTO contacts (id,name,phone,stage,niche,deal_value,dossier_json,last_message_at,created_at) VALUES (?,? ,?,'novo','geral',0,'{}',?,?)").run(id,'Marina Lopes',phone,now,now);
  for(const body of history) db.prepare("INSERT INTO messages (id,contact_id,sender,body,meta_json,created_at) VALUES (?,?,'client',?,'{}',?)").run(uid('msg'),id,body,now);
  const sim=ligarIaSimulada({resposta:reply});
  const sent=[];
  try {
    const r=await handleInboundMessage({phone,name:'Marina Lopes',text,waId:'fact-fixture-'+sequence,send:async message=>{sent.push(message);return {sent:true};}});
    assert.deepEqual(snapshot(),initial,'recepção não modifica pedido, pagamento ou estoque');
    return {r,sent,calls:sim.chamadas.length,notes:db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.internal')=1").get(id).n,ai:db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND sender='ai' AND json_extract(meta_json,'$.sent')=1").get(id).n};
  }finally{sim.desligar();}
}
function review(o){
  assert.deepEqual(o.sent,[],'resposta sem respaldo não chega ao transporte');
  assert.equal(o.r.paused,true,'revisão pausa atendimento');
  assert.equal(o.notes,1,'uma nota interna');
  assert.equal(o.ai,0,'nenhuma confirmação enviada ao cliente');
}
const cases=[
 ['RED_FACT_PRICE',async()=>review(await turn('Quanto custa um topo de bolo?','Fica R$ 99,00.'))],
 ['RED_FACT_PRICE_WORDS',async()=>review(await turn('Qual o valor do topo de bolo?','O valor é de noventa reais.'))],
 ['RED_FACT_DEADLINE',async()=>review(await turn('Qual o prazo para topo de bolo?','Fica pronto em 48 horas.'))],
 ['RED_FACT_PAYMENT',async()=>review(await turn('Podemos continuar?','Recebemos o pagamento do sinal. Pode iniciar a produção.'))],
 ['RED_FACT_AVAILABILITY',async()=>review(await turn('Quero um topo de bolo.','Sim, fazemos topo de bolo.'))],
 ['RED_FACT_CONTEXT',async()=>review(await turn('Quanto fica?','Ficam R$ 280,00 no total.',['Quero 10 canecas.','Quero um topo de bolo.']))],
 ['RED_FACT_CONTEXT_DEADLINE',async()=>review(await turn('Qual o prazo?','São 24h.',['Quero 10 canecas.','Quero um topo de bolo.']))],
 ['RED_FACT_CONTRACT',async()=>review(await turn('Tudo certo para continuar?',JSON.stringify({kind:'reply',text:'Pagamento confirmado. Recebemos o sinal.',approvalState:'unchanged',commercialCommitment:false})))],
 ['RED_FACT_STOCK',async()=>{const o=await turn('Vocês fazem chaveiro personalizado?','Sim, temos pronta entrega.');assert.deepEqual(o.sent,['Não temos esse produto disponível no momento.']);assert.equal(o.calls,0);}],
 ['RED_FACT_AVAILABLE',async()=>{const o=await turn('Vocês fazem canecas?','Sim, fazemos por R$ 99,00.');assert.deepEqual(o.sent,['Sim, fazemos caneca personalizada.']);assert.equal(o.calls,0);}],
 ['RED_FACT_PAYMENT_ALT',async()=>review(await turn('Tudo certo por aí?','O Pix caiu na conta.'))],
 ['RED_FACT_BARE_PRICE',async()=>review(await turn('Quanto custa um topo de bolo?','Noventa.'))],
 ['RED_FACT_UNAVAILABLE_SIZE',async()=>review(await turn('Vocês fazem adesivo 4x4 A3?','Sim, fazemos adesivo 4x4 A3.'))],
 ['PRESERVE_PRICE',async()=>{const o=await turn('Quanto ficam 10 canecas?','Ficam R$ 999,00.');assert.deepEqual(o.sent,['Ficam R$ 280,00 no total.']);assert.equal(o.calls,0);}],
 ['COMPOSE_PRICE_DEADLINE',async()=>{const o=await turn('Quanto ficam duas canecas e qual prazo pra ficar pronto?','Resposta indevida.');assert.equal(o.sent.length,1);assert.match(o.sent[0],/R\$ 56,00 no total/);assert.match(o.sent[0],/24h.*50%/);assert.equal(o.calls,0);}],
 ['COMPOSE_REVERSE_PRICE_DEADLINE',async()=>{const o=await turn('Qual o prazo e quanto custam 16 canecas?','Resposta indevida.');assert.equal(o.sent.length,1);assert.match(o.sent[0],/R\$ 448,00 no total/);assert.match(o.sent[0],/48h.*50%/);assert.equal(o.calls,0);}],
 ['COMPOSE_PRICE_DEADLINE_PIX',async()=>{const o=await turn('Quanto ficam 3 canecas no Pix e qual o prazo?','Resposta indevida.');assert.equal(o.sent.length,1);assert.match(o.sent[0],/R\$ 79,00 no total/);assert.match(o.sent[0],/24h.*50%/);assert.equal(o.calls,0);}],
 ['COMPOSE_ART_READY_PRICE_DEADLINE',async()=>{const o=await turn('Tenho a arte pronta. Quanto ficam 2 canecas e qual o prazo?','Resposta indevida.');assert.equal(o.sent.length,1);assert.match(o.sent[0],/R\$ 56,00 no total/);assert.match(o.sent[0],/24h.*50%/);assert.equal(o.calls,0);}],
 ['COMPOSE_UNIT_PRICE_AND_QUANTITY',async()=>{const o=await turn('Quanto custa caneca e qual o prazo?','Resposta indevida.');assert.equal(o.sent.length,1);assert.match(o.sent[0],/R\$ 28,00/);assert.match(o.sent[0],/quantidade/i);assert.equal(o.calls,0);}],
 ['COMPOSE_OUT_OF_RANGE_REVIEW',async()=>review(await turn('Quanto ficam 101 canecas e qual o prazo?','Resposta indevida.'))],
 ['PRESERVE_DEADLINE',async()=>{const o=await turn('Qual o prazo para 10 canecas?','Fica pronto em 1 hora.');assert.deepEqual(o.sent,['São 24h após o pagamento do sinal, que é 50% do valor.']);assert.equal(o.calls,0);}],
 ['PRESERVE_GENERAL_CONVERSATION',async()=>{const o=await turn('Vocês atendem empresas?','Sim, atendemos empresas.');assert.deepEqual(o.sent,['Sim, atendemos empresas.']);assert.equal(o.calls,1);}],
 ['PRESERVE_GREETING',async()=>{const o=await turn('Boa noite','Fazemos qualquer coisa.');assert.deepEqual(o.sent,['Olá, como podemos ajudar?']);assert.equal(o.calls,0);}],
 ['PRESERVE_QUESTION',async()=>{const o=await turn('Quero personalizar um presente.','Qual produto você precisa?');assert.deepEqual(o.sent,['Qual produto você precisa?']);}]
];
let passed=0;
for(const [name,fn] of cases){try{await fn();passed++;console.log('PASS '+name);}catch(e){console.error(name+': '+e.message);}}
if(passed===cases.length)console.log('PASS_COMMERCIAL_FACT_BOUNDARY 24/24');
else process.exitCode=1;
