import assert from 'node:assert/strict';
assert.equal(process.env.NODE_ENV,'test');
assert.equal(process.env.ZAPFLOW_TEST_MEMORY,'1');
process.env.ZAPFLOW_SEED_EXAMPLES='0';
const {db,setSetting}=await import('../server/db.mjs');
const {createCatalogProduct}=await import('../server/catalog-v3.mjs');
const {handleInboundMessage}=await import('../server/inbound.mjs');
const {ligarIaSimulada}=await import('./lib/ia-simulada.mjs');
await import('../server/avisos.mjs');
await import('../server/finance-v3.mjs');
await import('../server/clara-pix-homologation.mjs');
await import('../server/clara-operational-order.mjs');
setSetting('company_profile',{serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: prazo MINIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'});
setSetting('agent_routing',{mode:'single',primaryAgentId:'ag_sdr'});
setSetting('auto_reply_rules',{enabled:false,aiFallback:true,aiDebounceSec:0,welcome:{enabled:false},away:{enabled:false},keywords:[]});
setSetting('clara_autonomous_order_enabled',false);
for(const item of [{name:'Caneca personalizada',price:28,unit:'un'},{name:'Camiseta personalizada',price:45,unit:'un'}])createCatalogProduct({...item,item_type:'service',track_stock:false,category:'Personalizados'});
const tables=['orders','order_lines','fin_entries','fin_entry_payments','fin_pix_charges','clara_pix_intents','stock_movements','avisos'];
const snapshot=()=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]));
const initial=snapshot();
const cases=[
 ['full contextual quote',[
 ['Olá, boa tarde!',/olá|como podemos ajudar/i],
 ['Quanto fica duas canecas personalizadas?',/Ficam R\$ 56,00 no total\./],
 ['Na verdade, quero três. Quanto fica?',/Ficam R\$ 84,00 no total\./],
 ['Qual o prazo para ficarem prontas?',/24h.*sinal/],
 ['Já tenho a arte pronta.',/enviar.*arte|arte.*enviar/i],
 ['Segue a arte.',/R\$ 84,00.*R\$ 79,00.*50% de sinal/],
 ['Quanto fica no Pix?',/R\$ 79,00 no total/],
 ['Vocês aceitam cartão?',/aceitamos.*cart/],
 ['No Pix mesmo.',/retir|entrega|confirmando/i],
 ['Vou retirar na loja.',/3 unidades.*R\$ 79,00.*R\$ 39,50/is],
 ]],
 ['separate correction and price',[
 ['Olá, boa tarde!',/olá|como podemos ajudar/i],
 ['Quanto fica duas canecas personalizadas?',/Ficam R\$ 56,00 no total\./],
 ['Na verdade, quero três.',/arte|entendido|certo|perfeito/i],
 ['Quanto fica?',/Ficam R\$ 84,00 no total\./],
 ['Qual o prazo para ficarem prontas?',/24h.*sinal/],
 ['Já tenho a arte pronta.',/enviar.*arte|arte.*enviar/i],
 ['Segue a arte.',/R\$ 84,00.*R\$ 79,00.*50% de sinal/],
 ['Quanto fica no Pix?',/R\$ 79,00 no total/],
 ['Vocês aceitam cartão?',/aceitamos.*cart/],
 ['No Pix mesmo.',/retir|entrega|confirmando/i],
 ['Vou retirar na loja.',/3 unidades.*R\$ 79,00.*R\$ 39,50/is],
 ]],
 ['legacy null quantity',[
 ['Olá, boa tarde!',/olá|como podemos ajudar/i],
 ['Quanto fica duas canecas personalizadas?',/Ficam R\$ 56,00 no total\./],
 ['Na verdade, quero três. Quanto fica?',/Ficam R\$ 84,00 no total\./],
 ['Qual o prazo para ficarem prontas?',/24h.*sinal/],
 ['Já tenho a arte pronta.',/enviar.*arte|arte.*enviar/i],
 ['Segue a arte.',/R\$ 84,00.*R\$ 79,00.*50% de sinal/],
 ['Quanto fica no Pix?',/R\$ 79,00 no total/],
 ['Vocês aceitam cartão?',/aceitamos.*cart/],
 ['No Pix mesmo.',/retir|entrega|confirmando/i],
 ['Vou retirar na loja.',/3 unidades.*R\$ 79,00.*R\$ 39,50/is],
 ]],
 ['different boundary',[
 ['Quanto ficam 15 canecas?',/Ficam R\$ 420,00 no total\./],
 ['Na verdade, quero dezesseis. Quanto fica?',/Ficam R\$ 448,00 no total\./],
 ['Qual o prazo?',/48h.*sinal/],
 ]],
 ['ambiguous correction',[
 ['Quanto ficam 2 canecas?',/Ficam R\$ 56,00 no total\./],
 ['Na verdade, quero três ou quatro. Quanto fica?',null],
 ]],
 ['invalid signed number',[
 ['Quanto ficam 2 canecas?',/Ficam R\$ 56,00 no total\./],
 ['Na verdade, quero -3. Quanto fica?',null],
 ]],
];
let pass=0,seq=0;for(const [label,turns] of cases){
 const phone='556600070'+String(++seq).padStart(3,'0');const sim=ligarIaSimulada({resposta:'Olá, como podemos ajudar?'});const sent=[];let turn=0;
 try{for(const [body,expected] of turns){if(label==='legacy null quantity'&&turn===2){const contact=db.prepare('SELECT id FROM contacts WHERE phone=?').get(phone);const old=db.prepare('SELECT state_json FROM clara_order_runtime WHERE contact_id=?').get(contact.id);const state=JSON.parse(old.state_json);state.quantity=null;db.prepare('UPDATE clara_order_runtime SET state_json=? WHERE contact_id=?').run(JSON.stringify(state),contact.id);}const n=sent.length;const m=sim.chamadas.length;const r=await handleInboundMessage({phone,name:'Cliente '+seq,text:body,...(body==='Segue a arte.'?{meta:{imageUrl:'/api/media/fixture.png'},imageDataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPUlEQVR4nO3NAQkAAAwDoPUvvbU4HLSA6YFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUTyPxkx2OsrwSn2FgAAAABJRU5ErkJggg=='}:{}),waId:'context-quote-'+seq+'-'+(++turn),send:async text=>{sent.push(text);return {sent:true};}});const replies=sent.slice(n);console.log(JSON.stringify({case:label,turn,body,replies,paused:Boolean(r.paused),modelCalls:sim.chamadas.length-m}));if(expected===null){assert.deepEqual(replies,[]);assert.equal(Boolean(r.paused),true);}else{assert.equal(replies.length,1);assert.match(replies[0],expected);if(['full contextual quote','legacy null quantity','separate correction and price'].includes(label)&&turn>=3)assert.doesNotMatch(replies[0],/R\$\s*(?:56|51),00/);assert.equal(Boolean(r.paused),false);if(turn!==1||label!=='full contextual quote')assert.equal(sim.chamadas.length,m,'verified fact must not depend on model');}assert.deepEqual(snapshot(),initial,'commercial side effects');}
 console.log('PASS '+label);pass++;}catch(e){console.log('FAIL '+label+': '+e.message)}finally{sim.desligar();}
}
console.log(`${pass}/${cases.length}`);process.exitCode=pass===cases.length?0:1;