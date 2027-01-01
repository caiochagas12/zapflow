import assert from 'node:assert/strict';
assert.equal(process.env.NODE_ENV,'test');
assert.equal(process.env.ZAPFLOW_TEST_MEMORY,'1');
process.env.ZAPFLOW_SEED_EXAMPLES='0';
const {db,setSettingDaUnidade,unidadeAtualId}=await import('../server/db.mjs');
const {createCatalogProduct}=await import('../server/catalog-v3.mjs');
const {criarNumero,editarNumero}=await import('../server/wa-numeros.mjs');
const {handleInboundMessage}=await import('../server/inbound.mjs');
const numeroId=criarNumero({nome:'Fixture',cor:'#123456',provedor:'baileys'}).numero.id;
editarNumero(numeroId,{claraPilotMode:'isolated_reception',respostaAutomatica:false});
setSettingDaUnidade('agent_routing',{mode:'single',primaryAgentId:'ag_sdr'});
setSettingDaUnidade('ai_config',{provider:'ollama',model:'qwen3.5:9b',baseUrl:'http://127.0.0.1:11434',autoReply:true});
setSettingDaUnidade('auto_reply_rules',{enabled:false,aiFallback:false,aiDebounceSec:0,welcome:{enabled:false},away:{enabled:false},keywords:[]});
setSettingDaUnidade('company_profile',{companyName:'Grafica Fixture',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'});
createCatalogProduct({name:'Caneca personalizada',price:28,unit:'un',item_type:'service',track_stock:false,category:'Personalizados'});
const {changeReceptionSession,receptionBinding,numberAutomationAllowed}=await import('../server/clara-pilot.mjs');
const {redeDb}=await import('../server/rede.mjs');
const {hashPassword}=await import('../server/auth-security.mjs');
const {ligarIaSimulada}=await import('./lib/ia-simulada.mjs');
const model=ligarIaSimulada({resposta:()=> 'Resposta indevida do modelo.'});
const operator='fixture-admin', actorSessionId='fixture-admin-session';
const now=new Date().toISOString();
redeDb.prepare("INSERT INTO auth_users(id,name,email,role,password_hash,dono,ativo,created_at,updated_at) VALUES (?,?,?,'admin',?,1,1,?,?)").run(operator,'Fixture admin','private-commercial@fixture.test',hashPassword('FixturePassword123'),now,now);
redeDb.prepare('INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,created_at,last_seen_at) VALUES (?,?,?,?,?,?)').run(actorSessionId,operator,'fixture-private-commercial-hash',new Date(Date.now()+3600000).toISOString(),now,now);
const a='5566900000101', b='5566900000102', sent=[];
const route=phone=>({kind:'phone',identity:phone,peer:phone+'@s.whatsapp.net',unitId:unidadeAtualId(),numeroId,account:'5566900000000@s.whatsapp.net',generation:'fixture-generation'});
const binding=phone=>receptionBinding(route(phone));
let sequence=0;
const turn=(phone,text,sessionId=null)=>handleInboundMessage({phone,numeroId,text,waId:'compound-facts-'+(++sequence),waRoute:route(phone),verifyReceptionBinding:()=>binding(phone),receptionAdmission:{isolated:true,sessionId},send:async(reply)=>{sent.push({phone,reply});return {sent:true};}});
await turn(a,'Quero 99 canecas antigas.');
await turn(b,'Olá');
const contact=db.prepare('SELECT id FROM contacts WHERE phone=?').get(a).id;
const other=db.prepare('SELECT id FROM contacts WHERE phone=?').get(b).id;
assert.equal(numberAutomationAllowed(contact,numeroId),false);
const act=(c,phone,action,sessionId,purpose)=>changeReceptionSession(c,numeroId,{actorId:operator,actorSessionId,action,sessionId,binding:binding(phone),purpose});
act(contact,a,'authorize',null,'mug_order_review');
const session=act(contact,a,'start').session;
assert.throws(()=>act(other,b,'authorize',null,'mug_order_review'));
await turn(b,'Quero 1 caneca');
assert.equal(sent.length,0,'other contact stays manual');
const expected=[
 ['Quanto ficam duas canecas e qual prazo pra ficar pronto?', 'Ficam R$ 56,00 no total. São 24h após o pagamento do sinal, que é 50% do valor.'],
 ['Qual o prazo e quanto custam 16 canecas?', 'Ficam R$ 448,00 no total. São 48h após o pagamento do sinal, que é 50% do valor.'],
 ['Quanto ficam 31 canecas no Pix e qual o prazo?', 'No PIX, ficam R$ 863,00 no total. São 72h após o pagamento do sinal, que é 50% do valor.'],
 ['Tenho a arte pronta. Quanto ficam 2 canecas e qual o prazo?', 'Ficam R$ 56,00 no total. São 24h após o pagamento do sinal, que é 50% do valor.']
];
for(const [text,reply] of expected){
 const before=sent.length;
 await turn(a,text,session.id);
 assert.equal(sent.length,before+1,'one response per compound question');
 assert.equal(sent.at(-1).phone,a);
 assert.equal(sent.at(-1).reply,reply,'RED_COMPOUND_PRICE_DEADLINE both confirmed facts must survive');
}
const before=sent.length;
await turn(a,'Quanto ficam 101 canecas e qual o prazo?',session.id);
assert.equal(sent.length,before,'unverified deadline requires silent review');
assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,0);
assert.equal(db.prepare('SELECT COUNT(*) n FROM fin_entries').get().n,0);
assert.equal(numberAutomationAllowed(other,numeroId),false);
assert.equal(model.chamadas.length,0);
model.desligar();
console.log('PASS_COMPOUND_PRICE_DEADLINE exact dual facts, four variants, silent review and no commercial side effects');
