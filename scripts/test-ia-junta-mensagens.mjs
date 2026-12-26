/**
 * Três mensagens seguidas do cliente geram uma resposta só da IA (depois que ele para de mandar).
 *   NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 node scripts/test-ia-junta-mensagens.mjs
 */
import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 para usar o banco isolado em memória.');
}

const { db, setSetting } = await import('../server/db.mjs');
const { handleInboundMessage, saveAutoReplyConfig } = await import('../server/inbound.mjs');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// IA simulada (nada sai da máquina).
const { ligarIaSimulada } = await import('./lib/ia-simulada.mjs');
const ia = ligarIaSimulada();
saveAutoReplyConfig({ aiDebounceSec: 0.3, welcome: { enabled: false }, keywords: [] });

const respostasIa = [];
const send = async (t) => (respostasIa.push(t), { sent: true });
const waitFor = async (predicate, label, timeoutMs = 20_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) await wait(20);
  assert.ok(predicate(), `${label} dentro de ${timeoutMs}ms`);
};
const phone = '5566900000060';
for (const text of ['oi', 'tudo bem?', 'quero saber o preço da caneca']) {
  await handleInboundMessage({ phone, name: 'Iris', text, send });
  await wait(50);
}
await waitFor(() => respostasIa.length > 0, 'resposta agrupada da IA');

const contact = db.prepare('SELECT id FROM contacts WHERE phone = ?').get(phone);
const salvas = db.prepare("SELECT COUNT(*) AS c FROM messages WHERE contact_id = ? AND sender = 'ai'").get(contact.id).c;
assert.equal(respostasIa.length, 1, 'uma resposta enviada para as três mensagens');
assert.equal(salvas, 1, 'uma resposta da IA salva na conversa');
assert.equal(ia.chamadas.length, 1, 'a IA foi chamada uma vez só');
const ultima = ia.chamadas[0].messages.at(-1);
assert.equal(ultima.role, 'user', 'a conversa enviada ao Claude termina com o cliente');
assert.match(ultima.content, /oi[\s\S]*tudo bem\?[\s\S]*preço da caneca/, 'a IA recebeu as três mensagens juntas');

// Com 0, volta ao comportamento antigo: cada mensagem tem resposta.
saveAutoReplyConfig({ aiDebounceSec: 0 });
await handleInboundMessage({ phone, name: 'Iris', text: 'e para amanhã?', send });
await waitFor(() => respostasIa.length > 1, 'resposta imediata sem debounce');
assert.equal(respostasIa.length, 2);

console.log('✅ IA junta mensagens seguidas.');
