import assert from 'node:assert/strict';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';

const {api,stop,novoCliente,legado}=await startLegacyTestServer();
try {
  const cargos=(await api('/api/rede/cargos')).json.cargos;
  const unidade=(await api('/api/rede')).json.unidadeAtual.id;
  const pessoa=async(nome,cargoNome)=>{
    const email=nome.toLowerCase()+'@fixture.test',senha='SenhaForte123';
    const cargoId=cargos.find(c=>c.nome===cargoNome).id;
    const r=await api('/api/rede/pessoas',{method:'POST',body:{nome,email,senha,acessos:[{tipo:'unidade',alvoId:unidade,cargoId}]}});
    assert.equal(r.status,200,r.text);
    const c=novoCliente();assert.equal((await c.entrar(email,senha)).status,200);
    return {id:r.json.pessoa.id,c};
  };
  const ana=await pessoa('Ana','Atendente'),bia=await pessoa('Bia','Atendente'),gil=await pessoa('Gil','Gestor de unidade');
  const contato=(await api('/api/contacts',{method:'POST',body:{name:'Cliente legado',phone:'556600001021'}})).json;
  const base='/api/contacts/'+contato.id,msgs=quem=>quem.c(base+'/messages');
  assert.equal((await msgs(ana)).status,200);
  assert.equal((await msgs(bia)).status,200);
  const resp=await ana.c(base+'/send',{method:'POST',body:{text:'Oi! Sou a Ana.'}});
  assert.equal(resp.status,200,resp.text);
  assert.equal((await api('/api/contacts')).json.find(c=>c.id===contato.id).atendente_id,null);
  assert.equal((await msgs(ana)).json.find(m=>m.body==='Oi! Sou a Ana.').agent_name,'Ana');
  legado(unidade,db=>db.prepare('UPDATE contacts SET atendente_id=?,atendente_nome=?,atendente_em=? WHERE id=?').run(ana.id,'Ana',new Date().toISOString(),contato.id));
  const barrada=await msgs(bia);
  assert.equal(barrada.status,403);assert.equal(barrada.json.code,'CONVERSA_DE_OUTRO');
  assert.match(barrada.json.error,/Ana/);
  assert.equal((await bia.c(base+'/send',{method:'POST',body:{text:'oi'}})).status,403);
  assert.equal((await bia.c(base+'/ai-retry',{method:'POST',body:{messageId:'fixture_missing'}})).status,403);
  assert.equal((await bia.c('/api/conversas/'+contato.id+'/atendimento',{method:'POST',body:{acao:'assumir'}})).status,403);
  assert.equal((await msgs(gil)).status,200);
  for(const who of [ana.c,gil.c,api]) assert.equal((await who('/api/conversas/'+contato.id+'/atendimento',{method:'POST',body:{acao:'transferir',userId:bia.id}})).status,410);
  assert.equal((await msgs(bia)).status,403);
  assert.equal((await msgs(ana)).status,200);
  const atendentes=(await ana.c('/api/conversas/atendentes')).json.atendentes.map(a=>a.nome);
  for(const n of ['Ana','Bia','Gil']) assert.ok(atendentes.includes(n));

  const {registerApprovalRequest}=await import('../server/human-approval.mjs');
  const {createCatalogProduct}=await import('../server/catalog-v3.mjs');
  const approval=legado(unidade,db=>{
    const product=createCatalogProduct({name:'Caneca fixture',price:30,unit:'un',item_type:'service',track_stock:false});
    const agent=db.prepare('SELECT id,name FROM agents WHERE active=1 LIMIT 1').get();
    db.prepare("INSERT INTO messages(id,contact_id,sender,body,created_at) VALUES (?,?,'client',?,?)").run('msg_approval_fixture',contato.id,'Pode fazer por 29?',new Date().toISOString());
    const contract={kind:'approval_request',category:'discount',summary:'Desconto solicitado',productId:product.id,orderId:null,original:{},requested:{amount:29,currency:'BRL'},replacesApprovalId:null};
    const r=registerApprovalRequest({contactId:contato.id,agent,contract,products:[product]});
    assert.ok(r.ok,JSON.stringify(r));return r.approval;
  });
  const decision=base+'/approvals/'+approval.id+'/decision';
  const payload={method:'POST',body:{action:'assume',version:1}};
  const denied=await bia.c(decision,payload);
  assert.equal(denied.status,403);assert.equal(denied.json.code,'CONVERSA_DE_OUTRO');
  const owner=await api(decision,payload);
  assert.equal(owner.status,200,owner.text);
  assert.equal(owner.json.approval.status,'assumed');
  const row=legado(unidade,db=>db.prepare('SELECT atendente_id,ai_paused_until FROM contacts WHERE id=?').get(contato.id));
  assert.equal(row.atendente_id,ana.id,'human decision preserves legacy authorization');
  assert.ok(Date.parse(row.ai_paused_until)>Date.now());
  assert.equal((await msgs(bia)).status,403);
  assert.equal((await msgs(ana)).status,200);
  const aud=(await api('/api/rede/auditoria?limite=500')).json.itens;
  assert.ok(aud.some(a=>a.tipo==='acesso_negado'&&a.user_nome==='Bia'));
  console.log('PASS: autoria humana, ACL legado, negação de atribuição/retry/aprovação e decisão humana sem transferir acesso.');
} finally{stop();}
