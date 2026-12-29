import assert from 'node:assert/strict';
import fs from 'node:fs';
const disk=process.env.ZAPFLOW_TEST_MEMORY==='0';
if(process.env.NODE_ENV!=='test'||(!disk&&process.env.ZAPFLOW_TEST_MEMORY!=='1')||(disk&&(!fs.existsSync('/.dockerenv')||!/^\/tmp\/construtor-retired-eval-[\w-]+$/.test(process.env.ZAPFLOW_DATA_DIR||''))))throw new Error('isolated test only');
process.env.ZAPFLOW_SEED_EXAMPLES='0';
const {db,naUnidade}=await import('../server/db.mjs');
const {FERRAMENTAS_V2,executarFerramentaV2}=await import('../server/mcp-v2.mjs');
const {redeDb,ID_UNIDADE_PRINCIPAL}=await import('../server/rede.mjs');
const {createFinancialEntry}=await import('../server/finance-v3.mjs');
await import('../server/operations-workspace.mjs');
const {fileURLToPath}=await import('node:url');
const {registrarEvento}=await import('../server/rastro.mjs');
const {startTestServer}=await import('./lib/servidor-de-teste.mjs');
const tables=`CREATE TABLE IF NOT EXISTS regras (id TEXT PRIMARY KEY,nome TEXT NOT NULL,ativa INTEGER NOT NULL DEFAULT 1,gatilho_json TEXT NOT NULL,acoes_json TEXT NOT NULL,execucoes INTEGER NOT NULL DEFAULT 0,ultima_em TEXT,criado_em TEXT NOT NULL,atualizado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS regras_execucoes(id TEXT PRIMARY KEY,regra_id TEXT NOT NULL,chave TEXT NOT NULL,cliente_id TEXT,resumo TEXT NOT NULL DEFAULT '',resultado_json TEXT NOT NULL DEFAULT '[]',em TEXT NOT NULL,UNIQUE(regra_id,chave));`;
db.exec(tables);
const baseline=process.argv.includes('--verify-restart');
const contactId='fixture-construtor-retired',ruleId='fixture-retired-rule',timeRule='fixture-retired-time';
const now=new Date().toISOString();
function checkStoredHistory(){return db.prepare("SELECT * FROM regras_execucoes WHERE regra_id=? ORDER BY id").all(ruleId);}
async function verifyUnit(){
if(!baseline){
  db.prepare("INSERT INTO contacts(id,name,phone,stage,niche,deal_value,dossier_json,last_message_at,created_at) VALUES(?,?,?,'novo','geral',0,'{}',?,?)").run(contactId,'Fixture','556600007000',now,now);
  db.prepare("INSERT INTO regras(id,nome,ativa,gatilho_json,acoes_json,execucoes,criado_em,atualizado_em) VALUES(?,?,1,?,?,1,?,?)").run(ruleId,'Fixture antiga',JSON.stringify({tipo:'processo.criado'}),JSON.stringify([{tipo:'atividade',texto:'Fixture nao deve executar'},{tipo:'mensagem',texto:'Fixture nao deve enviar'}]),now,now);
  db.prepare("INSERT INTO regras(id,nome,ativa,gatilho_json,acoes_json,execucoes,criado_em,atualizado_em) VALUES(?,?,1,?,?,0,?,?)").run(timeRule,'Lembrete antigo',JSON.stringify({tipo:'parcela.vencida',dias:0}),JSON.stringify([{tipo:'atividade',texto:'Nao executar lembrete'}]),now,now);
  createFinancialEntry({entry_type:'income',title:'Fixture vencida',amount_cents:1200,contact_id:contactId,due_date:'2020-01-01'});
  db.prepare("INSERT INTO regras_execucoes(id,regra_id,chave,cliente_id,resumo,resultado_json,em) VALUES(?,?,?,?,?,?,?)").run('fixture-historic',ruleId,'historico',contactId,'Historico preservado','[]',now);
}
const previous=checkStoredHistory();
assert.equal(previous.length,1,'historical execution remains');
const definition=db.prepare('SELECT * FROM regras WHERE id=?').get(ruleId);
assert.equal(definition.ativa,1);
const contactBefore=db.prepare('SELECT stage,dossier_json FROM contacts WHERE id=?').get(contactId);
const beforeMessages=db.prepare('SELECT COUNT(*) n FROM messages WHERE contact_id=?').get(contactId).n;
const beforeOrders=db.prepare('SELECT COUNT(*) n FROM orders').get().n;
const financeBefore=db.prepare('SELECT id,amount_cents,paid_cents FROM fin_entries WHERE contact_id=?').all(contactId);assert.equal(financeBefore.length,1);
const event=registrarEvento({clienteId:contactId,entidade:{tipo:'processo',id:'fixture-process'},tipo:'processo.criado',resumo:'Fixture real event'});
await new Promise(r=>setTimeout(r,150));
assert.deepEqual(checkStoredHistory(),previous,'retired active rule must not execute on shared event');
assert.deepEqual(db.prepare('SELECT * FROM regras WHERE id=?').get(ruleId),definition);
assert.deepEqual(db.prepare('SELECT stage,dossier_json FROM contacts WHERE id=?').get(contactId),contactBefore);
assert.equal(db.prepare('SELECT COUNT(*) n FROM messages WHERE contact_id=?').get(contactId).n,beforeMessages);
assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,beforeOrders);
assert.ok(db.prepare('SELECT 1 FROM eventos WHERE id=?').get(event),'shared event preserved');
assert.deepEqual(db.prepare('SELECT id,amount_cents,paid_cents FROM fin_entries WHERE contact_id=?').all(contactId),financeBefore);
assert.equal(db.prepare('SELECT COUNT(*) n FROM regras_execucoes WHERE regra_id=?').get(timeRule).n,0);
}
await verifyUnit();
const extra='unit-fixture-retired';
if(!baseline){const emp=redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id=?').get(ID_UNIDADE_PRINCIPAL).empresa_id;redeDb.prepare('INSERT INTO rede_unidades(id,empresa_id,nome,principal,arquivo,criado_em,atualizado_em) VALUES(?,?,?,0,?,?,?)').run(extra,emp,'Fixture segunda',extra+'.sqlite',now,now);}
await naUnidade(extra,async()=>{db.exec(tables);await verifyUnit();});
assert.ok(!FERRAMENTAS_V2.some(x=>['listar_regras','criar_regra'].includes(x.name)),'legacy tools unavailable');
assert.ok(FERRAMENTAS_V2.some(x=>x.name==='listar_campos'));
await assert.rejects(()=>executarFerramentaV2('listar_regras',{}));
{
  const t=await startTestServer({env:{ZAPFLOW_SEED_EXAMPLES:'0',...(disk?{ZAPFLOW_TEST_MEMORY:'0',ZAPFLOW_DATA_DIR:process.env.ZAPFLOW_DATA_DIR,ZAPFLOW_WA_WORKER:fileURLToPath(new URL('./lib/wa-worker-falso.mjs',import.meta.url))}:{})}});
  try{
    for(const [method,path] of [['GET','/api/construtor/regras'],['POST','/api/construtor/regras'],['PUT','/api/construtor/regras/'+ruleId],['DELETE','/api/construtor/regras/'+ruleId],['GET','/api/construtor/regras/'+ruleId+'/execucoes'],['POST','/api/construtor/regras-rodar']]){
      const r=await t.api(path,{method,...(method==='GET'||method==='DELETE'?{}:{body:{}})});assert.equal(r.status,404,method+' '+path);
    }
    assert.equal((await t.api('/api/calendario')).status,200);
    assert.equal((await t.api('/api/construtor/campos')).status,200);
    if(disk){
      const create=await t.api('/api/whatsapp/numeros',{method:'POST',body:{nome:'Fixture transporte falso',cor:'#123456',provedor:'baileys'}});
      assert.equal(create.status,200,create.text);const id=create.json.numero.id;
      assert.equal((await t.api('/api/whatsapp/numeros/'+id+'/conectar',{method:'POST',body:{}})).status,200);
      const list=async()=> (await t.api('/api/whatsapp/numeros')).json.numeros;
      for(let i=0;i<100&&(await list()).find(x=>x.id===id)?.status!=='connected';i++)await new Promise(r=>setTimeout(r,50));
      assert.equal((await list()).find(x=>x.id===id)?.status,'connected');
      const process=await t.api('/api/processos',{method:'POST',body:{cliente_id:contactId,titulo:'Fixture criada manualmente'}});
      assert.equal(process.status,201,process.text);await new Promise(r=>setTimeout(r,150));
      const sent=await t.api('/api/_teste/wa/'+id,{method:'POST',body:{tipo:'teste_envios'}});assert.equal(sent.json.envios.length,0);
      assert.equal(checkStoredHistory().length,1);assert.equal(db.prepare('SELECT COUNT(*) n FROM regras_execucoes WHERE regra_id=?').get(timeRule).n,0);
      await t.api('/api/whatsapp/numeros/'+id+'/desconectar',{method:'POST',body:{}});
    }
  }finally{t.stop();}
}
console.log('PASS_RETIRED_CONSTRUTOR active stored rule inert, history unchanged, shared event, removed routes and MCP preserved fields'+(baseline?' after restart':''));
