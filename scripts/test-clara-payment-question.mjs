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
setSetting('company_profile', { companyName: 'EVAL', serviceRules: 'Cartao de credito e debito sao aceitos. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.' });

const originalFetch = globalThis.fetch;
const calls = [];
globalThis.fetch = async (_url, init) => {
  const request = JSON.parse(init.body);
  calls.push(request);
  const user = String(request.messages.at(-1)?.content || '');
  const content = 'Sim, aceitamos cart\u00e3o de cr\u00e9dito e d\u00e9bito.';
  return new Response(JSON.stringify({ model: 'qwen3.5:9b', message: { content }, prompt_eval_count: 30, eval_count: 10 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const contactId = uid('cnt');
const phone = '556600000099';
const now = new Date().toISOString();
db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'EVAL consulta de pagamento', ?, 'novo', 'geral', 0, '{}', ?, ?)").run(contactId, phone, now, now);
const sent = [];
async function turn(text, waId, image = false) {
  const options = {
    phone, name: 'EVAL consulta de pagamento', text, waId,
    send: async (message) => (sent.push(message), { sent: true }),
  };
  if (image) {
    options.meta = { imageUrl: `/api/media/${imageName}` };
    options.imageDataUrl = imageDataUrl;
  }
  return handleInboundMessage(options);
}

const { readClaraOrderRuntime } = await import('../server/clara-order-runtime.mjs');
const { paymentChoiceFromText, knownCardAcceptanceReply } = await import('../server/ai-order-checklist.mjs');
const profile = (fact = '') => ({ companyName: 'EVAL', serviceRules: fact + ' CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.' });
const positive = 'Cartão de crédito e débito são aceitos.';
const yes = 'Sim, aceitamos cartão de crédito e débito.';
const unknown = 'Não tenho essa informação confirmada.';
const snapshot = () => Object.fromEntries(['orders','order_lines','fin_entries','stock_movements','products','order_attachments'].map(name => [name,db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()]));
const initial = snapshot();

assert.equal(paymentChoiceFromText('Aceita cartão'), null);
assert.equal(paymentChoiceFromText('Queria saber se aceita cartão'), null);
assert.equal(paymentChoiceFromText('Quanto ficam 10 canecas no PIX'), null);
assert.equal(paymentChoiceFromText('Cartão'), 'cartão');
assert.equal(paymentChoiceFromText('Prefiro pagar no PIX'), 'PIX');
assert.equal(knownCardAcceptanceReply('Aceita cartão de débito?', profile('Aceitamos cartão de crédito.')), unknown);

async function ask(text, id, expected, artId) {
  const count = sent.length;
  const modelBefore = calls.length;
  await turn(text, id);
  assert.equal(sent.length, count+1, 'one customer reply');
  assert.equal(sent.at(-1), expected, text);
  assert.equal(calls.length, modelBefore, 'confirmed or unknown card facts require no model');
  const state = readClaraOrderRuntime(contactId);
  assert.equal(state.quantity, 10);
  assert.equal(state.artwork.messageId, artId);
  assert.equal(state.payment, null, 'an inquiry is not payment selection');
  assert.deepEqual(snapshot(), initial, 'no operational, financial, inventory or attachment mutations');
}

try {
  setSetting('company_profile',profile(positive));
  await turn('Quero 10 canecas personalizadas.', 'p2-start');
  await turn('Segue a arte.', 'p2-art', true);
  const state = readClaraOrderRuntime(contactId);
  assert.equal(state.quantity,10);
  assert.ok(state.artwork?.received);
  assert.equal(state.payment,null);
  assert.equal(sent.at(-1),'Ficam R$ 250,00 no total, ou R$ 245,00 no Pix. Aceitamos cartão de crédito e débito. Para iniciar, pedimos 50% de sinal.');
  const artId=state.artwork.messageId;
  await ask('Aceita cartão?', 'p2-card-question', yes, artId);
  await ask('Aceita cartao', 'p2-card-no-punctuation', yes, artId);
  await ask('Cartao de credito e aceito', 'p2-card-passive', yes, artId);
  await ask('Aceitam pagamento com cartao?', 'p2-card-payment-prefix', yes, artId);

  setSetting('company_profile',profile('Aceitamos Pix e cartões de crédito e débito.'));
  await ask('Aceita cartão?', 'p2-list-pix-card', yes, artId);
  await ask('Aceita debito?', 'p2-debit-inquiry', yes, artId);
  await ask('Aceita credito', 'p2-credit-inquiry', yes, artId);
  setSetting('company_profile',profile('Aceitamos cartões de crédito e débito e PIX.'));
  await ask('Aceita cartão?', 'p2-list-card-pix', yes, artId);
  setSetting('company_profile',profile('Aceitamos Pix e cartões de crédito e débito apenas em compras acima de R$ 100.'));
  await ask('Aceita cartão?', 'p2-list-restricted', unknown, artId);
  setSetting('company_profile',profile('Aceitamos Pix e cartões de crédito e débito. Não aceitamos cartão.'));
  await ask('Aceita cartão?', 'p2-list-conflict', unknown, artId);

  setSetting('company_profile',profile('Não aceitamos cartão.'));
  await ask('Vocês aceitam cartão?', 'p2-card-negative', 'Não aceitamos cartão.', artId);

  setSetting('company_profile',profile());
  await ask('Aceita cartão?', 'p2-unknown', unknown, artId);

  setSetting('company_profile',profile(positive+' Não aceitamos cartão.'));
  await ask('Aceita cartão?', 'p2-conflict', unknown, artId);

  setSetting('company_profile',profile(positive));
  await ask('Quanto ficam 10 canecas no PIX', 'p2-price', 'No PIX, ficam R$ 245,00 no total.', artId);
  await turn('Prefiro pagar no PIX.', 'p2-choice');
  assert.equal(readClaraOrderRuntime(contactId).payment,'PIX');
  assert.equal(readClaraOrderRuntime(contactId).quantity,10);
  assert.equal(readClaraOrderRuntime(contactId).artwork.messageId,artId);
  assert.match(sent.at(-1),/retirar na loja ou receber/);
  await turn('Retirada', 'p2-pickup');
  assert.match(sent.at(-1),/Confirmando: 10 unidades.*pagamento via PIX.*R\$ 245,00.*R\$ 122,50.*24h/);
  assert.deepEqual(snapshot(),initial);
  console.log('OK: card inquiry after actual artwork, punctuation, positive/negative/unknown/conflicting facts, contextual PIX quote and explicit choice; no operational side effects.');
} finally {
  globalThis.fetch=originalFetch;
  fs.rmSync(mediaRoot,{recursive:true,force:true});
}