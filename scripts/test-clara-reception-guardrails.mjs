import assert from 'node:assert/strict';
assert.equal(process.env.NODE_ENV,'test');
assert.equal(process.env.ZAPFLOW_TEST_MEMORY,'1');
const { db, setSetting, uid } = await import('../server/db.mjs');
const { createCatalogProduct, listCatalogProducts } = await import('../server/catalog-v3.mjs');
const { catalogAvailabilityReply, catalogPriceReply } = await import('../server/ai-order-checklist.mjs');
const { processIncomingMessage } = await import('../server/ai.mjs');
const { ligarIaSimulada } = await import('./lib/ia-simulada.mjs');

const profile={companyName:'Gráfica Horizonte',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h.'};
setSetting('company_profile',profile);
setSetting('agent_routing',{mode:'single',primaryAgentId:'ag_sdr'});
for(const [name,price,unit] of [['Caneca personalizada',28,'un'],['Adesivo 4x4 A4',8,'folha'],['Camiseta personalizada',45,'un']]) {
  createCatalogProduct({name,price,unit,item_type:'service',track_stock:false,category:'Personalizados'});
}
const products=listCatalogProducts();
const result=[];
async function check(marker,fn) {
  try { await fn(); result.push(true);console.log('PASS '+marker); }
  catch(e) { result.push(false);console.error(marker+': '+e.message); }
}
await check('RED_RECEPTION_CATALOG',()=>{
  const text=catalogAvailabilityReply({currentText:'Quais produtos vocês fazem? Pode me mostrar o catálogo?',products});
  assert.match(text,/caneca/i);
  assert.match(text,/adesivo/i);
  assert.match(text,/camiseta/i);
  assert.equal(catalogAvailabilityReply({currentText:'Vocês fazem topo de bolo?',products}),'Não fazemos.');
});
await check('RED_RECEPTION_PRICE',()=>{
  assert.equal(catalogPriceReply({currentText:'Quanto ficam 3 folhas de adesivo 4x4 A4?',products}),'Ficam R$ 24,00 no total.');
  assert.equal(catalogPriceReply({currentText:'Quanto custa 1000 camisetas?',products}),'');
  assert.equal(catalogPriceReply({currentText:'Quanto ficam 10 canecas?',products}),'Ficam R$ 280,00 no total.');
});
await check('RED_RECEPTION_DEADLINE',async()=>{
  const contact=uid('cnt'), now=new Date().toISOString();
  db.prepare("INSERT INTO contacts (id,name,phone,stage,niche,deal_value,dossier_json,last_message_at,created_at) VALUES (?,?,'556600000091','novo','geral',0,'{}',?,?)").run(contact,'Marina Lopes',now,now);
  const simulation=ligarIaSimulada({resposta:'Para 101 canecas, o prazo mínimo é de 72 horas após o sinal de 50%.'});
  try {
    const r=await processIncomingMessage(contact,'Qual o prazo para 101 canecas?',{live:true});
    assert.equal(r.replyText,null,'prazo não cadastrado exige revisão silenciosa');
    assert.equal(r.paused,true);
    assert.equal(simulation.chamadas.length,0,'a regra não pode depender do modelo');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.internal')=1").get(contact).n,1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND sender='ai'").get(contact).n,0);
  } finally {simulation.desligar();}
});
await check('RED_RECEPTION_CONTEXT_PIX',()=>{
  const p={...profile,serviceRules:profile.serviceRules+' Desconto via PIX: R$ 5,00 por pedido.'};
  assert.match(catalogPriceReply({currentText:'E no Pix?',contextTexts:['Quanto ficam 10 canecas?'],products,companyProfile:p}),/275,00/);
  assert.equal(catalogPriceReply({currentText:'E no Pix?',contextTexts:[],products,companyProfile:p}),'');
});
if(result.every(Boolean)) console.log('PASS_RECEPTION_GUARDRAILS 4/4');
else process.exitCode=1;
