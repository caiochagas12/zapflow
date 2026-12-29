import assert from 'node:assert/strict';
import { db, setSetting, uid } from '../server/db.mjs';
import { createCatalogProduct } from '../server/catalog-v3.mjs';
import { scheduleChecklistFollowup } from '../server/inbound.mjs';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 para usar o banco isolado em memória.');
}

setSetting('company_profile', { serviceRules: 'CANECAS: checklist: quantidade, pagamento, arte.' });
const product = createCatalogProduct({ name: 'Caneca personalizada', price: 25, unit: 'un', item_type: 'service', category: 'Personalizados', track_stock: false });
assert.ok(product?.id);
const now = new Date().toISOString();

function makeConversation(phone, simulated = false) {
  const contactId = uid('cnt');
  db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, ?, ?, 'novo', 'geral', 0, '{}', ?, ?)")
    .run(contactId, 'EVAL follow-up', phone, now, now);
  const add = (sender, body, meta = {}) => db.prepare('INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(uid('msg'), contactId, sender, body, JSON.stringify(meta), new Date().toISOString());
  add('client', 'Quero fazer um orçamento de canecas.', { simulated });
  add('client', 'Foto enviada', { imageUrl: '/api/media/eval.png', simulated });
  add('ai', 'Recebi a arte, obrigado.');
  return { contactId, add };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const successful = makeConversation('556600000101');
const sent = [];
scheduleChecklistFollowup(successful.contactId, async (text) => (sent.push(text), { sent: true }));
scheduleChecklistFollowup(successful.contactId, async (text) => (sent.push(text), { sent: true }));

const newMessage = makeConversation('556600000102');
scheduleChecklistFollowup(newMessage.contactId, async () => ({ sent: true }));
newMessage.add('client', 'Preciso de 20 canecas.');

const paused = makeConversation('556600000103');
scheduleChecklistFollowup(paused.contactId, async () => ({ sent: true }));
db.prepare('UPDATE contacts SET ai_paused_until = ? WHERE id = ?').run('9999-12-31T23:59:59.999Z', paused.contactId);

const simulated = makeConversation('556600000104', true);
let simulatedTransportCalls = 0;
scheduleChecklistFollowup(simulated.contactId, async () => (simulatedTransportCalls += 1, { sent: true }), { simulated: true });

const alreadyAsked = makeConversation('556600000105', true);
alreadyAsked.add('ai', 'Recebi a arte, obrigado. Qual quantidade você precisa?');
scheduleChecklistFollowup(alreadyAsked.contactId, async () => {}, { simulated: true });
await sleep(12_150);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM messages WHERE contact_id = ? AND json_extract(meta_json, '$.checklistFollowup') = 1").get(alreadyAsked.contactId).n, 0, 'não repete pergunta da confirmação');
const followup = db.prepare("SELECT body, meta_json FROM messages WHERE contact_id = ? AND sender = 'ai' AND json_extract(meta_json, '$.checklistFollowup') = 1").all(successful.contactId);
assert.equal(followup.length, 1, 'o mesmo follow-up agendado duas vezes gera uma pergunta');
assert.equal(followup[0].body, 'Qual quantidade você precisa?', 'foto e pedido de orçamento sem quantidade perguntam o primeiro campo faltante');
assert.deepEqual(sent, ['Qual quantidade você precisa?'], 'WhatsApp recebe uma pergunta após 12 segundos de silêncio');
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM messages WHERE contact_id = ? AND sender = 'ai' AND json_extract(meta_json, '$.checklistFollowup') = 1").get(newMessage.contactId).n, 0, 'mensagem nova cancela a pergunta obsoleta');
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM messages WHERE contact_id = ? AND sender = 'ai' AND json_extract(meta_json, '$.checklistFollowup') = 1").get(paused.contactId).n, 0, 'pausa/intervenção humana cancela o follow-up');
const simulatedMessage = db.prepare("SELECT body, meta_json FROM messages WHERE contact_id = ? AND sender = 'ai' AND json_extract(meta_json, '$.checklistFollowup') = 1").get(simulated.contactId);
assert.equal(simulatedMessage?.body, 'Qual quantidade você precisa?', 'simulação persiste a pergunta no histórico');
assert.equal(JSON.parse(simulatedMessage.meta_json).simulated, true);
assert.equal(simulatedTransportCalls, 0, 'simulação nunca chama transporte real');
const { processIncomingMessage } = await import('../server/ai.mjs');
simulated.add('client', '30', { simulated: true });
const quantityReply = await processIncomingMessage(simulated.contactId, '30');
assert.equal(quantityReply?.replyText, 'Ficam R$ 750,00 no total. Qual forma de pagamento você prefere?', 'resposta curta preserva a arte recebida e avança para pagamento');
for (let index = 0; index < 30; index++) simulated.add('human', 'Nota de acompanhamento sem dados do pedido.', { simulated: true });
simulated.add('client', 'No PIX', { simulated: true });
const paymentReply = await processIncomingMessage(simulated.contactId, 'No PIX');
assert.match(paymentReply?.replyText || '', /Confirmando: 30 unidades/);
simulated.add('client', 'isso msm', { simulated: true });
const confirmed = await processIncomingMessage(simulated.contactId, 'isso msm');
assert.equal(confirmed?.replyText, 'Recebi sua confirmação. A equipe vai conferir e registrar o pedido.');
assert.equal(confirmed?.handoffToHuman, true);
console.log('OK: follow-up único após 12s, checklist em ordem, cancelamento por nova mensagem/pausa e simulação sem envio real.');
