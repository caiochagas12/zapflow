import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') throw new Error('Use isolated test database');
const { db, seedDefaults, setSetting } = await import('../server/db.mjs');
const { getAgentRouting, initialAgent, saveAgentRouting } = await import('../server/agent-routing.mjs');
const rows = () => db.prepare('SELECT * FROM agents ORDER BY id').all();
const active = () => rows().filter(a => a.active);
assert.equal(rows().length, 1, 'fresh company must have exactly one agent');
const primary = rows()[0];
assert.deepEqual(getAgentRouting(), { mode: 'single', primaryAgentId: primary.id });
db.prepare('UPDATE agents SET name=?, system_prompt=? WHERE id=?').run('Clara', 'Preserve this instruction', primary.id);
const msg = db.prepare('SELECT id, agent_name FROM messages ORDER BY id LIMIT 1').get();
db.prepare('INSERT INTO agents (id,name,role,niche,system_prompt,tools_json,active,created_at) VALUES (?,?,?,?,?,?,?,?)').run('legacy','Legacy sales','closer','geral','Legacy instruction','[]',1,new Date().toISOString());
seedDefaults();
assert.deepEqual(active().map(a => a.id), [primary.id], 'configured principal remains the only active agent');
assert.equal(rows().length, 2, 'legacy record retained');
assert.equal(rows().find(a=>a.id==='legacy').system_prompt, 'Legacy instruction');
assert.equal(rows().find(a=>a.id===primary.id).name, 'Clara');
assert.ok(rows().find(a=>a.id===primary.id).system_prompt.includes('Preserve this instruction'));
assert.deepEqual(db.prepare('SELECT id, agent_name FROM messages ORDER BY id LIMIT 1').get(),msg);
assert.throws(()=>saveAgentRouting({mode:'automatic'}));
db.prepare('UPDATE agents SET active=1').run();
setSetting('agent_routing',{mode:'automatic',primaryAgentId:null});
seedDefaults();
assert.equal(active().length, 0, 'ambiguous legacy profiles require explicit selection');
assert.deepEqual(getAgentRouting(), {mode:'single',primaryAgentId:null});
assert.equal(initialAgent(getAgentRouting(),active()),undefined);
saveAgentRouting({mode:'single',primaryAgentId:'legacy'});
assert.equal(active().length,1);
assert.equal(initialAgent(getAgentRouting(),active()).id,'legacy');
seedDefaults();
assert.equal(initialAgent(getAgentRouting(),active()).id,'legacy');
assert.equal(rows().length,2);
db.prepare('UPDATE agents SET active=1').run();
assert.equal(initialAgent(getAgentRouting(),active()),undefined,'corrupt multiple active rows fail closed');
console.log('PASS single agent seed, legacy migration, explicit selection, restart idempotency');

const root = mkdtempSync(path.join(os.tmpdir(),'zapflow-single-agent-disk-'));
try {
  const serverDir = path.join(root,'server');
  mkdirSync(serverDir);
  for (const name of ['db.mjs','agent-routing.mjs']) {
    cpSync(fileURLToPath(new URL('../server/'+name,import.meta.url)),path.join(serverDir,name));
  }
  const dbURL=JSON.stringify(pathToFileURL(path.join(serverDir,'db.mjs')).href);
  const routeURL=JSON.stringify(pathToFileURL(path.join(serverDir,'agent-routing.mjs')).href);
  const run = (dir, code) => {
    const r=spawnSync(process.execPath,['--input-type=module','-e',code],{
      env:{...process.env,NODE_ENV:'test',ZAPFLOW_TEST_MEMORY:'0',NODE_OPTIONS:'',ZAPFLOW_DATA_DIR:dir},
      encoding:'utf8'
    });
    assert.equal(r.status,0,r.stderr||r.stdout);
    return JSON.parse(r.stdout);
  };
  for (const explicit of [true,false]) {
    const dir=path.join(root,explicit?'selected':'ambiguous');
    const baseline=run(dir,`
      const {db,setSetting}=await import(${dbURL});
      db.prepare('INSERT INTO agents (id,name,role,niche,system_prompt,tools_json,skills_json,active,created_at) VALUES (?,?,?,?,?,?,?,?,?)').run('legacy_profile','Clara original','closer','geral','Prompt histórico','[]','["legacy-skill"]',1,new Date().toISOString());
      setSetting('agent_routing',${explicit?"{mode:'single',primaryAgentId:'legacy_profile'}":"{mode:'automatic',primaryAgentId:null}"});
      const c=db.prepare('SELECT id FROM contacts LIMIT 1').get();
      db.prepare("INSERT INTO messages (id,contact_id,sender,agent_name,body,created_at) VALUES ('legacy-message',?,'ai','Clara original','Mensagem histórica',?)").run(c.id,new Date().toISOString());
      process.stdout.write(JSON.stringify({messages:db.prepare('SELECT * FROM messages ORDER BY id').all(),profiles:db.prepare('SELECT id,name,role,niche,system_prompt,skills_json FROM agents ORDER BY id').all()}));
    `);
    const check=`
      const {db}=await import(${dbURL});
      const {getAgentRouting}=await import(${routeURL});
      process.stdout.write(JSON.stringify({messages:db.prepare('SELECT * FROM messages ORDER BY id').all(),profiles:db.prepare('SELECT id,name,role,niche,system_prompt,skills_json FROM agents ORDER BY id').all(),active:db.prepare('SELECT id FROM agents WHERE active=1').all().map(a=>a.id),routing:getAgentRouting(),integrity:db.prepare('PRAGMA integrity_check').get().integrity_check}));
    `;
    const migrated=run(dir,check);
    assert.deepEqual(migrated.messages,baseline.messages,'history survives migration');
    assert.deepEqual(migrated.profiles,baseline.profiles,'legacy identities, prompts and skills retained');
    assert.deepEqual(migrated.active,explicit?['legacy_profile']:[]);
    assert.deepEqual(migrated.routing,{mode:'single',primaryAgentId:explicit?'legacy_profile':null});
    assert.equal(migrated.integrity,'ok');
    assert.deepEqual(run(dir,check),migrated,'cold restart is idempotent');
  }
  console.log('PASS disk migration: selected and ambiguous legacy profiles, history, prompt, skills and restart.');
} finally {
  rmSync(root,{recursive:true,force:true});
}

const {naUnidade} = await import('../server/db.mjs');
const {redeDb,ID_UNIDADE_PRINCIPAL,bancoDaUnidade} = await import('../server/rede.mjs');
const company=redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id=?').get(ID_UNIDADE_PRINCIPAL).empresa_id;
const units=['uni_attendant_a','uni_attendant_b'];
for (const unit of units) {
  const now=new Date().toISOString();
  redeDb.prepare('INSERT INTO rede_unidades(id,empresa_id,nome,arquivo,criado_em,atualizado_em) VALUES (?,?,?,?,?,?)').run(unit,company,unit,unit+'.sqlite',now,now);
  bancoDaUnidade(unit);
}
const snapshot = unit => naUnidade(unit,()=>({profiles:rows(),routing:getAgentRouting()}));
const principalBefore=snapshot(ID_UNIDADE_PRINCIPAL), otherBefore=snapshot(units[1]);
naUnidade(units[0],()=>{
  db.prepare('INSERT INTO agents (id,name,role,niche,system_prompt,tools_json,active,created_at) VALUES (?,?,?,?,?,?,0,?)').run('legacy_a','Clara A','sdr','geral','Private instructions A','[]',new Date().toISOString());
  saveAgentRouting({mode:'single',primaryAgentId:'legacy_a'});
  assert.deepEqual(active().map(a=>a.id),['legacy_a']);
  assert.equal(rows().length,2);
});
assert.deepEqual(snapshot(units[1]),otherBefore,'changing one unit does not change another');
assert.deepEqual(snapshot(ID_UNIDADE_PRINCIPAL),principalBefore,'changing the fake unit does not alter the principal');
console.log('PASS isolation: unique attendant selection does not touch the principal or another unit.');
