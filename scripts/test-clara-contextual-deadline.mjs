import assert from 'node:assert/strict';
assert.equal(process.env.NODE_ENV,'test');
assert.equal(process.env.ZAPFLOW_TEST_MEMORY,'1');
const {knownDeliveryDeadlineReply,processIncomingMessage}=await import('../server/ai.mjs');
const {db,setSetting,uid}=await import('../server/db.mjs');
const {createCatalogProduct}=await import('../server/catalog-v3.mjs');
const {ligarIaSimulada}=await import('./lib/ia-simulada.mjs');
const products=[{name:'Caneca personalizada',price:28,unit:'un'},{name:'Camiseta personalizada',price:45,unit:'un'}];
const companyProfile={serviceRules:'CANECAS: prazo MINIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h.'};
const query='Qual o prazo para ficarem prontas?';
const cases=[
  ['numeric context', 'Quanto fica 2 canecas?', companyProfile, false],
  ['spelled context', 'Quanto fica duas canecas?', companyProfile, false],
  ['missing rule', 'Quanto fica 2 canecas?', {}, true],
  ['product switch', 'Quanto fica 2 camisetas?', companyProfile, true],
  ['out of range', 'Quanto fica 101 canecas?', companyProfile, true],
  ['ambiguous deadline', '', companyProfile, true],
  ['singular wording', 'Quanto fica uma caneca?', companyProfile, false, 'Qual prazo para ficar pronta?'],
  ['explicit large numeric quantity', 'Quanto fica 2 canecas?', companyProfile, true, 'Qual o prazo para 1000 canecas?'],
  ['explicit out-of-range spelled quantity', 'Quanto fica 2 canecas?', companyProfile, true, 'Qual o prazo para cento e uma canecas?'],
  ['unsupported written quantity', 'Quanto fica 2 canecas?', companyProfile, true, 'Qual o prazo para mil canecas?'],
  ['ambiguous written quantity', 'Quanto fica 2 canecas?', companyProfile, true, 'Qual o prazo para duas e tres canecas?']
];
setSetting('agent_routing',{mode:'single',primaryAgentId:'ag_sdr'});
for(const p of products) createCatalogProduct({...p,item_type:'service',track_stock:false,category:'Personalizados'});
let passed=0;
for(const [idx,[name,prior,profile,pause,question=query]] of cases.entries()) {
  setSetting('company_profile',profile);
  const history=['Voces fazem canecas personalizadas?',prior].filter(Boolean).map(body=>({sender:'client',body}));
  if(!prior) history.length=0;
  const contact=uid('cnt'),now=new Date().toISOString();
  db.prepare("INSERT INTO contacts (id,name,phone,stage,niche,deal_value,dossier_json,last_message_at,created_at) VALUES (?,?,?,'novo','geral',0,'{}',?,?)").run(contact,'Fixture '+name,'55660000010'+idx,now,now);
  for(const msg of history) db.prepare("INSERT INTO messages (id,contact_id,sender,body,meta_json,created_at) VALUES (?,?,'client',?,'{}',?)").run(uid('msg'),contact,msg.body,now);
  const simulated=ligarIaSimulada({resposta:'nao utilizar resposta de modelo neste teste'});
  try {
    const result=await processIncomingMessage(contact,question,{live:true});
    const deterministic=knownDeliveryDeadlineReply(question,history,profile,products);
    if(pause){assert.equal(deterministic,null);assert.equal(result.replyText,null);assert.equal(result.paused,true);assert.equal(db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND sender='ai'").get(contact).n,0);assert.equal(db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.internal')=1").get(contact).n,1);}
    else {assert.match(deterministic,/24h.*sinal/);assert.match(result.replyText,/24h.*sinal/);assert.notEqual(result.paused,true);}
    assert.equal(simulated.chamadas.length,0);
    console.log('PASS '+name);passed++;
  }catch(e){console.error('FAIL '+name+' '+e.message);}
  finally{simulated.desligar();}
}
console.log(`${passed}/${cases.length}`);
process.exitCode=passed===cases.length?0:1;
