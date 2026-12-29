import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';

const { api, base, stop, novoCliente, legado } = await startLegacyTestServer();
const route = '/api/conversas/organizacao';
const replies = '/api/conversas/respostas-rapidas';
const request = async (p, options, who = api) => {
  const r = await who(p, options);
  assert.equal(r.status, 200, `${p}: ${r.status} ${r.text.slice(0, 200)}`);
  return r.json;
};
const pack = obj => zlib.gzipSync(Buffer.from(JSON.stringify(obj)));
try {
  const rede = await request('/api/rede');
  const unit = rede.unidadeAtual.id;
  const cargos = (await request('/api/rede/cargos')).cargos;
  const pessoa = async (nome, cargoNome) => {
    const email = nome.toLowerCase() + '@fixture.test', senha = 'SenhaForte123';
    const p = await request('/api/rede/pessoas', {method:'POST',body:{nome,email,senha,acessos:[{tipo:'unidade',alvoId:unit,cargoId:cargos.find(c=>c.nome===cargoNome).id}]}});
    const c = novoCliente(); assert.equal((await c.entrar(email,senha)).status,200);
    return {id:p.pessoa.id,c,senha};
  };
  const manager = await pessoa('Gestor', 'Gestor de unidade');
  const ana = await pessoa('Ana','Atendente'), bia = await pessoa('Bia','Atendente');
  const download = async () => {
    const r = await fetch(base+'/api/backup-unidade/arquivo',{headers:{Cookie:manager.c.cookies(),Origin:base}});
    assert.equal(r.status,200);
    return JSON.parse(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString('utf8'));
  };
  const restore = async (obj) => {
    const r=await fetch(base+'/api/backup-unidade/restaurar',{method:'POST',headers:{Cookie:manager.c.cookies(),Origin:base,'Content-Type':'application/octet-stream','X-Senha':manager.senha},body:pack(obj)});
    const text=await r.text(); assert.equal(r.status,200,text); return JSON.parse(text);
  };
  const create = (name,phone) => request('/api/contacts',{method:'POST',body:{name,phone}});
  const first = await create('Cliente original fixture','556600001080');
  const legacy = await download();
  delete legacy.tabelas.inbox_organization;
  delete legacy.tabelas.inbox_quick_replies;
  const second = await create('Cliente depois fixture','556600001081');
  const path = '/api/conversas/'+second.id+'/organizacao';
  await request(path,{method:'PATCH',body:{starred:true,tags:['Caneca']}});
  await request(replies,{method:'PUT',body:{revision:0,items:[{label:'Ana fixture',text:'Modelo privado ficticio'}]}},ana.c);
  const snapshot = await download();
  assert.equal(snapshot.tabelas.inbox_organization.linhas.length,1);
  assert.equal(snapshot.tabelas.inbox_quick_replies.linhas.length,1);
  assert.equal((await api('/api/contacts/'+second.id,{method:'DELETE'})).status,200);
  assert.equal(legado(unit,db=>db.prepare('SELECT COUNT(*) n FROM inbox_organization WHERE contact_id=?').get(second.id).n),0,'cascata na exclusao');
  await request(replies,{method:'PUT',body:{revision:1,items:[]}},ana.c);
  await restore(snapshot);
  const metadata = (await request(route)).conversations.find(x=>x.contactId===second.id);
  assert.equal(metadata.starred,true);
  assert.deepEqual(metadata.tags,['Caneca']);
  assert.deepEqual((await request(replies,undefined,ana.c)).items,[{label:'Ana fixture',text:'Modelo privado ficticio'}]);
  assert.deepEqual((await request(replies,undefined,bia.c)).items,[]);
  const clone=await request('/api/rede/unidades',{method:'POST',body:{empresaId:rede.unidadeAtual.empresaId,nome:'Copia fixture',copiarDe:unit}});
  const otherUnit=clone.unidade.id;
  const otherHeaders={'x-zapflow-unidade':otherUnit};
  assert.equal(legado(otherUnit,db=>db.prepare('SELECT COUNT(*) n FROM inbox_organization').get().n),0);
  assert.deepEqual((await request(replies,{headers:otherHeaders})).items,[]);
  assert.equal(legado(otherUnit,db=>db.prepare('SELECT COUNT(*) n FROM inbox_quick_replies').get().n),0);
  await request('/api/rede/pessoas/'+ana.id+'/desativar',{method:'POST'});
  assert.equal((await ana.c(replies)).status,401);
  assert.deepEqual((await request(replies,undefined,bia.c)).items,[]);
  assert.deepEqual((await request(replies)).items,[]);
  await restore(legacy);
  assert.equal((await request('/api/contacts')).some(x=>x.id===second.id),false);
  assert.equal((await request('/api/contacts')).some(x=>x.id===first.id),true);
  assert.equal(legado(unit,db=>db.prepare('PRAGMA foreign_key_check').all().length),0,'restauracao de backup legado nao deixa organizacao orfa');
  assert.equal(legado(unit,db=>db.prepare('SELECT COUNT(*) n FROM inbox_organization').get().n),0);
  assert.equal(legado(unit,db=>db.prepare('SELECT COUNT(*) n FROM inbox_quick_replies').get().n),0);
  await restore(snapshot);
  assert.equal((await request(route)).conversations.find(x=>x.contactId===second.id).starred,true);
  assert.equal((await ana.c(replies)).status,401,'backup de unidade nao reativa pessoa');
  assert.deepEqual((await request(replies,undefined,bia.c)).items,[]);
  console.log('PASS_INBOX_BACKUP: current/legacy restore, cascade, unit clone, disabled user, no foreign-key orphans');
} finally { stop(); }
