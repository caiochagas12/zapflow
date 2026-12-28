import assert from 'node:assert/strict';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';

const t=await startLegacyTestServer();
const {api,novoCliente,legado}=t;
const results=[];
async function check(name,fn){
  try{await fn();results.push(true);console.log('PASS '+name);}
  catch(e){results.push(false);console.error(name+': '+e.message);}
}
try {
  const unit=(await api('/api/rede')).json.unidadeAtual.id;
  const cargoId=(await api('/api/rede/cargos')).json.cargos.find(c=>c.nome==='Atendente').id;
  const person=async nome=>{
    const email=nome.toLowerCase()+'@fixture.test',senha='SenhaForte123';
    const r=await api('/api/rede/pessoas',{method:'POST',body:{nome,email,senha,acessos:[{tipo:'unidade',alvoId:unit,cargoId}]}});
    assert.equal(r.status,200,r.text);
    const c=novoCliente();assert.equal((await c.entrar(email,senha)).status,200);
    return {id:r.json.pessoa.id,c};
  };
  const ana=await person('Ana'),bia=await person('Bia');
  const now=new Date().toISOString();
  const create=async(name,phone)=>{
    const r=await api('/api/contacts',{method:'POST',body:{name,phone}});
    assert.equal(r.status,200,r.text);return r.json;
  };
  const legacy=await create('Cliente legado','556600001001');
  legado(unit,(db,setSetting)=>{
    setSetting('atendimento_distribuicao',{ligada:true,limite:0,voltaParaQuem:true});
    setSetting('atendimento_encerramento',{ligada:true,texto:'Encerramento legado'});
    db.prepare('INSERT INTO wa_setores(id,nome,cor,ordem,criado_em) VALUES (?,?,?,?,?)').run('set_fixture','Financeiro','#64748b',1,now);
    db.prepare('INSERT INTO wa_setor_membros(setor_id,user_id) VALUES (?,?)').run('set_fixture',ana.id);
    db.prepare('INSERT INTO wa_presenca(user_id,disponivel,visto_em) VALUES (?,1,?)').run(ana.id,now);
    db.prepare('UPDATE contacts SET setor_id=?,atendente_id=?,atendente_nome=?,atendente_em=?,finalizada_em=? WHERE id=?').run('set_fixture',ana.id,'Ana',now,now,legacy.id);
  });
  const snapshot=()=>legado(unit,db=>({
    legacy:db.prepare('SELECT setor_id,atendente_id,atendente_nome,atendente_em,finalizada_em FROM contacts WHERE id=?').get(legacy.id),
    sectors:db.prepare('SELECT * FROM wa_setores').all(),
    members:db.prepare('SELECT * FROM wa_setor_membros').all(),
    presence:db.prepare('SELECT * FROM wa_presenca').all(),
    config:db.prepare("SELECT key,value FROM settings WHERE key IN ('atendimento_distribuicao','atendimento_encerramento') ORDER BY key").all(),
  }));
  await api('/api/settings/auto-reply',{method:'POST',body:{enabled:false,aiFallback:false}});
  const inbound=await import('../server/inbound.mjs');
  const {naUnidade}=await import('../server/db.mjs');
  await check('RED_DISTRIBUTION_AUTOMATIC',async()=>{
    const before=snapshot();
    const fresh=await naUnidade(unit,()=>inbound.handleInboundMessage({phone:'556600001002',name:'Nova conversa',waId:'fixture-new-inbound',text:'Quero uma caneca',send:async()=>{throw Error('unexpected outbound');}}));
    const row=legado(unit,db=>db.prepare('SELECT atendente_id,setor_id FROM contacts WHERE phone=?').get('556600001002'));
    assert.ok(row,JSON.stringify(fresh));
    assert.equal(row.atendente_id,null,'incoming message must not assign');
    assert.equal(row.setor_id,null);
    await naUnidade(unit,()=>inbound.handleInboundMessage({phone:legacy.phone,name:legacy.name,waId:'fixture-return-inbound',text:'Oi novamente',send:async()=>{throw Error('unexpected outbound');}}));
    await bia.c('/api/conversas/central');await api('/api/rede/whatsapp');
    assert.deepEqual(snapshot(),before,'inbound and dashboard reads must preserve legacy state');
  });
  await check('RED_DISTRIBUTION_MUTATIONS',async()=>{
    const before=snapshot(),beforeMessages=(await api('/api/contacts/'+legacy.id+'/messages')).json.length;
    const calls=[
      ['/api/conversas/distribuicao','PATCH',{ligada:false}],
      ['/api/conversas/encerramento','PATCH',{ligada:false}],
      ['/api/conversas/setores','POST',{nome:'Vendas'}],
      ['/api/conversas/setores/set_fixture','PATCH',{nome:'Mudado'}],
      ['/api/conversas/setores/set_fixture','DELETE',undefined],
      ['/api/conversas/presenca','POST',{disponivel:true}],
      ...['assumir','transferir','liberar','setor','finalizar','reabrir'].map(acao=>['/api/conversas/'+legacy.id+'/atendimento','POST',{acao,userId:bia.id,setorId:'set_fixture'}]),
    ];
    const statuses=[];
    for(const [route,method,body] of calls)statuses.push((await api(route,{method,body})).status);
    assert.deepEqual(statuses,calls.map(()=>410),'legacy mutations must be retired');
    assert.deepEqual(snapshot(),before,'no write to old routing state');
    assert.equal((await api('/api/contacts/'+legacy.id+'/messages')).json.length,beforeMessages,'cannot emit closure message');
    assert.equal((await api('/api/conversas/distribuicao')).json.distribuicao.ligada,false,'old enabled setting not active');
  });
  await check('RED_DISTRIBUTION_MANUAL',async()=>{
    const fresh=await create('Conversa manual','556600001003');
    const r=await ana.c('/api/contacts/'+fresh.id+'/send',{method:'POST',body:{text:'Olá, tudo bem?'}});
    assert.equal(r.status,200,r.text);
    const row=legado(unit,db=>db.prepare('SELECT atendente_id,ai_paused_until FROM contacts WHERE id=?').get(fresh.id));
    assert.equal(row.atendente_id,null,'manual message must not claim conversation');
    assert.ok(Date.parse(row.ai_paused_until)>Date.now(),'human message pauses Clara');
    const messages=(await api('/api/contacts/'+fresh.id+'/messages')).json;
    const sent=messages.find(m=>m.body==='Olá, tudo bem?');
    assert.equal(sent.agent_name,'Ana');
    assert.equal(JSON.parse(sent.meta_json).autorId,ana.id);
    assert.equal((await api('/api/contacts/'+fresh.id+'/automation',{method:'POST',body:{paused:false}})).status,200);
    assert.equal(legado(unit,db=>db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(fresh.id).ai_paused_until),null);
  });
  if(results.every(Boolean)) console.log('PASS_DISTRIBUTION_RETIRED 3/3');
  else process.exitCode=1;
} finally {t.stop();}
