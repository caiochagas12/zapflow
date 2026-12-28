import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') throw new Error('Use o banco em memória.');
const { db, setSetting } = await import('../server/db.mjs');
const { getAgentRouting, saveAgentRouting } = await import('../server/agent-routing.mjs');
const { processIncomingMessage } = await import('../server/ai.mjs');
const { ligarIaSimulada } = await import('./lib/ia-simulada.mjs');
const ai = ligarIaSimulada();
const contact = db.prepare('SELECT id FROM contacts LIMIT 1').get();
const primary = db.prepare('SELECT * FROM agents WHERE active = 1').get();
db.prepare('INSERT INTO agents (id, name, role, niche, system_prompt, tools_json, active, created_at) VALUES (?,?,?,?,?,?,0,?)')
  .run('legacy_closer', 'Legacy closer', 'closer', 'geral', 'INSTRUÇÃO EXCLUSIVA DO CLOSER', '[]', new Date().toISOString());
const closer = db.prepare('SELECT * FROM agents WHERE id=?').get('legacy_closer');
const reply = (text='quanto custa?') => processIncomingMessage(contact.id, text, { live: true });
assert.equal(getAgentRouting().mode, 'single');
assert.equal((await reply()).agentName, primary.name);
db.prepare('UPDATE agents SET skills_json = ? WHERE id = ?').run(JSON.stringify(['preco']), primary.id);
setSetting('agent_skills_imported', [{ id: 'preco', instructions: 'Responda dúvidas de preço com base no catálogo confirmado.' }]);
const config = saveAgentRouting({ mode: 'single', primaryAgentId: primary.id });
assert.equal((await reply()).agentName, primary.name);
assert.ok(ai.chamadas.at(-1).system.includes(primary.system_prompt));
assert.match(ai.chamadas.at(-1).system, /Skill preco:/);
assert.ok(!ai.chamadas.at(-1).system.includes(closer.system_prompt));
const singleUsage = db.prepare('SELECT agent_id, agent_name FROM ai_usage_events ORDER BY created_at DESC LIMIT 1').get();
assert.equal(singleUsage.agent_id, primary.id);
assert.equal(singleUsage.agent_name, primary.name);
for (const keyword of ['preço', 'valor', 'proposta', 'quanto custa', 'orçamento']) {
  const result = await processIncomingMessage(contact.id, keyword, { live: true });
  assert.equal(result.agentName, primary.name);
  assert.ok(ai.chamadas.at(-1).system.includes(primary.system_prompt));
  assert.match(ai.chamadas.at(-1).system, /Skill preco:/);
  assert.ok(!ai.chamadas.at(-1).system.includes(closer.system_prompt));
}
const persistenceRoot = mkdtempSync(path.join(os.tmpdir(), 'zapflow-agent-routing-'));
try {
  const serverDir = path.join(persistenceRoot, 'server');
  mkdirSync(serverDir, { recursive: true });
  const dbSource = fileURLToPath(new URL('../server/db.mjs', import.meta.url));
  const routingSource = fileURLToPath(new URL('../server/agent-routing.mjs', import.meta.url));
  cpSync(dbSource, path.join(serverDir, 'db.mjs'));
  cpSync(routingSource, path.join(serverDir, 'agent-routing.mjs'));
  const dbUrl = pathToFileURL(path.join(serverDir, 'db.mjs')).href;
  const routingUrl = pathToFileURL(path.join(serverDir, 'agent-routing.mjs')).href;
  const childEnv = { ...process.env, NODE_ENV: 'test', ZAPFLOW_TEST_MEMORY: '0', NODE_OPTIONS: '' };
  const first = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const { db } = await import(${JSON.stringify(dbUrl)});
    const { saveAgentRouting } = await import(${JSON.stringify(routingUrl)});
    const agent = db.prepare('SELECT id FROM agents WHERE active = 1 LIMIT 1').get();
    saveAgentRouting({ mode: 'single', primaryAgentId: agent.id });
  `], { env: childEnv, encoding: 'utf8' });
  assert.equal(first.status, 0, first.stderr || first.stdout);
  const second = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const { getAgentRouting } = await import(${JSON.stringify(routingUrl)});
    process.stdout.write(JSON.stringify(getAgentRouting()));
  `], { env: childEnv, encoding: 'utf8' });
  assert.equal(second.status, 0, second.stderr || second.stdout);
  assert.deepEqual(JSON.parse(second.stdout), { mode: 'single', primaryAgentId: primary.id });
} finally {
  rmSync(persistenceRoot, { recursive: true, force: true });
}
const emptyAi = ligarIaSimulada({ resposta: '' });
const safeFailure = await reply();
assert.equal(safeFailure.replyText, null);
assert.match(safeFailure.aiFailed, /vazia/i);
const failureBody = db.prepare('SELECT body FROM messages WHERE id = ?').get(safeFailure.messageId).body;
assert.doesNotMatch(failureBody, /Pelo que voc|proposta detalhada|call rápida/i);
emptyAi.desligar();
assert.throws(() => saveAgentRouting({ mode: 'invalid' }), /inválido/);
assert.throws(() => saveAgentRouting({ mode: 'single' }), /principal indisponível/);
assert.throws(() => saveAgentRouting({ mode: 'single', primaryAgentId: 'missing' }));
assert.deepEqual(getAgentRouting(), config);
assert.deepEqual(JSON.parse(db.prepare("SELECT value FROM settings WHERE key='agent_routing'").get().value), config);
for (const sql of ['UPDATE agents SET active=0 WHERE id=?', 'DELETE FROM agents WHERE id=?']) {
  db.prepare(sql).run(primary.id);
  const count = ai.chamadas.length;
  const failed = await reply();
  assert.match(failed.aiFailed, /principal indisponível/);
  assert.equal(failed.replyText, null);
  assert.equal(ai.chamadas.length, count);
}
assert.throws(() => saveAgentRouting({ mode: 'automatic' }), /inválido/);
assert.equal((await reply('Olá')).replyText, null, 'deterministic greeting fails closed without principal');
saveAgentRouting({ mode: 'single', primaryAgentId: closer.id });
assert.equal((await reply()).agentName, closer.name);
assert.equal(db.prepare('SELECT COUNT(*) n FROM agents WHERE active=1').get().n,1);
assert.equal((await reply('Olá')).agentName,closer.name);
ai.desligar();
console.log('OK roteamento e persistência');
