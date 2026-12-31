import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Parent is a normal isolated EVAL; only its own temporary disk is shared by fresh children.
const phase = process.argv[2];
if (!phase) {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.ZAPFLOW_TEST_MEMORY, '1');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clara-prompt-preserve-'));
  try {
    for (const next of ['seed', 'restart-1', 'restart-2']) {
      const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), next], {
        env: {...process.env, NODE_ENV:'test', ZAPFLOW_TEST_MEMORY:'1', ZAPFLOW_DATA_DIR:root, ZAPFLOW_SEED_EXAMPLES:'0'},
        encoding:'utf8', timeout:15000, windowsHide:true,
      });
      process.stdout.write(child.stdout || '');
      process.stderr.write(child.stderr || '');
      assert.equal(child.status, 0, `prompt persistence phase ${next}`);
    }
    console.log('PASS_CLARA_PROMPT_PRESERVE custom bytes, explicit overrides, legacy migration, defaults, rollback, two restarts, unit isolation.');
  } finally { fs.rmSync(root,{recursive:true,force:true,maxRetries:3}); }
} else {
  assert.equal(process.env.NODE_ENV,'test');
  assert.equal(process.env.ZAPFLOW_TEST_MEMORY,'1');
  assert.equal(path.dirname(path.resolve(process.env.ZAPFLOW_DATA_DIR)),path.resolve(os.tmpdir()));
  assert.match(path.basename(process.env.ZAPFLOW_DATA_DIR), /^clara-prompt-preserve-/);
  // Install the normal network guard before switching only this child's DB mode.
  await import('./lib/test-network-isolation.mjs');
  const {default:net}=await import('node:net');
  const guardedFetch=globalThis.fetch, guardedConnect=net.Socket.prototype.connect;
  assert.throws(()=>guardedFetch('data:text/plain,fixture'),/Acesso externo bloqueado na suite/);
  process.env.ZAPFLOW_TEST_MEMORY='0';
  const { db, naUnidade, seedDefaults } = await import('../server/db.mjs');
  const { redeDb, ID_UNIDADE_PRINCIPAL } = await import('../server/rede.mjs');
  const { createAgentUpdateHandler } = await import('../server/agent-update.mjs');
  assert.equal(globalThis.fetch,guardedFetch);
  assert.equal(net.Socket.prototype.connect,guardedConnect);
  const assertTemporaryDatabase=database=>{
    const file=database.prepare('PRAGMA database_list').all().find(row=>row.name==='main')?.file;
    assert.ok(file,'persistent fixture database required');
    const relative=path.relative(path.resolve(process.env.ZAPFLOW_DATA_DIR),path.resolve(file));
    assert.ok(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep),'database must remain inside fixture root');
  };
  assertTemporaryDatabase(redeDb);
  assertTemporaryDatabase(db);
  console.log('PROMPT_FIXTURE_DISK_ISOLATED '+phase);
  const custom = '  LAB atendimento personalizado.\r\nPreserve este texto.  ';
  const legacy = `ATENDIMENTO OBJETIVO PARA CLIENTES:\nUse o nome comum do produto. Para preço, diga apenas o total em uma frase curta e pergunte se a arte está pronta, por exemplo: “Ficam R$ 24,00 no total. Você já tem a arte pronta?” Se estiver pronta, não repita o preço; mencione formas de pagamento e prazo de entrega só com dados confirmados. Sem esses dados, diga: “Vou confirmar as formas de pagamento e o prazo de entrega para você.” Se não estiver pronta, pergunte: “Você precisa de ajuda para criar a arte?”`;
  const legacyPrefix = '  LAB legado antes.\n\n';
  const legacySuffix = '\r\n\nLAB legado depois.  ';
  const legacyWithCustom = legacyPrefix + legacy + legacySuffix;
  const explicit = 'LAB escolha explícita: ' + legacy;
  const profile = () => db.prepare("SELECT * FROM agents WHERE id='ag_sdr'").get();
  const text = () => profile().system_prompt;
  const assignLegacy = value => db.prepare("UPDATE agents SET system_prompt=? WHERE id='ag_sdr'").run(value);
  const put = body => {
    const res={code:200,body:null,status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
    createAgentUpdateHandler(db)({params:{id:'ag_sdr'},body},res);
    return res;
  };
  const units=['custom','legacy','explicit','empty','default','untouched-empty'].map(x=>'uni_prompt_'+x);
  const unit = (name, fn) => naUnidade('uni_prompt_'+name,()=>{assertTemporaryDatabase(db);return fn();});
  const managed = value => {assert.match(value,/ATENDIMENTO OBJETIVO PARA CLIENTES:/);assert.match(value,/Trate as formas de pagamento e os prazos registrados/);};
  if (phase==='seed') {
    const root=redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id=?').get(ID_UNIDADE_PRINCIPAL);
    for(const id of units)redeDb.prepare("INSERT INTO rede_unidades(id,empresa_id,nome,arquivo,criado_em,atualizado_em) VALUES(?,?,?,?,?,?)").run(id,root.empresa_id,id,id+'.sqlite',new Date().toISOString(),new Date().toISOString());
    naUnidade(ID_UNIDADE_PRINCIPAL,()=>{managed(text());assignLegacy(custom);});
    unit('custom',()=>assignLegacy(custom));
    unit('legacy',()=>assignLegacy(legacyWithCustom));
    unit('explicit',()=>{assert.equal(put({system_prompt:explicit}).code,200);});
    unit('empty',()=>{assert.equal(put({system_prompt:''}).code,200);});
    unit('default',()=>{
      managed(text()); const before=profile();
      db.exec("CREATE TRIGGER prompt_fixture_abort BEFORE UPDATE ON agents BEGIN SELECT RAISE(ABORT,'fixture rollback'); END");
      try { assert.throws(()=>put({system_prompt:'LAB rollback'}),/fixture rollback/); }
      finally { db.exec('DROP TRIGGER prompt_fixture_abort'); }
      assert.deepEqual(profile(),before);
      assert.equal(put({name:'LAB default rename'}).code,200);
      assert.equal(text(),before.system_prompt);
    });
    unit('untouched-empty',()=>assignLegacy(''));
    unit('explicit',()=>{
      const before=profile();
      assert.equal(put({system_prompt:'LAB invalid',skills:[null]}).code,400);
      assert.deepEqual(profile(),before);
      db.exec("CREATE TRIGGER prompt_fixture_abort BEFORE UPDATE ON agents BEGIN SELECT RAISE(ABORT,'fixture rollback'); END");
      try { assert.throws(()=>put({system_prompt:'LAB rollback'}),/fixture rollback/); }
      finally { db.exec('DROP TRIGGER prompt_fixture_abort'); }
      assert.deepEqual(profile(),before);
      assert.equal(put({name:'LAB updated name',system_prompt:null}).code,200);
      assert.equal(text(),explicit);
    });
    // Recreate the historical schema for unmarked rows before a genuine boot migration.
    for(const id of [ID_UNIDADE_PRINCIPAL,...['custom','legacy','untouched-empty'].map(x=>'uni_prompt_'+x)])naUnidade(id,()=>{
      if(db.prepare('PRAGMA table_info(agents)').all().some(c=>c.name==='system_prompt_customized'))
        db.exec('ALTER TABLE agents DROP COLUMN system_prompt_customized');
    });
    console.log('PROMPT_FIXTURE_SEEDED');
  } else {
    // Actual fresh process import and per-unit first open execute the same boot hooks.
    naUnidade(ID_UNIDADE_PRINCIPAL,()=>{assert.equal(text(),custom,'RED_PROMPT_CUSTOM_ROOT_CHANGED');assert.equal(profile().system_prompt_customized,0);});
    unit('custom',()=>{assert.equal(text(),custom,'custom unit bytes changed');assert.equal(profile().system_prompt_customized,0);});
    unit('legacy',()=>{const current=text();managed(current);assert.ok(current.startsWith(legacyPrefix));assert.ok(current.endsWith(legacySuffix));assert.ok(!current.includes(legacy));assert.equal(current.split('ATENDIMENTO OBJETIVO PARA CLIENTES:').length,2);seedDefaults();assert.equal(text(),current);});
    unit('explicit',()=>{assert.equal(text(),explicit,'explicit override must not migrate');assert.equal(profile().system_prompt_customized,1);assert.equal(profile().name,'LAB updated name');});
    unit('empty',()=>{assert.equal(text(),'');assert.equal(profile().system_prompt_customized,1);});
    unit('default',()=>{managed(text());assert.equal(profile().system_prompt_customized,0);assert.equal(profile().name,'LAB default rename');});
    unit('untouched-empty',()=>assert.equal(text(),''));
    for(const id of [ID_UNIDADE_PRINCIPAL,...units])naUnidade(id,()=>{
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    });
    console.log('PROMPT_RESTART_OK '+phase);
  }
}
