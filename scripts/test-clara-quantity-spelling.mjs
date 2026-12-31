import assert from 'node:assert/strict';
assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.ZAPFLOW_TEST_MEMORY, '1');
const {catalogPriceReply} = await import('../server/ai-order-checklist.mjs');
const products = [
  {name:'Caneca personalizada', price:28, unit:'un'},
  {name:'Camiseta personalizada', price:45, unit:'un'},
];
const companyProfile = {serviceRules:'Desconto via PIX: R$ 5,00 por pedido.'};
const customerHistory = ['Oi, quais produtos voc\u00eas fazem?', 'Voc\u00eas fazem canecas personalizadas?'];
const quote = (currentText, contextTexts=customerHistory) => catalogPriceReply({currentText,contextTexts,products,companyProfile});
const cases = [
  ['RED_DUAS_REAL_PILOT','Quanto fica duas canecas?','Ficam R$ 56,00 no total.'],
  ['PRESERVE_NUMERIC','Quanto fica 2 canecas?','Ficam R$ 56,00 no total.'],
  ['PRESERVE_UNIT','Quanto custa uma caneca?','A unidade custa R$ 28,00.'],
  ['PRESERVE_UNIT_NOT_STALE','Quanto custa uma caneca?','A unidade custa R$ 28,00.',['Quero 10 canecas.']],
  ['COMPOUND_NO_PARTIAL','Quanto fica vinte e duas canecas?','Ficam R$ 616,00 no total.'],
  ['PARITY_NUMERIC_VOLUME','Quanto fica 102 canecas?','Ficam R$ 2.856,00 no total.'],
  ['HUNDRED_NO_PARTIAL','Quanto fica cento e duas canecas?','Ficam R$ 2.856,00 no total.'],
  ['HUNDRED_ROUND','Quanto fica duzentas canecas?','Ficam R$ 5.600,00 no total.'],
  ['UNSUPPORTED_NO_PARTIAL','Quanto fica mil e duas canecas?',''],
  ['MIXED_PRODUCTS','Quanto ficam duas canecas e 3 camisetas?','Ficam R$ 191,00 no total.'],
  ['PIX_DISCOUNT_EXPLICIT','Quanto ficam duas canecas no Pix?','No PIX, ficam R$ 51,00 no total.'],
  ['OTHER_PRODUCT_NOT_STALE','Quanto ficam duas camisetas?','Ficam R$ 90,00 no total.',['Quanto ficam 10 canecas?']],
];
let failures = 0;
for (const [label,text,expected,history] of cases) {
  try {assert.equal(quote(text,history),expected); console.log('PASS '+label);}
  catch(error){failures++; console.error('FAIL '+label+': '+error.message);}
}
if (failures) process.exitCode=1; else console.log('PASS_CLARA_QUANTITY_SPELLING '+cases.length+'/'+cases.length);
const {db,setSetting,uid}=await import('../server/db.mjs');
const {createCatalogProduct}=await import('../server/catalog-v3.mjs');
const {processIncomingMessage}=await import('../server/ai.mjs');
const {ligarIaSimulada}=await import('./lib/ia-simulada.mjs');
setSetting('company_profile',companyProfile);
setSetting('agent_routing',{mode:'single',primaryAgentId:'ag_sdr'});
for (const p of products) createCatalogProduct({...p,item_type:'service',track_stock:false,category:'Personalizados'});
const contact=uid('cnt'), now=new Date().toISOString();
db.prepare("INSERT INTO contacts (id,name,phone,stage,niche,deal_value,dossier_json,last_message_at,created_at) VALUES (?,?,'556600000093','novo','geral',0,'{}',?,?)").run(contact,'Cliente sintetico',now,now);
for (const [i,body] of customerHistory.entries()) db.prepare("INSERT INTO messages (id,contact_id,sender,body,meta_json,created_at) VALUES (?,?,'client',?,'{}',?)").run(uid('msg'),contact,body,new Date(Date.now()+i).toISOString());
const simulated=ligarIaSimulada({resposta:'Resposta inesperada do modelo.'});
try {
  const result=await processIncomingMessage(contact,'Quanto fica duas canecas?',{live:true});
  assert.equal(result.replyText,'Ficam R$ 56,00 no total.');
  assert.equal(simulated.chamadas.length,0);
  console.log('PASS NORMAL_INBOUND_QUOTE');
} finally { simulated.desligar(); }
