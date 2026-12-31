import assert from 'node:assert/strict';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';

const {api,stop,novoCliente,legado}=await startLegacyTestServer();
try {
  const {redeDb}=await import('../server/rede.mjs');
  const {permissoesTotais}=await import('../server/permissoes.mjs');
  const {getSessionUser}=await import('../server/auth-security.mjs');
  const {changeReceptionSession,currentReceptionSession,receptionBinding,receptionStatus}=await import('../server/clara-pilot.mjs');
  const rede=(await api('/api/rede')).json,A=rede.unidadeAtual.id,company=rede.empresaAtual.id;
  const exact=async(p,options={})=>{const r=await api(p,options);assert.equal(r.status,200,r.text);return r.json;};
  const B=(await exact('/api/rede/unidades',{method:'POST',body:{empresaId:company,nome:'Unidade fixture B'}})).unidade.id;
  const C=(await exact('/api/rede/unidades',{method:'POST',body:{empresaId:company,nome:'Unidade fixture C'}})).unidade.id;
  const D=(await exact('/api/rede/empresas',{method:'POST',body:{nome:'Empresa fixture independente',unidade:{nome:'Unidade fixture D'}}})).unidade.id;
  const perms=permissoesTotais();
  const makeRole=async nome=>(await exact('/api/rede/cargos',{method:'POST',body:{nome,icone:'user-cog',cor:'#2563eb',permissoes:perms}})).cargo.id;
  const role=await makeRole('Fixture operador autorizado'),otherRole=await makeRole('Fixture operador independente');
  const access=(unit,roleId=role)=>[{tipo:'unidade',alvoId:unit,cargoId:roleId}];
  const login=async person=>{
    assert.equal((await person.client.entrar(person.email,person.password)).status,200);
    person.sessionId=getSessionUser({headers:{cookie:person.client.cookies()}}).sessionId;
  };
  const makePerson=async(label,unit,roleId)=>{
    const email=label+'@fixture.test',password='FixturePassword123';
    const rec=(await exact('/api/rede/pessoas',{method:'POST',body:{nome:label,email,senha:password,acessos:access(unit,roleId)}})).pessoa;
    const p={id:rec.id,email,password,client:novoCliente()};await login(p);return p;
  };
  const actor=await makePerson('operadorA',A,role),independent=await makePerson('operadorB',B,otherRole);
  const owner=(await exact('/api/rede/eu')).pessoa;
  const root={id:owner.id,sessionId:getSessionUser({headers:{cookie:api.cookies()}}).sessionId};
  const seed=async(unit,suffix)=>{
    const contact=(await exact('/api/contacts',{method:'POST',headers:{'x-zapflow-unidade':unit},body:{name:'Contato sintético '+suffix,phone:'5566000010'+suffix}})).id;
    const number='fixture-qr-'+suffix;
    legado(unit,(db,set)=>{
      db.prepare("INSERT INTO wa_numeros(id,nome,provedor,ativo,resposta_automatica,webhook_token,criado_em,atualizado_em) VALUES (?,?,'baileys',1,0,?,'2020','2020')").run(number,'Fixture QR','fixture-only');
      db.prepare('UPDATE contacts SET wa_numero_id=? WHERE id=?').run(number,contact);
      set('clara_pilot_number:'+number,'isolated_reception');
      set('guardrails_config',{pausa:{ligado:false},_configured:['pausa']});
      set('auto_reply_rules',{enabled:false,aiFallback:false});
    });
    // Only a synthetic domain-level binding; transport/route revalidation is covered by the separate QR fixture.
    return {unit,contact,number,binding:receptionBinding({kind:'phone',identity:'fixture-'+suffix,peer:'fixture-peer-'+suffix,unitId:unit,numeroId:number,account:'fixture-account',generation:'fixture-generation'})};
  };
  const a=await seed(A,'31'),b=await seed(B,'32'),c=await seed(C,'33'),d=await seed(D,'34');
  const action=(f,p,action,sessionId)=>legado(f.unit,()=>changeReceptionSession(f.contact,f.number,{action,sessionId,binding:f.binding,actorId:p.id,actorSessionId:p.sessionId}));
  const start=(f,p)=>{assert.equal(action(f,p,'authorize').authorized,true);return action(f,p,'start').session;};
  const valid=(f,s)=>legado(f.unit,()=>currentReceptionSession(f.contact,f.number,s.id,f.binding));
  const status=f=>legado(f.unit,()=>receptionStatus(f.contact,f.number,f.binding));
  const revoke=(f,p,s)=>action(f,p,'revoke',s.id);
  const effectCounts=()=>[a,b,c,d].map(f=>legado(f.unit,db=>['messages','orders','human_approvals','fin_entries','fin_pix_charges','clara_order_runtime'].map(t=>db.prepare('SELECT COUNT(*) n FROM '+t).get().n)));
  const initial=effectCounts();
  let lease=start(a,actor);const independentLease=start(b,independent),independentCompanyLease=start(d,root);
  assert.ok(valid(a,lease));assert.ok(valid(b,independentLease));
  // Ordinary operator offboarding, no message/model/transport invoked by this fixture.
  await exact('/api/rede/pessoas/'+actor.id+'/desativar',{method:'POST'});
  assert.equal(valid(a,lease),null,'RED_PRIVATE_AUTHORITY_REVOKED: a normal account revocation must terminate its lease');
  assert.equal(status(a).authorized,false);
  assert.ok(valid(b,independentLease),'unrelated authorized operator/unit must remain valid');
  await exact('/api/rede/pessoas/'+actor.id+'/reativar',{method:'POST'});await login(actor);
  assert.equal(valid(a,lease),null,'reactivating account does not restore lease');
  assert.throws(()=>action(c,actor,'authorize'),/Operador autorizado/,'actor has no authority in the other unit');
  assert.equal(action(a,actor,'authorize').authorized,true);
  assert.equal(legado(a.unit,()=>receptionStatus(a.contact,a.number,a.binding,{actorId:root.id,actorSessionId:root.sessionId})).canStart,false,'other owner readback cannot claim it can start');
  assert.throws(()=>action(a,root,'start'),/outra sessão administrativa/);
  lease=action(a,actor,'start').session;
  await exact('/api/rede/cargos/'+role,{method:'PATCH',body:{nome:'Fixture operador renomeado'}});
  assert.ok(valid(a,lease),'non-authority role label change does not revoke');
  await exact('/api/contacts/'+a.contact,{method:'PATCH',headers:{'x-zapflow-unidade':A},body:{name:'Contato sintético atualizado'}});
  assert.ok(valid(a,lease),'unrelated contact display change does not revoke');
  redeDb.prepare('UPDATE auth_users SET name=? WHERE id=?').run('Operador fixture renomeado',actor.id);
  assert.ok(valid(a,lease),'actor display name does not change authority');
  // A legitimate ACL transaction rolled back must not be observed as a revocation.
  redeDb.exec('BEGIN');try{redeDb.prepare('UPDATE rede_cargos SET permissoes_json=? WHERE id=?').run('{}',role);}finally{redeDb.exec('ROLLBACK');}
  assert.ok(valid(a,lease),'rolled back ACL change preserves current grant');
  await exact('/api/rede/cargos/'+role,{method:'PATCH',body:{permissoes:{modulos:{conversas:['ver']}}}});
  await exact('/api/rede/cargos/'+role,{method:'PATCH',body:{permissoes:perms}});
  assert.equal(valid(a,lease),null,'role reduction/restoration before next read cannot resurrect lease');
  assert.ok(valid(b,independentLease));
  lease=start(a,actor);
  await exact('/api/rede/pessoas/'+actor.id+'/acessos',{method:'PUT',body:{acessos:access(C)}});
  await exact('/api/rede/pessoas/'+actor.id+'/acessos',{method:'PUT',body:{acessos:access(A)}});
  assert.equal(valid(a,lease),null,'access move/restoration cannot resurrect lease');
  assert.ok(valid(b,independentLease));
  lease=start(a,actor);
  assert.throws(()=>action(a,root,'resume',lease.id),/autoriza|sessão|operador/i,'other owner cannot resume actor grant');
  assert.equal(revoke(a,root,lease).authorized,false,'another authorized owner can revoke');
  lease=start(a,actor);
  assert.equal((await actor.client('/api/auth/logout',{method:'POST'})).status,200);
  assert.equal(valid(a,lease),null,'logout revokes private authorization');
  await login(actor);assert.equal(valid(a,lease),null,'different login does not renew lease');
  lease=start(a,actor);
  assert.equal((await actor.client('/api/auth/logout-all',{method:'POST'})).status,200);
  assert.equal(valid(a,lease),null,'logout-all revokes private authorization');
  await login(actor);lease=start(a,actor);
  redeDb.prepare('UPDATE auth_sessions SET expires_at=? WHERE id=?').run(new Date(Date.now()-1000).toISOString(),actor.sessionId);
  assert.equal(valid(a,lease),null,'expired originating session cannot authorize');
  await login(actor);assert.equal(valid(a,lease),null,'new login does not revive expired lease');
  lease=start(a,actor);
  assert.equal((await actor.client('/api/auth/change-password',{method:'POST',body:{currentPassword:actor.password,newPassword:'FixturePassword456'}})).status,200);
  actor.password='FixturePassword456';assert.equal(valid(a,lease),null,'credential change revokes originating grant');
  lease=start(a,actor);
  const {installReceptionAuthoritySchema}=await import('../server/clara-pilot-authority.mjs');
  installReceptionAuthoritySchema();installReceptionAuthoritySchema();
  assert.ok(valid(a,lease),'idempotent schema registration must preserve unchanged authority');
  // An unavailable authority store must close the gate, not treat an error as permission.
  redeDb.exec('BEGIN');try{redeDb.exec('ALTER TABLE clara_reception_authority_epoch RENAME TO fixture_authority_unavailable');assert.equal(valid(a,lease),null);}finally{redeDb.exec('ROLLBACK');}
  assert.ok(valid(a,lease),'authority unchanged after rollback of synthetic unavailability');
  // Exercise the ordinary unit/company authority state transitions in the isolated central schema;
  // no operational archive, real transport, or domain effect is invoked here.
  const ownerC=start(c,root);
  redeDb.prepare("UPDATE rede_unidades SET status='arquivada' WHERE id=?").run(C);
  redeDb.prepare("UPDATE rede_unidades SET status='ativa' WHERE id=?").run(C);
  assert.equal(valid(c,ownerC),null,'unit authority change invalidates even after restoration');
  assert.ok(valid(a,lease));assert.ok(valid(b,independentLease));
  redeDb.prepare("UPDATE rede_empresas SET status='arquivada' WHERE id=?").run(company);
  redeDb.prepare("UPDATE rede_empresas SET status='ativa' WHERE id=?").run(company);
  assert.equal(valid(a,lease),null,'company authority change invalidates');
  assert.equal(valid(b,independentLease),null,'same-company authority change affects its grants');
  assert.ok(valid(d,independentCompanyLease),'other company grant remains untouched');
  assert.deepEqual(effectCounts(),initial,'no messages, orders, approvals, payments or runtime effects');
  console.log('PASS_PRIVATE_AUTHORITY_LIFECYCLE account/access/role/unit/company/session revocation, no resurrection, unrelated grant preserved, rollback and schema idempotence, zero effects');
} finally {stop();}
