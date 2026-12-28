import assert from 'node:assert/strict';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';

const {api,stop,novoCliente,legado}=await startLegacyTestServer();
try{
  const A=(await api('/api/rede')).json.unidadeAtual.id;
  const cargoId=(await api('/api/rede/cargos')).json.cargos.find(c=>c.nome==='Atendente').id;
  const r=await api('/api/rede/pessoas',{method:'POST',body:{nome:'Ana',email:'ana@enc.fixture.test',senha:'SenhaForte123',acessos:[{tipo:'unidade',alvoId:A,cargoId}]}});
  assert.equal(r.status,200,r.text);
  const ana=novoCliente();assert.equal((await ana.entrar('ana@enc.fixture.test','SenhaForte123')).status,200);
  const contato=(await api('/api/contacts',{method:'POST',body:{name:'Cliente fixture',phone:'556600001041'}})).json;
  legado(A,(db,setSetting)=>{
    setSetting('atendimento_encerramento',{ligada:true,texto:'Texto legado'});
    db.prepare('UPDATE contacts SET atendente_id=?,atendente_nome=?,atendente_em=? WHERE id=?').run(r.json.pessoa.id,'Ana',new Date().toISOString(),contato.id);
  });
  const before=legado(A,db=>db.prepare("SELECT * FROM settings WHERE key='atendimento_encerramento'").get());
  const msgs=()=>api('/api/contacts/'+contato.id+'/messages');
  const n=(await msgs()).json.length;
  assert.ok([403,410].includes((await ana('/api/conversas/encerramento',{method:'PATCH',body:{ligada:true}})).status));
  assert.equal((await api('/api/conversas/encerramento',{method:'PATCH',body:{ligada:true,texto:'Mudado'}})).status,410);
  for(const who of [ana,api])for(const acao of ['finalizar','reabrir'])assert.equal((await who('/api/conversas/'+contato.id+'/atendimento',{method:'POST',body:{acao}})).status,410);
  assert.equal((await msgs()).json.length,n);
  assert.equal(legado(A,db=>db.prepare('SELECT finalizada_em FROM contacts WHERE id=?').get(contato.id).finalizada_em),null);
  assert.deepEqual(legado(A,db=>db.prepare("SELECT * FROM settings WHERE key='atendimento_encerramento'").get()),before);
  assert.equal((await api('/api/conversas/encerramento')).json.encerramento.ligada,false);
  console.log('PASS: encerramento removido; configuração histórica preservada sem enviar mensagem.');
}finally{stop();}
