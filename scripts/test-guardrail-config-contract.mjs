import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') throw new Error('Synthetic memory only.');
const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0'}});
try {
  const get=async()=>{const r=await t.api('/api/system/guardrails');assert.equal(r.status,200);return r.json.guardrails;};
  const patch=(id,body)=>t.api('/api/system/guardrails/'+id,{method:'PATCH',body});
  const initial=await get();
  assert.equal(Object.values(initial).filter(x=>x.ligado).length,0,'legacy fresh defaults remain disabled');
  assert.equal((await patch('limiteDia',{ligado:true,valor:15})).status,200);
  const prior=await get();
  assert.equal(prior.limiteDia.valor,15);
  const bad=await patch('limiteDia',{valor:1.5});
  assert.equal(bad.status,400,'RED_GUARDRAIL_TYPED_PATCH: limit must be an integer');
  assert.deepEqual(await get(),prior,'invalid patch preserves entire previous state');
  for(const [id,body] of [
    ['pausa',{ligado:1}],['horario',{dias:[7]}],['espacamento',{minSeg:20,maxSeg:10}],
    ['teto',{valorReais:-1}],['modoTeste',{numeros:[]}],
  ]){
    if(id==='modoTeste'){assert.equal((await patch(id,body)).status,200,'empty list allowed and safely restrictive when enabled');continue;}
    const before=await get();
    assert.equal((await patch(id,body)).status,400);
    assert.deepEqual(await get(),before);
  }
  const beforeMixed=await get();
  assert.equal((await patch('limiteDia',{ligado:false,valor:1.5})).status,400);
  assert.deepEqual(await get(),beforeMixed,'mixed patch cannot save valid field partially');
  for(const [id,body] of [
    ['limiteDia',{valor:0}],['horario',{inicio:'22:00',fim:'06:00',dias:[]}],
    ['espacamento',{minSeg:0,maxSeg:0}],['iaAtraso',{minSeg:0,maxSeg:0}],
    ['teto',{valorReais:25.5}],['pausa',{ligado:true}],
  ]) assert.equal((await patch(id,body)).status,200,'valid values preserved');
  assert.equal((await patch('pausa',{ligado:null})).status,400);
  assert.equal((await get()).pausa.ligado,true,'invalid update never clears prior emergency pause');
  assert.equal((await patch('pausa',{ligado:false})).status,200,'explicit valid authorized change remains possible');
}finally{t.stop();}
const {setSetting,db}=await import('../server/db.mjs');
const {readGuardrails}=await import('../server/garimpo-system.mjs');
const {operationalGuardrailBlock, reserveOperationalSend,waitOperationalSpacing}=await import('../server/operational-guardrails.mjs');
const {receptionEmergencyStopped}=await import('../server/clara-pilot.mjs');
const {pilotReadinessSnapshot}=await import('../server/clara-pilot-readiness.mjs');
const contact={id:'fixture-readonly'};
setSetting('guardrails_config',null);
assert.equal(receptionEmergencyStopped(),false);
assert.equal(operationalGuardrailBlock(contact),null);
assert.equal(Object.values(readGuardrails()).filter(g=>g.ligado).length,0);
setSetting('guardrails_config',{_configured:['pausa'],pausa:{ligado:true},horario:{ligado:true}});
assert.equal(operationalGuardrailBlock(contact).id,'pausa');
assert.equal(readGuardrails().horario.ligado,false);
assert.equal(receptionEmergencyStopped(),true);
setSetting('guardrails_config',{pausa:{ligado:true},limiteDia:{ligado:true,valor:1.5}});
assert.equal(operationalGuardrailBlock(contact).id,'pausa','emergency dominates indeterminate configuration');
assert.equal(receptionEmergencyStopped(),true);
assert.equal(pilotReadinessSnapshot().checks.emergency,'unknown','diagnostic does not claim proven readiness from corrupt configuration');
setSetting('guardrails_config',{limiteDia:{ligado:true,valor:1.5}});
assert.equal(operationalGuardrailBlock(contact).id,'configuracao');
assert.equal(receptionEmergencyStopped(),true);
assert.equal((await waitOperationalSpacing(contact)).id,'configuracao');
assert.ok(reserveOperationalSend(contact).blocked);
assert.equal(db.prepare('SELECT COUNT(*) n FROM operational_guardrail_reservations').get().n,0);
assert.throws(()=>readGuardrails(),/configuração/i);
const {guardrailPatch,readGuardrailConfiguration}=await import('../server/guardrail-config.mjs');
const drift={_configured:[],pausa:{ligado:true}};
assert.equal(readGuardrailConfiguration(drift).paused,true);
assert.equal(readGuardrailConfiguration(drift).guards.pausa.ligado,true);
const twoInvalid={limiteDia:{ligado:true,valor:1.5},teto:{ligado:false,valorReais:-1}};
assert.equal(guardrailPatch(twoInvalid,'limiteDia',{valor:15}).value,undefined,'cannot mask an unrelated invalid field');
const repair=guardrailPatch({limiteDia:{ligado:true,valor:1.5}},'limiteDia',{valor:15});
assert.equal(repair.guards.limiteDia.valor,15);
assert.equal(repair.invalidateReception,true,'repair cannot revive previous pilot admission');
setSetting('guardrails_config',false);
assert.equal(operationalGuardrailBlock(contact).id,'configuracao','invalid persisted type is not absence');
assert.equal(receptionEmergencyStopped(),true);
console.log('GREEN_GUARDRAIL_TYPED_CONTRACT: atomic rejects, valid/legacy values, emergency precedence, indeterminate fail closed, diagnostic and no effects');