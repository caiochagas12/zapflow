import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 para usar o banco isolado em memória.');
}

const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zapflow-clara-order-eval-'));
process.env.ZAPFLOW_TESTE_PASTA_WA = mediaRoot;
const { db, setSetting, uid, unidadeAtualId } = await import('../server/db.mjs');
const { createCatalogProduct } = await import('../server/catalog-v3.mjs');
const { handleInboundMessage } = await import('../server/inbound.mjs');
const { pastaDeMidia } = await import('../server/media-storage.mjs');
await import('../server/kanban.mjs');
await import('../server/operations-workspace.mjs');

const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPUlEQVR4nO3NAQkAAAwDoPUvvbU4HLSA6YFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUTyPxkx2OsrwSn2FgAAAABJRU5ErkJggg==';
const imageDataUrl = `data:image/png;base64,${pngBase64}`;
const imageName = 'img_clara_order_eval.png';
const imageFolder = pastaDeMidia(unidadeAtualId());
fs.mkdirSync(imageFolder, { recursive: true });
fs.writeFileSync(path.join(imageFolder, imageName), Buffer.from(pngBase64, 'base64'));

const product = createCatalogProduct({ name: 'Caneca personalizada', price: 25, unit: 'un', item_type: 'service', category: 'Personalizados', track_stock: false });
assert.ok(product?.id);
setSetting('ai_config', { provider: 'ollama', model: 'qwen3.5:9b', baseUrl: 'http://127.0.0.1:11434', autoReply: true });
setSetting('agent_routing', { mode: 'single', primaryAgentId: 'ag_sdr' });
setSetting('auto_reply_rules', { aiDebounceSec: 0 });
setSetting('company_profile', { companyName: 'EVAL', serviceRules: 'CANECAS: checklist: quantidade, arte, pagamento. Desconto via PIX: R$ 5,00 por pedido.' });

const originalFetch = globalThis.fetch;
const calls = [];
globalThis.fetch = async (_url, init) => {
  const request = JSON.parse(init.body);
  calls.push(request);
  const user = String(request.messages.at(-1)?.content || '');
  const content = /qual forma de pagamento/i.test(user) || /arte recebida/i.test(user)
    ? 'Qual forma de pagamento você prefere?'
    : 'Entendi o processo criativo e vou registrar todos os detalhes no pedido.';
  return new Response(JSON.stringify({ model: 'qwen3.5:9b', message: { content }, prompt_eval_count: 30, eval_count: 10 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const contactId = uid('cnt');
const phone = '556600000099';
const now = new Date().toISOString();
db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'EVAL Clara pedido autônomo', ?, 'novo', 'geral', 0, '{}', ?, ?)").run(contactId, phone, now, now);
const sent = [];
async function turn(text, waId, image = false) {
  const options = {
    phone, name: 'EVAL Clara pedido autônomo', text, waId,
    send: async (message) => (sent.push(message), { sent: true }),
  };
  if (image) {
    options.meta = { imageUrl: `/api/media/${imageName}` };
    options.imageDataUrl = imageDataUrl;
  }
  return handleInboundMessage(options);
}

try {
  const offSent = [];
  const off = (text, waId, image = false) => handleInboundMessage({
    phone: '556600000096', name: 'EVAL default-off', text, waId,
    ...(image ? { meta: { imageUrl: '/api/media/' + imageName }, imageDataUrl } : {}),
    send: async message => (offSent.push(message), { sent: true }),
  });
  const snapshot = () => Object.fromEntries(['orders', 'order_lines', 'fin_entries', 'stock_movements', 'products', 'order_attachments'].map(name => [name, db.prepare('SELECT * FROM ' + name + ' ORDER BY rowid').all()]));
  const beforeOff = snapshot();
  const offStart = await off('Quero 3 canecas personalizadas.', 'default-off-start');
  await off('Segue a arte.', 'default-off-art', true);
  await off('PIX', 'default-off-payment');
  assert.match(offSent.at(-1), /Confirmando: 3 unidades/);
  const offSummary = db.prepare("SELECT meta_json FROM messages WHERE contact_id=? AND sender='ai' ORDER BY rowid DESC LIMIT 1").get(offStart.contactId);
  assert.equal(JSON.parse(offSummary.meta_json).claraQuote, undefined, 'default-off cannot prepare an operational quote');
  await off('Sim, confirmo.', 'default-off-confirm');
  assert.equal(offSent.at(-1), 'Pedido confirmado. Vou passar para a equipe continuar.');
  assert.deepEqual(snapshot(), beforeOff, 'default-off leaves all business tables unchanged');
  assert.ok(db.prepare("SELECT id FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.orderClosingHandoff')=1").get(offStart.contactId));
  setSetting('clara_autonomous_order_enabled', true);
  calls.length = 0;
  db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'client', ?, '{}', ?)").run(uid('msg'), contactId, 'Minha ideia é usar a aquarela original.', now);
  await turn('Quero 10 canecas personalizadas. A ideia é uma ilustração botânica minimalista, com as folhas desenhadas pela minha filha; usar verde sálvia e o nome dela no verso.', 'eval-clara-creative-1');
  await turn('A composição deve deixar espaço em branco e manter as linhas finas; o nome é Lia, em letra manuscrita. Quero que a lembrança pareça feita à mão.', 'eval-clara-creative-2');
  await turn('Segue a arte de referência.', 'eval-clara-art', true);
  await turn('Prefiro pagar no PIX.', 'eval-clara-pix');

  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders WHERE contact_id = ?').get(contactId).n, 0, 'não cria pedido antes de confirmação explícita do resumo');
  assert.match(sent.at(-1), /verde sálvia/);
  await turn('Não, quero 12 canecas.', 'eval-clara-change');
  assert.match(sent.at(-1), /12 unidades.*295,00/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders WHERE contact_id=?').get(contactId).n, 0);
  await turn('Na verdade, quero 10 canecas.', 'eval-clara-final');
  const confirmation = sent.at(-1);
  assert.match(confirmation, /Confirmando: 10 unidades de Caneca personalizada/);
  assert.match(confirmation, /R\$ 245,00/);

  db.prepare('UPDATE products SET price=50 WHERE id=?').run(product.id);
  await turn('Sim, confirmo.', 'eval-clara-confirm');
  assert.equal(sent.at(-1), 'Pedido confirmado. Vou passar para a equipe continuar.');
  const orders = db.prepare('SELECT * FROM orders WHERE contact_id = ?').all(contactId);
  assert.equal(orders.length, 1, 'uma confirmação cria exatamente um pedido');
  const order = orders[0];
  assert.equal(order.product_id, product.id);
  assert.equal(order.quantity, 10);
  assert.equal(order.deposit_required_cents, 12250);
  const entries = db.prepare('SELECT amount_cents, status FROM fin_entries WHERE order_id=?').all(order.id);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].amount_cents, 24500);
  assert.equal(entries[0].status, 'pending');
  const line = db.prepare('SELECT * FROM order_lines WHERE order_id=?').get(order.id);
  assert.equal(line.unit_price_cents, 2500);
  assert.equal(line.ordered_qty, 10);
  assert.equal(db.prepare('SELECT size_bytes FROM order_attachments WHERE order_line_id=?').get(line.id).size_bytes, Buffer.from(pngBase64, 'base64').length);
  assert.equal(Math.round(order.total_amount * 100), 24500, 'valor operacional equivale ao total líquido confirmado');
  for (const phrase of ['ilustração botânica minimalista', 'desenhadas pela minha filha', 'verde sálvia', 'nome dela no verso', 'espaço em branco', 'linhas finas', 'Lia', 'letra manuscrita', 'feita à mão']) {
    assert.ok(order.notes.includes(phrase), `notas preservam instrução criativa: ${phrase}`);
  }
  assert.ok(order.notes.includes(confirmation), 'pedido preserva o resumo exato confirmado pelo cliente');
  assert.ok(order.notes.includes('Minha ideia é usar a aquarela original.'));
  await turn('Sim, confirmo.', 'eval-clara-confirm-replay');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders WHERE contact_id = ?').get(contactId).n, 1, 'repetir confirmação não duplica o pedido');
  assert.equal(calls.length, 0, 'fluxo de checklist e resumo determinístico não depende de resposta inventada do modelo');

  const otherPhone = '556600000098';
  const other = (text, waId, image = false) => handleInboundMessage({
    phone: otherPhone, name: 'EVAL falha de anexo', text, waId,
    ...(image ? { meta: { imageUrl: '/api/media/' + imageName }, imageDataUrl } : {}),
    send: async message => { sent.push(message); return { sent: true }; },
  });
  const second = await other('Quero 2 canecas personalizadas.', 'other-start');
  await other('Arte do segundo pedido.', 'other-image', true);
  await other('PIX', 'other-payment');
  assert.match(sent.at(-1), /Confirmando:/);
  const before = sent.length;
  db.exec("CREATE TRIGGER reject_attachment BEFORE INSERT ON order_attachments BEGIN SELECT RAISE(ABORT, 'EVAL rollback'); END");
  await other('Confirmo', 'other-confirm');
  assert.equal(sent.length, before, 'não envia sucesso após falha de gravação');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders WHERE contact_id=?').get(second.contactId).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM fin_entries WHERE contact_id=?').get(second.contactId).n, 0);
  assert.ok(db.prepare("SELECT id FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.orderCreationFailed')=1").get(second.contactId));
  db.exec('DROP TRIGGER reject_attachment');
  const third = async (text, waId, image = false) => handleInboundMessage({
    phone: '556600000097', name: 'EVAL resumo não entregue', text, waId,
    ...(image ? { meta: { imageUrl: '/api/media/' + imageName }, imageDataUrl } : {}),
    send: async message => ({ sent: !message.startsWith('Confirmando:') }),
  });
  const unsent = await third('Quero 3 canecas.', 'unsent-start');
  await third('Segue arte.', 'unsent-image', true);
  await third('PIX', 'unsent-pix');
  assert.ok(db.prepare("SELECT id FROM messages WHERE contact_id=? AND body LIKE 'Confirmando:%' AND json_extract(meta_json,'$.sent')=0").get(unsent.contactId));
  await third('Sim', 'unsent-confirm');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders WHERE contact_id=?').get(unsent.contactId).n, 0);
} finally {
  globalThis.fetch = originalFetch;
  fs.rmSync(mediaRoot, { recursive: true, force: true });
}

console.log('OK: pedido criado após confirmação, notas criativas preservadas e idempotência.');
