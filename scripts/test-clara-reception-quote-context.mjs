import assert from 'node:assert/strict';
assert.equal(process.env.NODE_ENV,'test');
assert.equal(process.env.ZAPFLOW_TEST_MEMORY,'1');
const {catalogPriceReply}=await import('../server/ai-order-checklist.mjs');
const {knownDeliveryDeadlineReply}=await import('../server/ai.mjs');

const products=[{name:'Caneca personalizada',price:28,unit:'un'},{name:'Camiseta personalizada',price:45,unit:'un'}];
const companyProfile={serviceRules:'CANECAS: prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'};
const price=(currentText,contextTexts=[])=>catalogPriceReply({currentText,contextTexts,products,companyProfile});
const deadline=(text,history=[])=>knownDeliveryDeadlineReply(text,history.map(body=>({sender:'client',body})),companyProfile,products);
const cases=[
  ['RED_QUOTE_SWITCH',()=>assert.equal(price('Quanto ficam 10 canecas?',['Quanto ficam 2 camisetas?']),'Ficam R$ 280,00 no total.')],
  ['RED_QUOTE_PIX_SWITCH',()=>assert.equal(price('E no Pix?',['Quanto ficam 2 camisetas?','Quanto ficam 10 canecas?']),'No PIX, ficam R$ 275,00 no total.')],
  ['RED_UNKNOWN_PRODUCT_STALE_PRICE',()=>assert.equal(price('Quanto custa um topo de bolo?',['Quanto ficam 10 canecas?']),'')],
  ['RED_UNIT_PRICE_STALE_QUANTITY',()=>assert.equal(price('Quanto custa uma caneca?',['Quanto ficam 10 canecas?']),'A unidade custa R$ 28,00.')],
  ['RED_UNKNOWN_PIX_STALE_PRICE',()=>assert.equal(price('E no Pix?',['Quanto ficam 10 canecas?','Quanto custa um topo de bolo?']),'')],
  ['RED_DEADLINE_PRODUCT_SWITCH',()=>assert.equal(deadline('Qual o prazo para camisetas?',['Quero 10 canecas.']),null)],
  ['RED_DEADLINE_CONTEXT_SWITCH',()=>assert.equal(deadline('Qual o prazo?',['Quero 10 canecas.','Quero 2 camisetas.']),null)],
  ['RED_UNKNOWN_OTHER_DEADLINE',async()=>{
    const {db,setSetting,uid}=await import('../server/db.mjs');
    const {createCatalogProduct}=await import('../server/catalog-v3.mjs');
    const {processIncomingMessage}=await import('../server/ai.mjs');
    const {ligarIaSimulada}=await import('./lib/ia-simulada.mjs');
    setSetting('company_profile',companyProfile);
    setSetting('agent_routing',{mode:'single',primaryAgentId:'ag_sdr'});
    for(const p of products) createCatalogProduct({...p,item_type:'service',track_stock:false,category:'Personalizados'});
    const contact=uid('cnt'), now=new Date().toISOString();
    db.prepare("INSERT INTO contacts (id,name,phone,stage,niche,deal_value,dossier_json,last_message_at,created_at) VALUES (?,?,'556600000092','novo','geral',0,'{}',?,?)").run(contact,'Marcos Reis',now,now);
    db.prepare("INSERT INTO messages (id,contact_id,sender,body,meta_json,created_at) VALUES (?,?,'client','Quanto ficam 10 canecas?','{}',?)").run(uid('msg'),contact,now);
    const simulated=ligarIaSimulada({resposta:'O prazo mínimo é de 24 horas.'});
    try{
      const r=await processIncomingMessage(contact,'Qual o prazo para camisetas?',{live:true});
      assert.equal(r.replyText,null);
      assert.equal(r.paused,true);
      assert.equal(simulated.chamadas.length,0);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.internal')=1").get(contact).n,1);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND sender='ai'").get(contact).n,0);
    }finally{simulated.desligar();}
  }],
  ['PRESERVE_EXPLICIT_MULTI_QUOTE',()=>assert.equal(price('Quanto ficam 2 camisetas e 10 canecas?'),'Ficam R$ 370,00 no total.')],
  ['PRESERVE_CONTEXTUAL_QUOTE',()=>assert.equal(price('Quanto ficam as 15?',['Quero 15 canecas personalizadas.']),'Ficam R$ 420,00 no total.')],
  ['PRESERVE_DEADLINE_MUG',()=>assert.match(deadline('Qual o prazo?',['Quero 15 canecas.']),/24h.*sinal/)],
  ['PRESERVE_UNCONFIRMED_MUG_REVIEW',()=>assert.equal(deadline('Qual o prazo para 101 canecas?'),null)]
];
let passed=0;
for(const [name,test] of cases) {
  try {await test();passed++;console.log('PASS '+name);}
  catch(e){console.error(name+': '+e.message);}
}
if(passed===cases.length) console.log('PASS_RECEPTION_QUOTE_CONTEXT 12/12');
else process.exitCode=1;
