import assert from 'node:assert/strict';
assert.equal(process.env.NODE_ENV,'test');
assert.equal(process.env.ZAPFLOW_TEST_MEMORY,'1');
const {db,setSetting}=await import('../server/db.mjs');
const {createCatalogProduct}=await import('../server/catalog-v3.mjs');
const {handleInboundMessage}=await import('../server/inbound.mjs');
const {knownDeliveryDeadlineReply}=await import('../server/ai.mjs');
const {ligarIaSimulada}=await import('./lib/ia-simulada.mjs');
await import('../server/avisos.mjs');
await import('../server/finance-v3.mjs');
await import('../server/clara-pix-homologation.mjs');
const products=[{name:'Caneca personalizada',price:28,unit:'un'},{name:'Camiseta personalizada',price:45,unit:'un'}];
const profile={serviceRules:'CANECAS: prazo MINIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h.'};
const question='Qual o prazo para ficarem prontas?';
setSetting('agent_routing',{mode:'single',primaryAgentId:'ag_sdr'});
setSetting('auto_reply_rules',{enabled:false,aiFallback:true,aiDebounceSec:0,welcome:{enabled:false},away:{enabled:false},keywords:[]});
setSetting('clara_autonomous_order_enabled',false);
for(const p of products) createCatalogProduct({...p,item_type:'service',track_stock:false,category:'Personalizados'});
const tables=['orders','order_lines','fin_entries','fin_entry_payments','fin_pix_charges','clara_pix_intents','stock_movements','avisos'];
const snapshot=()=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]));
const initial=snapshot();
const cases=[
 ['negative explicit price',[],'Quanto ficam -2 canecas?'],
 ['fractional comma price',[],'Quanto ficam 1,5 canecas?'],
 ['fractional dot price',[],'Quanto ficam 1.5 canecas?'],
 ['zero price',[],'Quanto ficam 0 canecas?'],
 ['negative contextual price',['Vocês fazem canecas?'],'Quanto ficam -2?'],
 ['fractional contextual price',['Vocês fazem canecas?'],'Quanto ficam 1,5?'],
 ['negative deadline',[],'Qual o prazo para -2 canecas?'],
 ['fractional comma deadline',[],'Qual o prazo para 1,5 canecas?'],
 ['fractional dot deadline',[],'Qual o prazo para 1.5 canecas?'],
];
let pass=0,seq=0;
for(const [label,prior,question] of cases){
 const phone='556600020'+String(++seq).padStart(3,'0');
 setSetting('company_profile',profile);
 const sim=ligarIaSimulada({resposta:'Resposta inesperada.'});
 const sent=[];let turn=0;
 const inbound=body=>handleInboundMessage({phone,name:'Pessoa '+seq,text:body,waId:'qty-invalid-'+seq+'-'+(++turn),send:async text=>{sent.push(text);return {sent:true};}});
 try{
  for(const body of prior)await inbound(body);
  const before=sent.length,calls=sim.chamadas.length;
  const result=await inbound(question);
  assert.deepEqual(sent.slice(before),[],'não enviar confirmação ou orçamento de quantidade inválida');
  assert.equal(result.paused,true,'revisão humana silenciosa');
  assert.equal(sim.chamadas.length,calls,'nenhuma consulta ao modelo para quantidade inválida reconhecida');
  assert.deepEqual(snapshot(),initial,'sem efeitos comerciais');
  pass++;console.log('PASS '+label);
 }catch(e){console.log('FAIL '+label+': '+e.message)}
 finally{sim.desligar();}
}
console.log('INVALID_QUANTITY '+pass+'/'+cases.length);process.exitCode=pass===cases.length?0:1;
