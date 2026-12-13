import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') throw new Error('Use o banco em memória.');
const { db, uid, setSetting } = await import('../server/db.mjs');
const { retryFailedAiTurn } = await import('../server/inbound.mjs');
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
} finally {
  globalThis.fetch = previousFetch;
}
console.log('OK recuperação manual sem duplicar mensagem');
