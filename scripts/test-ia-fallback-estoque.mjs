/**
 * Sem chave de IA, a resposta automática de preço não oferece item sem estoque.
 *   NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 node scripts/test-ia-fallback-estoque.mjs
 */
import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 para usar o banco isolado em memória.');
}

const { db, uid, setSetting } = await import('../server/db.mjs');
const { createCatalogProduct } = await import('../server/catalog-v3.mjs');
const { processIncomingMessage } = await import('../server/ai.mjs');

setSetting('ai_config', { provider: 'openai', model: 'gpt-5-mini', apiKey: '', autoReply: true });
db.prepare('DELETE FROM products').run(); // tira os produtos de exemplo
createCatalogProduct({ name: 'Bolo Esgotado', item_type: 'physical', category: 'Doces', price: 90, cost: 30, unit: 'un', stock: 0, min_stock: 1 });
createCatalogProduct({ name: 'Torta Disponível', item_type: 'physical', category: 'Doces', price: 70, cost: 25, unit: 'un', stock: 5, min_stock: 1 });

const contactId = uid('cnt');
db.prepare("INSERT INTO contacts (id, name, phone, created_at) VALUES (?, 'Carla Souza', '5566900000002', ?)").run(contactId, new Date().toISOString());

const out = await processIncomingMessage(contactId, 'qual o preço?');
assert.equal(out?.replyText, null, 'sem LLM nÃ£o envia fallback comercial improvisado');
assert.match(out?.aiFailed || '', /chave|provedor|IA/i);
const failure = db.prepare("SELECT body, meta_json FROM messages WHERE contact_id = ? AND sender = 'ai' ORDER BY rowid DESC LIMIT 1").get(contactId);
assert.match(failure.body, /nenhuma chave de IA configurada/);
assert.equal(JSON.parse(failure.meta_json).sent, false);

console.log('OK: sem chave, atendimento ao vivo falha de forma segura sem oferecer produto.');
