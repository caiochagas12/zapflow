import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Run with NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 to use the isolated in-memory database.');
}

const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zapflow-image-eval-'));
process.env.ZAPFLOW_TESTE_PASTA_WA = mediaRoot;
const { db, setSetting, uid, unidadeAtualId } = await import('../server/db.mjs');
const { processIncomingMessage } = await import('../server/ai.mjs');
const { handleInboundMessage } = await import('../server/inbound.mjs');
const { dataUrlDaImagemSalva, dataUrlDaMidia, pastaDeMidia } = await import('../server/media-storage.mjs');

const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPUlEQVR4nO3NAQkAAAwDoPUvvbU4HLSA6YFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUTyPxkx2OsrwSn2FgAAAABJRU5ErkJggg==';
const imageDataUrl = `data:image/png;base64,${pngBase64}`;
const imageFolder = pastaDeMidia(unidadeAtualId());
fs.mkdirSync(imageFolder, { recursive: true });
const imageName = 'img_evalt_image.png';
fs.writeFileSync(path.join(imageFolder, imageName), Buffer.from(pngBase64, 'base64'));
assert.equal(dataUrlDaImagemSalva(`/api/media/${imageName}`, unidadeAtualId()), imageDataUrl);
assert.equal(dataUrlDaMidia(imageName, 'image/png', imageFolder), imageDataUrl, 'a imagem validada pelo transporte WhatsApp vira a carga multimodal do Ollama');

setSetting('ai_config', { provider: 'ollama', model: 'qwen3.5:9b', baseUrl: 'http://127.0.0.1:11434', autoReply: true });
setSetting('agent_routing', { mode: 'single', primaryAgentId: 'ag_sdr' });
const {createCatalogProduct}=await import('../server/catalog-v3.mjs');
createCatalogProduct({name:'Caneca personalizada',price:25,unit:'un',item_type:'service',track_stock:false,category:'Personalizados'});
setSetting('company_profile',{companyName:'Gráfica Horizonte',serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: sinal de 50%.'});
setSetting('auto_reply_rules', { aiDebounceSec: 0 });
const requestLog = [];
const fakeFetch = async (url, init) => {
  const body = JSON.parse(init.body);
  requestLog.push({ url, body });
  const latest = body.messages.at(-1);
  const knownOrderImage = body.messages.some((message) => String(message.content || '').includes('Quero canecas personalizadas.'));
  const content = knownOrderImage && String(latest?.content || '').includes('O que aparece nesta imagem?')
    ? 'Na imagem, há um quadrado azul e um círculo vermelho sobre fundo branco. Não há texto, logotipos ou elementos legíveis além das formas geométricas coloridas. Se essa é a arte para as canecas, por favor confirme se é isso mesmo e me diga quantas unidades você precisa.'
    : knownOrderImage && String(latest?.content || '').includes('Essa mesma, são 10')
      ? 'Ficam R$ 250,00 no total. Pode nos enviar a arte quando desejar.'
      : 'Recebi a imagem da arte. Posso ajudar com o pedido.';
  return new Response(JSON.stringify({ model: 'qwen3.5:9b', message: { content }, prompt_eval_count: 40, eval_count: 12 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const originalFetch = globalThis.fetch;
globalThis.fetch = fakeFetch;

const firstContactId = uid('cnt');
const now = new Date().toISOString();
db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'EVAL imagem Ollama', '556600000081', 'novo', 'geral', 0, '{}', ?, ?)")
  .run(firstContactId, now, now);
const sent = [];
const immediate = await handleInboundMessage({
  phone: '556600000081', name: 'EVAL imagem Ollama', text: 'Imagem recebida', waId: 'eval-image-immediate',
  meta: { imageUrl: `/api/media/${imageName}` }, imageDataUrl,
  send: async (text) => (sent.push(text), { sent: true }),
});
assert.equal(immediate?.ai, true, 'imagem sem legenda nao e mais descartada como mensagem sem texto');
assert.equal(sent[0], 'Recebi a imagem da arte. Posso ajudar com o pedido.');
assert.equal(requestLog[0].url, 'http://127.0.0.1:11434/api/chat');
assert.deepEqual(requestLog[0].body.messages.at(-1).images, [pngBase64], 'imagem atual vai no campo multimodal images do Ollama');
assert.match(requestLog[0].body.messages.at(-1).content, /Imagem recebida/);
assert.match(requestLog[0].body.messages.find((message) => message.role === 'system').content, /quando uma foto vier anexada.*use o que for visualmente leg.vel/is);
const savedImageMeta = JSON.parse(db.prepare("SELECT meta_json FROM messages WHERE contact_id = ? AND sender = 'client' ORDER BY rowid DESC LIMIT 1").get(firstContactId).meta_json);
assert.equal(savedImageMeta.imageUrl, `/api/media/${imageName}`);
assert.equal(Object.hasOwn(savedImageMeta, 'imageDataUrl'), false, 'base64 da imagem não é armazenado no SQLite');

const recoveryContactId = uid('cnt');
db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'EVAL imagem retomada', '556600000082', 'novo', 'geral', 0, '{}', ?, ?)")
  .run(recoveryContactId, now, now);
db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'client', 'Imagem recebida', ?, ?)")
  .run(uid('msg'), recoveryContactId, JSON.stringify({ imageUrl: `/api/media/${imageName}` }), now);
const failureId = uid('msg');
db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'ai', 'AI failed', ?, ?)")
  .run(failureId, recoveryContactId, JSON.stringify({ aiFailed: true, sent: false }), new Date(Date.now() + 1).toISOString());
await processIncomingMessage(recoveryContactId, 'O cliente enviou uma imagem.', { excludeMessageIds: [failureId] });
assert.deepEqual(requestLog[1].body.messages.at(-1).images, [pngBase64], 'imagem salva é relida no retry sem depender do payload em memória');

const artContactId = uid('cnt');
db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'EVAL imagem com pedido', '556600000083', 'novo', 'geral', 0, '{}', ?, ?)")
  .run(artContactId, now, now);
db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'client', 'Quero canecas personalizadas.', '{}', ?)")
  .run(uid('msg'), artContactId, new Date(Date.now() - 2000).toISOString());
db.prepare("INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'ai', 'Clara', 'Quantas unidades?', '{}', ?)")
  .run(uid('msg'), artContactId, new Date(Date.now() - 1500).toISOString());
db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'client', 'dez.', '{}', ?)")
  .run(uid('msg'), artContactId, new Date(Date.now() - 1250).toISOString());
db.prepare("INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'ai', 'Clara', 'Você já tem a arte pronta?', '{}', ?)")
  .run(uid('msg'), artContactId, new Date(Date.now() - 1000).toISOString());
const artSent = [];
const artResult = await handleInboundMessage({
  phone: '556600000083', name: 'EVAL imagem com pedido', text: 'Imagem recebida', waId: 'eval-image-art-receipt',
  meta: { imageUrl: `/api/media/${imageName}` }, imageDataUrl,
  send: async (text) => (artSent.push(text), { sent: true }),
});
assert.equal(artResult?.ai, true, 'art upload uses the normal customer IA channel');
assert.deepEqual(artSent, ['Ficam R$ 250,00 no total. Aceitamos Pix e cartão de crédito e débito. Para iniciar, pedimos 50% de sinal.'], 'após arte recebida, valor e sinal vêm do catálogo com quantidade confirmada');
assert.equal(requestLog.length, 2, 'a confirmação não chama o modelo, evitando que ele repita o checklist');
const simulatedArt = await processIncomingMessage(artContactId, 'Imagem recebida', { imageDataUrl });
assert.equal(simulatedArt?.replyText, artSent[0], 'simulação e WhatsApp usam a mesma cotação determinística');
assert.equal(requestLog.length, 2, 'a simulação também não chama o modelo para repetir as perguntas');

const visionContactId = uid('cnt');
db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'EVAL imagem pergunta visual', '556600000084', 'novo', 'geral', 0, '{}', ?, ?)")
  .run(visionContactId, now, now);
db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'client', 'Quero canecas personalizadas.', '{}', ?)")
  .run(uid('msg'), visionContactId, new Date(Date.now() - 3000).toISOString());
db.prepare("INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'ai', 'Clara', 'Quantas unidades?', '{}', ?)")
  .run(uid('msg'), visionContactId, new Date(Date.now() - 2500).toISOString());
db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'client', 'dez.', '{}', ?)")
  .run(uid('msg'), visionContactId, new Date(Date.now() - 2000).toISOString());
const visualSent = [];
await handleInboundMessage({
  phone: '556600000084', name: 'EVAL imagem pergunta visual', text: 'O que aparece nesta imagem?', waId: 'eval-image-visual-question',
  meta: { imageUrl: `/api/media/${imageName}` }, imageDataUrl,
  send: async (text) => (visualSent.push(text), { sent: true }),
});
assert.deepEqual(visualSent, ['Na imagem, há um quadrado azul e um círculo vermelho sobre fundo branco. Recebi a arte.'], 'responde sobre a foto sem reabrir produto ou quantidade já informados');
const simulatedVisual = await processIncomingMessage(visionContactId, 'O que aparece nesta imagem?', { imageDataUrl });
assert.equal(simulatedVisual?.replyText, visualSent[0], 'simulação mantém a mesma descrição sem perguntar de novo produto, quantidade ou arte');
const beforeConfirmedCalls=requestLog.length;
const confirmedSent = [];
await handleInboundMessage({
  phone: '556600000084', name: 'EVAL imagem pergunta visual', text: 'Essa mesma, são 10', waId: 'eval-image-confirmed-quantity',
  send: async (text) => (confirmedSent.push(text), { sent: true }),
});
assert.deepEqual(confirmedSent, ['Ficam R$ 250,00 no total.'], 'após a imagem recebida, não pede que o cliente envie a arte novamente');
assert.equal(requestLog.length,beforeConfirmedCalls,'valor da confirmação da arte calculado sem modelo');

console.log('OK: imagem, contexto de pedido, confirmação visual e preço sem perguntas repetidas.');
globalThis.fetch = originalFetch;
fs.rmSync(mediaRoot, { recursive: true, force: true });

