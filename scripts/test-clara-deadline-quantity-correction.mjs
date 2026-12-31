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
 ['up 15 to 16',['Quanto fica quinze canecas?','Na verdade, são 16.'],48],
 ['down 16 to 15',['Quanto fica 16 canecas?','Na verdade, são 15.'],24],
 ['up 30 to 31',['Quanto fica 30 canecas?','Na verdade, são 31.'],72],
 ['latest product quantity',['Quanto fica 15 canecas?','Na verdade, são 16.','Quanto fica 30 canecas?'],48],
 ['current explicit wins',['Quanto fica 16 canecas?','Na verdade, são 15.'],48,'Qual o prazo para 16 canecas?'],
 ['ambiguous bare number',['Quanto fica 15 canecas?','16'],null],
 ['address number',['Quanto fica 15 canecas?','Rua das Flores, 16.'],24],
 ['date number',['Quanto fica 15 canecas?','Dia 16.'],24],
 ['price number',['Quanto fica 15 canecas?','R$ 16.'],24],
 ['payment number',['Quanto fica 15 canecas?','Pago R$ 16 no Pix.'],24],
 ['changed product',['Quanto fica 15 canecas?','Quero 2 camisetas.','Na verdade, são 16.'],null],
 ['zero correction',['Quanto fica 15 canecas?','Na verdade, são 0.'],null],
 ['negative correction',['Quanto fica 15 canecas?','Na verdade, são -16.'],null],
 ['decimal correction',['Quanto fica 15 canecas?','Na verdade, são 1,6.'],null],
 ['out of range correction',['Quanto fica 15 canecas?','Na verdade, são 101.'],null],
 ['ambiguous correction',['Quanto fica 15 canecas?','Na verdade, são 16 ou 15.'],null],
 ['unsupported written correction',['Quanto fica 15 canecas?','Na verdade, são mil.'],null],
 ['missing rules',['Quanto fica 15 canecas?','Na verdade, são 16.'],null,question,{}],
 ['mude para 16',['Quanto fica 15 canecas?','Mude para 16.'],48],
 ['troque para 31',['Quanto fica 30 canecas?','Troque para 31.'],72],
 ['mude invalido',['Quanto fica 15 canecas?','Mude para 0.'],null],
 ['troque ambiguo',['Quanto fica 15 canecas?','Troque para 16 ou 15.'],null],
 ['mude apos pergunta neutra',['Quanto fica 15 canecas?','Aceita cartao?','Mude para 16.'],null],
 ['troque apos intervencao neutra',['Quanto fica 15 canecas?','Obrigado.','Troque para 16.'],null],
 ['ordinary quote preserved',['Quanto fica quinze canecas?'],24],
];
let passed=0, seq=0;
for(const [name,prior,hours,text=question,companyProfile=profile] of cases){
 const phone='556600010'+String(++seq).padStart(3,'0');
 setSetting('company_profile',companyProfile);
 const sim=ligarIaSimulada({resposta:'Entendido.'});
 const sent=[];
 let turn=0;
 const inbound=body=>handleInboundMessage({phone,name:'Fixture '+seq,text:body,waId:'deadline-'+seq+'-'+(++turn),send:async message=>{sent.push(message);return {sent:true};}});
 try{
  for(const body of prior) await inbound(body);
  if(name==='ordinary quote preserved') assert.equal(sent[0],'Ficam R$ 420,00 no total.');
  const n=sent.length,m=sim.chamadas.length;
  const r=await inbound(text);
  const final=sent.slice(n);
  assert.equal(sim.chamadas.length,m,'deadline requires no model');
  assert.deepEqual(snapshot(),initial,'no changes to commercial or notification data');
  if(hours===null){
    assert.deepEqual(final,[],'no customer reply');
    assert.equal(r.paused,true,'silent review');
  }else{
    assert.equal(final.length,1);
    assert.match(final[0],new RegExp(hours+'h.*sinal'));
  }
  const deterministic=knownDeliveryDeadlineReply(text,prior.map(body=>({sender:'client',body})),companyProfile,products);
  if(hours===null)assert.equal(deterministic,null);
  else assert.match(deterministic,new RegExp(hours+'h.*sinal'));
  console.log('PASS '+name);passed++;
 }catch(e){console.error('FAIL '+name+': '+e.message);}
 finally{sim.desligar();}
}
console.log(passed+'/'+cases.length);
process.exitCode=passed===cases.length?0:1;
