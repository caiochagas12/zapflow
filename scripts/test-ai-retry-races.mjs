import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') throw new Error('Banco isolado obrigatório.');
const { db, uid, setSetting } = await import('../server/db.mjs');
const { retryFailedAiTurn, handleInboundMessage, saveAutoReplyConfig } = await import('../server/inbound.mjs');
const contact = db.prepare('SELECT id, phone FROM contacts LIMIT 1').get();
const now = new Date().toISOString();
db.prepare('INSERT INTO messages (id, contact_id, sender, body, created_at) VALUES (?, ?, \'client\', ?, ?)').run(uid('msg'), contact.id, 'pedido original', now);
const failureId = uid('msg');
db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'ai', 'aviso interno', ?, ?)").run(failureId, contact.id, JSON.stringify({ aiFailed: true, sent: false }), new Date().toISOString());
setSetting('ai_config', { provider: 'gemini', model: 'gemini-flash-latest', apiKey: 'test-key', autoReply: true });
saveAutoReplyConfig({ welcome: { enabled: false }, keywords: [], aiDebounceSec: 0 });
let resolveFetch;
let fetchCalls = 0;
const previousFetch = globalThis.fetch;
globalThis.fetch = async () => {
  fetchCalls += 1;
  if (fetchCalls === 1) return new Promise((resolve) => { resolveFetch = () => resolve({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ candidates: [{ content: { parts: [{ text: 'resposta manual' }] }, finishReason: 'STOP' }] }) }); });
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ candidates: [{ content: { parts: [{ text: 'resposta nova' }] }, finishReason: 'STOP' }] }) };
};
try {
  const first = retryFailedAiTurn(contact.id, failureId, async () => ({ sent: true }));
  const second = await retryFailedAiTurn(contact.id, failureId, async () => ({ sent: true }));
  assert.equal(second.busy, true);
  for (let attempt = 0; attempt < 1000 && !resolveFetch; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(typeof resolveFetch, 'function', 'o primeiro retry chega ao modelo depois de validar a entrada');
  const automatic = handleInboundMessage({ phone: contact.phone, text: 'mensagem nova', send: async () => ({ sent: true }) });
  resolveFetch();
  const result = await first;
  assert.equal(result.stale, true);
  await automatic;
  for (let attempt = 0; attempt < 1000 && fetchCalls < 2; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(fetchCalls, 2, 'a mensagem nova gera seu próprio turno após invalidar o retry manual');
} finally {
  globalThis.fetch = previousFetch;
}
console.log('OK concorrência: uma única tentativa ativa por contato e unidade');
