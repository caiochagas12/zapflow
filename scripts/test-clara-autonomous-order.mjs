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
setSetting('company_profile', { companyName: 'EVAL', serviceRules: 'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1–15 un. 24h; 16–30 un. 48h; 31–100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.' });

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
  assert.match(offSent.at(-1), /retirar na loja ou receber/);
  await off('Retirada', 'default-off-pickup');
  assert.match(offSent.at(-1), /Confirmando: 3 unidades.*24h/);
  const offSummary = db.prepare("SELECT meta_json FROM messages WHERE contact_id=? AND sender='ai' ORDER BY rowid DESC LIMIT 1").get(offStart.contactId);
  assert.equal(JSON.parse(offSummary.meta_json).claraQuote.logistics, 'retirada', 'default-off shares the validated quote, not persistence permission');
  await off('Sim, confirmo.', 'default-off-confirm');
  assert.equal(offSent.at(-1), 'Recebi sua confirmação. A equipe vai conferir e registrar o pedido.', 'repasse não pode declarar pedido registrado');
  assert.deepEqual(snapshot(), beforeOff, 'default-off leaves all business tables unchanged');
  const offHandoff=JSON.parse(db.prepare("SELECT meta_json FROM messages WHERE contact_id=? AND sender='ai' ORDER BY rowid DESC LIMIT 1").get(offStart.contactId).meta_json);
  assert.equal(offHandoff.orderId,undefined,'sem pedido nem referência de pedido');
  assert.ok(db.prepare("SELECT id FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.orderClosingHandoff')=1").get(offStart.contactId));
  setSetting('clara_autonomous_order_enabled', true);
  const cancellationCases = ['Quero cancelar e receber o sinal de volta.', 'Desisti do pedido.', 'Quero reembolso.', 'Pode estornar o sinal?', 'Nao quero mais a caneca.', 'Desisto.', 'Cancele meu pedido.', 'Devolva meu dinheiro.'];
  for (const [index, text] of cancellationCases.entries()) {
    const responses = [];
    const sendTurn = (body, suffix) => handleInboundMessage({ phone: '556600001' + String(40 + index).padStart(3, '0'), name: 'EVAL cancelamento', text: body, waId: 'cancel-review-' + index + '-' + suffix, send: async message => (responses.push(message), { sent: true }) });
    const started = await sendTurn('Quero 10 canecas personalizadas.', 'start');
    const before = snapshot();
    const count = responses.length;
    const modelCalls = calls.length;
    const result = await sendTurn(text, 'cancel');
    assert.equal(result.paused, true, 'cancelamento deve pausar para revisao humana');
    assert.equal(responses.length, count, 'sem resposta automatica sobre cancelamento');
    assert.equal(calls.length, modelCalls, 'sem decisao do modelo');
    assert.ok(db.prepare("SELECT id FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraCancellationReview')=1").get(started.contactId));
    await sendTurn('Sim, confirmo.', 'after-cancel');
    assert.deepEqual(snapshot(), before, 'cancelamento e confirmacao posterior nao alteram tabelas comerciais');
  }
  calls.length = 0;
  db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'client', ?, '{}', ?)").run(uid('msg'), contactId, 'Minha ideia é usar a aquarela original.', now);
  await turn('Quero 10 canecas personalizadas. A ideia é uma ilustração botânica minimalista, com as folhas desenhadas pela minha filha; usar verde sálvia e o nome dela no verso.', 'eval-clara-creative-1');
  await turn('A composição deve deixar espaço em branco e manter as linhas finas; o nome é Lia, em letra manuscrita. Quero que a lembrança pareça feita à mão.', 'eval-clara-creative-2');
  await turn('Segue a arte de referência.', 'eval-clara-art', true);
  await turn('Prefiro pagar no PIX.', 'eval-clara-pix');
  assert.match(sent.at(-1), /retirar na loja ou receber/);
  await turn('Vou retirar na loja.', 'eval-clara-pickup');

  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders WHERE contact_id = ?').get(contactId).n, 0, 'não cria pedido antes de confirmação explícita do resumo');
  assert.doesNotMatch(sent.at(-1), /verde sálvia|Instruções recebidas/,'briefing bruto não deve ser enviado ao cliente');
  const quoteMetadata=JSON.parse(db.prepare("SELECT meta_json FROM messages WHERE contact_id=? AND sender='ai' ORDER BY rowid DESC LIMIT 1").get(contactId).meta_json).claraQuote;
  assert.match(quoteMetadata.briefing,/verde sálvia/,'briefing original retido internamente antes do aceite');
  await turn('Não, quero 12 canecas.', 'eval-clara-change');
  assert.match(sent.at(-1), /12 unidades.*295,00/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders WHERE contact_id=?').get(contactId).n, 0);
  await turn('Na verdade, quero 10 canecas.', 'eval-clara-final');
  const confirmation = sent.at(-1);
  assert.match(confirmation, /Confirmando: 10 unidades de Caneca personalizada/);
  assert.match(confirmation, /R\$ 245,00/);

  await turn('Sim, confirmo.', 'eval-clara-confirm');
  assert.equal(sent.at(-1), 'Pedido confirmado. Vou passar para a equipe continuar.');
  const orders = db.prepare('SELECT * FROM orders WHERE contact_id = ?').all(contactId);
  assert.equal(orders.length, 1, 'uma confirmação cria exatamente um pedido');
  const order = orders[0];
  assert.equal(order.product_id, product.id);
  assert.equal(order.quantity, 10);
  assert.equal(order.deposit_required_cents, 12250);
  assert.equal(order.logistics_state, 'retirada');
  assert.match(confirmation, /Prazo mínimo: 24h após pagamento do sinal/);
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

  const beforeCancel = snapshot();
  const sentBeforeCancel = sent.length;
  const resultCancel = await turn('Quero cancelar meu pedido e receber meu sinal de volta.', 'confirmed-cancel-review');
  assert.equal(resultCancel.cancellationReview, true);
  assert.deepEqual(snapshot(), beforeCancel, 'pedido confirmado e financeiro ficam intactos');
  assert.equal(sent.length, sentBeforeCancel, 'sem decisao automatica sobre reembolso');
  assert.ok(db.prepare("SELECT id FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraCancellationReview')=1").get(contactId));
  assert.equal(calls.length, 0);

  const otherPhone = '556600000098';
  const other = (text, waId, image = false) => handleInboundMessage({
    phone: otherPhone, name: 'EVAL falha de anexo', text, waId,
    ...(image ? { meta: { imageUrl: '/api/media/' + imageName }, imageDataUrl } : {}),
    send: async message => { sent.push(message); return { sent: true }; },
  });
  const second = await other('Quero 2 canecas personalizadas.', 'other-start');
  await other('Arte do segundo pedido.', 'other-image', true);
  await other('PIX', 'other-payment');
  await other('Retirada', 'other-pickup');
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
  await third('Retirada', 'unsent-pickup');
  assert.ok(db.prepare("SELECT id FROM messages WHERE contact_id=? AND body LIKE 'Confirmando:%' AND json_extract(meta_json,'$.sent')=0").get(unsent.contactId));
  await third('Sim', 'unsent-confirm');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders WHERE contact_id=?').get(unsent.contactId).n, 0);

  const changed = async (text, waId, image = false) => handleInboundMessage({
    phone: '556600000095', name: 'EVAL preço alterado', text, waId,
    ...(image ? { meta: { imageUrl: '/api/media/' + imageName }, imageDataUrl } : {}),
    send: async message => (sent.push(message), { sent: true }),
  });
  const changedStart = await changed('Quero 3 canecas personalizadas.', 'changed-start');
  await changed('Segue arte.', 'changed-image', true);
  await changed('PIX', 'changed-pix');
  await changed('Retirada', 'changed-pickup');
  assert.match(sent.at(-1), /Confirmando:/);
  db.prepare('UPDATE products SET price=28 WHERE id=?').run(product.id);
  const changedBefore = snapshot();
  const changedSent = sent.length;
  await changed('Sim, confirmo.', 'changed-confirm');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders WHERE contact_id=?').get(changedStart.contactId).n, 0, 'preço alterado após resumo deve impedir pedido');
  assert.deepEqual(snapshot(), changedBefore, 'nenhuma escrita operacional com preço vencido');
  assert.equal(sent.length, changedSent, 'não envia sucesso falso');
  assert.ok(db.prepare("SELECT id FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.orderCreationFailed')=1").get(changedStart.contactId), 'encaminha falha para revisão');
  assert.ok(db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(changedStart.contactId).ai_paused_until, 'caso vencido pausado para revisão');

  let seq = 0;
  async function scenario(quantity, choice, change = null, extra = null) {
    const n = ++seq;
    const phone = '556600000' + String(80 + n).padStart(3, '0');
    const responses = [];
    const sendTurn = (text, suffix, image = false) => handleInboundMessage({
      phone, name: 'EVAL canecas ' + n, text, waId: 'strict-' + n + '-' + suffix,
      ...(image ? { meta: { imageUrl: '/api/media/' + imageName }, imageDataUrl } : {}),
      send: async message => (responses.push(message), { sent: true }),
    });
    const start = await sendTurn('Quero ' + quantity + ' canecas personalizadas.', 'start');
    if (extra) await sendTurn(extra, 'extra');
    await sendTurn('Segue a arte.', 'art', true);
    await sendTurn('PIX', 'payment');
    const beforeLogistics = responses.length;
    const logisticsResult = choice ? await sendTurn(choice, 'logistics') : null;
    const logisticsResponses = responses.length-beforeLogistics;
    const quoteText = responses.at(-1);
    if (change) change();
    const before = snapshot();
    await sendTurn('Sim, confirmo.', 'confirm');
    return { id: start.contactId, quoteText, before, after: snapshot(), responses, logisticsResponses, logisticsResult };
  }
  const countOrders = id => db.prepare('SELECT COUNT(*) n FROM orders WHERE contact_id=?').get(id).n;
  const noChoice = await scenario(2, null);
  assert.match(noChoice.quoteText, /retirar na loja ou receber/);
  assert.equal(countOrders(noChoice.id), 0);
  assert.deepEqual(noChoice.after, noChoice.before);
  const delivery = await scenario(2, 'Entrega');
  assert.equal(delivery.logisticsResponses,0);
  assert.equal(delivery.logisticsResult.paused,true);
  assert.ok(db.prepare("SELECT id FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraReview')=1").get(delivery.id));
  assert.equal(countOrders(delivery.id), 0);
  assert.ok(db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(delivery.id).ai_paused_until);
  const urgent = await scenario(20, 'Retirada', null, 'Preciso para amanhã.');
  assert.equal(countOrders(urgent.id), 0);
  assert.equal(urgent.logisticsResponses,0);
  assert.equal(urgent.logisticsResult.paused,true);
  assert.ok(db.prepare("SELECT id FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraReview')=1").get(urgent.id));
  const tooMany = await scenario(101, 'Retirada');
  assert.equal(tooMany.logisticsResponses,0);
  assert.equal(tooMany.logisticsResult.paused,true);
  assert.ok(db.prepare("SELECT id FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraReview')=1").get(tooMany.id));
  assert.equal(countOrders(tooMany.id), 0);
  const inactive = await scenario(2, 'Retirada', () => db.prepare('UPDATE products SET active=0 WHERE id=?').run(product.id));
  assert.match(inactive.quoteText, /Confirmando:/);
  assert.equal(countOrders(inactive.id), 0);
  assert.deepEqual(inactive.after, inactive.before);
  assert.ok(db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(inactive.id).ai_paused_until);
  db.prepare('UPDATE products SET active=1 WHERE id=?').run(product.id);
  const rule = {companyName:'EVAL',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1–15 un. 24h; 16–30 un. 48h; 31–100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'};
  const changedDiscount = await scenario(2,'Retirada',()=>setSetting('company_profile',{...rule,serviceRules:rule.serviceRules.replace('R$ 5,00','R$ 2,00')}));
  assert.equal(countOrders(changedDiscount.id),0);
  assert.deepEqual(changedDiscount.after,changedDiscount.before);
  setSetting('company_profile',rule);
  const changedLead = await scenario(2,'Retirada',()=>setSetting('company_profile',{...rule,serviceRules:rule.serviceRules.replace('24h','36h')}));
  assert.equal(countOrders(changedLead.id),0);
  assert.deepEqual(changedLead.after,changedLead.before);
  setSetting('company_profile',rule);
  db.prepare("UPDATE products SET item_type='physical',track_stock=1,stock=3,reserved_stock=0 WHERE id=?").run(product.id);
  const stockChanged = await scenario(2,'Retirada',()=>db.prepare('UPDATE products SET stock=1 WHERE id=?').run(product.id));
  assert.match(stockChanged.quoteText,/Confirmando:/);
  assert.equal(countOrders(stockChanged.id),0);
  assert.deepEqual(stockChanged.after,stockChanged.before);
  db.prepare('UPDATE products SET stock=5 WHERE id=?').run(product.id);
  const stockOk = await scenario(2,'Retirada');
  assert.equal(countOrders(stockOk.id),1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM fin_entries WHERE contact_id=?').get(stockOk.id).n,1);
  assert.equal(db.prepare('SELECT reserved_stock FROM products WHERE id=?').get(product.id).reserved_stock, 2);
  assert.equal(db.prepare('SELECT stock FROM products WHERE id=?').get(product.id).stock, 5);
  console.log('PASS: retirada explicita, entrega/quantidade fora de regra e preço, desconto, prazo, produto e estoque alterados bloqueiam criação.');


} finally {
  globalThis.fetch = originalFetch;
  fs.rmSync(mediaRoot, { recursive: true, force: true });
}

console.log('OK: pedido criado após confirmação, notas criativas preservadas e idempotência.');
