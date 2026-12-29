import assert from 'node:assert/strict';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';

const {api,stop,novoCliente}=await startLegacyTestServer();
try {
  const route='/api/conversas/respostas-rapidas';
  const unit=(await api('/api/rede')).json.unidadeAtual.id;
  const cargo=(await api('/api/rede/cargos')).json.cargos.find(c=>c.nome==='Atendente');
  const p=await api('/api/rede/pessoas',{method:'POST',body:{nome:'Operador fixture',email:'operador-privado@fixture.test',senha:'SenhaForte123',acessos:[{tipo:'unidade',alvoId:unit,cargoId:cargo.id}]}});
  assert.equal(p.status,200);
  const operator=novoCliente();
  assert.equal((await operator.entrar('operador-privado@fixture.test','SenhaForte123')).status,200);
  assert.equal((await operator(route,{method:'PUT',body:{revision:0,items:[{label:'Privada fixture',text:'Modelo pessoal ficticio'}]}})).status,200);
  assert.equal((await api(route)).json.items.length,0);
  assert.equal((await api('/api/rede/ver-como',{method:'POST',body:{userId:p.json.pessoa.id}})).status,200);
  const privateView=await api(route);
  assert.equal(privateView.status,403,'biblioteca pessoal indisponivel no modo ver como');
  assert.equal((await api(route,{method:'PUT',body:{revision:1,items:[]}})).status,403);
  assert.equal((await api('/api/conversas/organizacao')).status,200,'recursos comuns continuam disponiveis no ver como');
  assert.equal((await api('/api/rede/ver-como',{method:'DELETE'})).status,200);
  assert.deepEqual((await api(route)).json.items,[]);
  assert.deepEqual((await operator(route)).json.items,[{label:'Privada fixture',text:'Modelo pessoal ficticio'}]);
  console.log('PASS_INBOX_REPLY_PRIVACY: own snippets only, impersonation blocked, ordinary inbox preserved');
} finally { stop(); }
