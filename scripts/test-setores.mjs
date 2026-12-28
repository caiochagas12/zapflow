import assert from 'node:assert/strict';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';

const {api,stop,novoCliente,legado}=await startLegacyTestServer();
try{
  const A=(await api('/api/rede')).json.unidadeAtual.id;
  const cargoId=(await api('/api/rede/cargos')).json.cargos.find(c=>c.nome==='Atendente').id;
  const user=async nome=>{
    const email=nome.toLowerCase()+'@fixture.test',senha='SenhaForte123';
    const r=await api('/api/rede/pessoas',{method:'POST',body:{nome,email,senha,acessos:[{tipo:'unidade',alvoId:A,cargoId}]}});
    assert.equal(r.status,200,r.text);const c=novoCliente();assert.equal((await c.entrar(email,senha)).status,200);return {id:r.json.pessoa.id,c};
  };
  const ana=await user('Ana'),bia=await user('Bia');
  const caio=(await api('/api/contacts',{method:'POST',body:{name:'Caio',phone:'556600001031'}})).json;
  const duda=(await api('/api/contacts',{method:'POST',body:{name:'Duda',phone:'556600001032'}})).json;
  const fin='set_fixture_fin';
  legado(A,db=>{
    const now=new Date().toISOString();
    db.prepare('INSERT INTO wa_setores(id,nome,cor,ordem,criado_em) VALUES (?,?,?,?,?)').run(fin,'Financeiro','#64748b',1,now);
    db.prepare('INSERT INTO wa_setor_membros(setor_id,user_id) VALUES (?,?)').run(fin,bia.id);
    db.prepare('UPDATE contacts SET setor_id=? WHERE id=?').run(fin,duda.id);
    const ins=db.prepare("INSERT INTO messages(id,contact_id,sender,body,created_at) VALUES (?,?,'client',?,?)");
    ins.run('msg_fixture_c',caio.id,'Quanto custa?',now);ins.run('msg_fixture_d',duda.id,'Pagar boleto',now);
  });
  const snap=()=>legado(A,db=>({presence:db.prepare('SELECT * FROM wa_presenca').all(),contact:db.prepare('SELECT setor_id,atendente_id,finalizada_em FROM contacts WHERE id=?').get(duda.id),setores:db.prepare('SELECT * FROM wa_setores').all(),members:db.prepare('SELECT * FROM wa_setor_membros').all()}));
  const before=snap();
  const central=(await api('/api/conversas/central')).json;
  assert.equal(central.esperando,2);assert.equal(central.naFila,2);
  assert.equal(central.setores.find(s=>s.id===null).esperando,1);
  assert.equal((await ana.c('/api/conversas/central')).json.esperando,1);
  assert.equal((await bia.c('/api/conversas/central')).json.setores.find(s=>s.id===fin).esperando,1);
  const barrada=await ana.c('/api/contacts/'+duda.id+'/messages');
  assert.equal(barrada.status,403);assert.equal(barrada.json.code,'CONVERSA_DE_OUTRO_SETOR');
  assert.equal((await bia.c('/api/contacts/'+duda.id+'/messages')).status,200);
  assert.equal((await api('/api/contacts/'+duda.id+'/messages')).status,200);
  assert.equal((await ana.c('/api/conversas/'+duda.id+'/atendimento',{method:'POST',body:{acao:'assumir'}})).status,403);
  assert.ok([403,410].includes((await ana.c('/api/conversas/setores',{method:'POST',body:{nome:'Vendas'}})).status));
  assert.equal((await bia.c('/api/conversas/'+duda.id+'/atendimento',{method:'POST',body:{acao:'assumir'}})).status,410);
  assert.equal((await api('/api/conversas/setores/'+fin,{method:'DELETE'})).status,410);
  assert.ok(central.equipe.every(p=>!p.online));
  const wa=(await api('/api/rede/whatsapp')).json.unidades.find(u=>u.id===A);
  assert.ok(wa&&Array.isArray(wa.numeros)&&wa.esperando===2);
  assert.deepEqual((await ana.c('/api/rede/whatsapp')).json.unidades.map(u=>u.id),[A]);
  assert.deepEqual(snap(),before,'legacy dashboard and retired operations cannot change data');
  console.log('PASS: alcance legado por setor mantido e dados de setor/presença somente leitura.');
}finally{stop();}
