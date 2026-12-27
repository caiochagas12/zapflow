import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') throw new Error('Use o banco em memória.');
const { db, uid, setSetting } = await import('../server/db.mjs');
const { retryFailedAiTurn, recoverDueAiTurns } = await import('../server/inbound.mjs');
const { processIncomingMessage } = await import('../server/ai.mjs');
const contact = db.prepare('SELECT id FROM contacts LIMIT 1').get();
const now = new Date().toISOString();
const clientId = uid('msg');
db.prepare('INSERT INTO messages (id, contact_id, sender, body, created_at) VALUES (?, ?, \'client\', ?, ?)').run(clientId, contact.id, 'preciso de ajuda', now);
const failureId = uid('msg');
db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'ai', 'aviso interno', ?, ?)").run(failureId, contact.id, JSON.stringify({ aiFailed: true, sent: false }), new Date().toISOString());
setSetting('ai_config', { provider: 'gemini', model: 'gemini-flash-latest', apiKey: 'test-key', autoReply: true });
const previousFetch = globalThis.fetch;
globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ candidates: [{ content: { parts: [{ text: 'resposta recuperada' }] }, finishReason: 'STOP' }] }) });
try {
  const sent = [];
  const recovered = await retryFailedAiTurn(contact.id, failureId, async (text) => { sent.push(text); return { sent: true, waId: 'retry-test' }; });
  assert.equal(recovered.ok, true);
  assert.deepEqual(sent, ['resposta recuperada']);
  assert.equal(JSON.parse(db.prepare('SELECT meta_json FROM messages WHERE id = ?').get(failureId).meta_json).retryResolved, true);
  const reused = await retryFailedAiTurn(contact.id, failureId, async () => ({ sent: true }));
  assert.equal(reused.ok, false);
  const ambiguousClient = uid('msg');
  db.prepare('INSERT INTO messages (id, contact_id, sender, body, created_at) VALUES (?, ?, \'client\', ?, ?)').run(ambiguousClient, contact.id, 'segunda tentativa', new Date().toISOString());
  const ambiguousFailure = uid('msg');
  db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'ai', 'aviso interno', ?, ?)").run(ambiguousFailure, contact.id, JSON.stringify({ aiFailed: true, sent: false }), new Date().toISOString());
  const uncertain = await retryFailedAiTurn(contact.id, ambiguousFailure, async () => { throw new Error('socket fechado após envio'); });
  assert.equal(uncertain.ambiguous, true);
  const blocked = await retryFailedAiTurn(contact.id, ambiguousFailure, async () => ({ sent: true }));
  assert.equal(blocked.ambiguous, true);
  const insert = db.prepare('INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const add = (sender, body, meta = {}) => {
    const id = uid('msg');
    insert.run(id, contact.id, sender, body, JSON.stringify(meta), new Date().toISOString());
    return id;
  };
  const forbidSend = async () => assert.fail('Simulação não deve enviar pelo WhatsApp');
  add('client', 'Quanto custa uma caneca?', { simulated: true });
  const first = add('ai', 'falha 1', { aiFailed: true });
  const second = add('ai', 'falha 2', { aiFailed: true });
  assert.equal((await retryFailedAiTurn(contact.id, first, forbidSend)).simulated, true);
  assert.equal((await retryFailedAiTurn(contact.id, second, forbidSend)).waiting, true);
  add('client', 'Quanto custa uma caneca?', { simulated: true });
  setSetting('ai_config', { provider: 'ollama', model: 'qwen3.5:9b', autoReply: true });
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  const outage = await processIncomingMessage(contact.id, 'Quanto custa uma caneca?');
  const metadata = () => JSON.parse(db.prepare('SELECT meta_json FROM messages WHERE id = ?').get(outage.messageId).meta_json);
  assert.equal(outage.replyText, null);
  assert.ok(metadata().retryAt > Date.now(), 'a própria falha de geração agenda a recuperação');
  let generations = 0;
  globalThis.fetch = async () => {
    generations++;
    return new Response(JSON.stringify({ message: { content: 'Resposta após o retorno do Ollama.' }, done: true }));
  };
  await recoverDueAiTurns(forbidSend);
  assert.equal(generations, 0);
  const realNow = Date.now;
  Date.now = () => realNow() + 20_000;
  try {
    await recoverDueAiTurns(forbidSend);
    await recoverDueAiTurns(forbidSend);
  } finally {
    Date.now = realNow;
  }
  assert.equal(metadata().retryResolved, true);
  assert.equal(generations, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages WHERE contact_id = ? AND body = ?')
    .get(contact.id, 'Resposta após o retorno do Ollama.').n, 1);
  add('client', 'Quanto custa uma caneca?', { simulated: true });
  const pending = add('ai', 'falha', { aiFailed: true });
  add('client', 'Qual a capital da Austrália?', { simulated: true });
  assert.equal((await retryFailedAiTurn(contact.id, pending, forbidSend)).scopeReview, true);
} finally {
  globalThis.fetch = previousFetch;
}
console.log('OK recuperação manual sem duplicar mensagem');
