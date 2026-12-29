import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 para usar o banco isolado em memória.');
}

const { db, setSetting, uid } = await import('../server/db.mjs');
const { createCatalogProduct } = await import('../server/catalog-v3.mjs');
const { processIncomingMessage } = await import('../server/ai.mjs');
const { handleInboundMessage } = await import('../server/inbound.mjs');
const { catalogPriceReply, nextOrderChecklistReply } = await import('../server/ai-order-checklist.mjs');
const { ligarIaSimulada } = await import('./lib/ia-simulada.mjs');

const product = createCatalogProduct({ name: 'Caneca personalizada', price: 25, unit: 'un', item_type: 'service', category: 'Personalizados', track_stock: false });
assert.ok(product?.id, 'produto fictício é criado no catálogo isolado');
setSetting('ai_config', { provider: 'ollama', model: 'qwen3.5:9b', baseUrl: 'http://127.0.0.1:11434', autoReply: true });
setSetting('agent_routing', { mode: 'single', primaryAgentId: 'ag_sdr' });
setSetting('company_profile', {
  companyName: 'EVAL',
  serviceRules: 'CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada.\nDesconto via PIX: R$ 5,00 por pedido.',
});

const contactId = uid('cnt');
const priceContactId = uid('cnt');
const deliveryPromptContactId = uid('cnt');
const now = new Date().toISOString();
for (const [id, name, phone] of [
  [contactId, 'EVAL fechamento do pedido', '556600000091'],
  [priceContactId, 'EVAL preço PIX com imagem', '556600000092'],
  [deliveryPromptContactId, 'EVAL arte antes de entrega', '556600000093'],
]) {
  db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, ?, ?, 'novo', 'geral', 0, '{}', ?, ?)")
    .run(id, name, phone, now, now);
}
const simulation = ligarIaSimulada({ resposta: 'Resposta de modelo não deve ser usada no checklist.' });

function addCustomerMessage(body, { image = false, targetContactId = contactId } = {}) {
  const createdAt = new Date().toISOString();
  db.prepare('INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, \'client\', ?, ?, ?)')
    .run(uid('msg'), targetContactId, body, JSON.stringify(image ? { imageUrl: '/api/media/eval-caneca.png' } : {}), createdAt);
}

function addAiMessage(body, targetContactId) {
  db.prepare('INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, \'ai\', ?, \'{}\', ?)')
    .run(uid('msg'), targetContactId, body, new Date().toISOString());
}

try {
  addCustomerMessage('Quero 10 canecas personalizadas. Já tenho a arte.');
  let result = await processIncomingMessage(contactId, 'Quero 10 canecas personalizadas. Já tenho a arte.');
  assert.equal(result?.replyText, 'Pode nos enviar a arte quando desejar.', 'não trata a fala “já tenho arte” como arquivo recebido e não pula para entrega');

  addCustomerMessage('Imagem enviada', { image: true });
  result = await processIncomingMessage(contactId, 'Imagem enviada', { imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPUlEQVR4nO3NAQkAAAwDoPUvvbU4HLSA6YFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUTyPxkx2OsrwSn2FgAAAABJRU5ErkJggg==' });
  assert.equal(result?.replyText, 'Ficam R$ 250,00 no total, ou R$ 245,00 no Pix. Para iniciar, pedimos 50% de sinal.', 'após upload real apresenta preço e sinal configurados sem repetir quantidade');

  addCustomerMessage('Prefiro pagar no PIX.');
  result = await processIncomingMessage(contactId, 'Prefiro pagar no PIX.');
  assert.equal(result?.replyText, 'Confirmando: 10 unidades de Caneca personalizada; pagamento via PIX. Total com desconto de R$ 5,00 no PIX: R$ 245,00. Sinal de 50%: R$ 122,50. Está correto?', 'confirma quantidade, pagamento e sinal calculado sobre o total pós desconto');
  assert.equal(result?.handoffToHuman, false, 'a equipe não recebe o pedido antes da confirmação do cliente');

  addCustomerMessage('Sim, confirmo.');
  result = await processIncomingMessage(contactId, 'Sim, confirmo.');
  assert.equal(result?.replyText, 'Recebi sua confirmação. A equipe vai conferir e registrar o pedido.');
  assert.equal(result?.handoffToHuman, true, 'a confirmação explícita é repassada para a equipe');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders WHERE contact_id=?').get(contactId).n, 0, 'a simulação não cria pedido operacional');
  const finalReply = db.prepare("SELECT body FROM messages WHERE contact_id = ? AND sender = 'ai' ORDER BY rowid DESC LIMIT 1").get(contactId);
  assert.equal(finalReply?.body, result.replyText, 'a confirmação final fica persistida na conversa');
  assert.equal(db.prepare('SELECT ai_paused_until FROM contacts WHERE id = ?').get(contactId)?.ai_paused_until, '9999-12-31T23:59:59.999Z', 'após a confirmação a conversa é pausada para a equipe');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM messages WHERE contact_id = ? AND sender = 'note' AND json_extract(meta_json, '$.orderClosingHandoff') = 1").get(contactId)?.n, 1, 'a equipe vê a nota de repasse');
  const afterHandoffSent = [];
  const afterHandoff = await handleInboundMessage({
    phone: '556600000091', name: 'EVAL fechamento do pedido', text: 'Ainda posso tirar uma dúvida?', waId: 'eval-after-order-handoff',
    send: async (message) => (afterHandoffSent.push(message), { sent: true }),
  });
  assert.equal(afterHandoff?.paused, true, 'o próximo turno não volta a chamar a Clara');
  assert.deepEqual(afterHandoffSent, [], 'a Clara não envia outra resposta depois do repasse');
  assert.equal(simulation.chamadas.length, 0, 'checklist e resumo financeiro são determinísticos, sem texto improvisado pelo LLM');

  addCustomerMessage('quanto fica as 20 caneca no pix?', { targetContactId: priceContactId });
  const priceReply = await processIncomingMessage(priceContactId, 'quanto fica as 20 caneca no pix?');
  assert.equal(priceReply?.replyText, 'No PIX, ficam R$ 495,00 no total.', 'aplica desconto de R$ 5,00 na pergunta de preço PIX');
  addCustomerMessage('Perfeito, vou querer', { targetContactId: priceContactId });
  const imageContextReply = nextOrderChecklistReply({
    currentText: 'Imagem enviada',
    customerMessages: [
      { body: 'quanto fica as 20 caneca no pix?', hasImage: false },
      { body: 'Perfeito, vou querer', hasImage: false },
      { body: 'Imagem enviada', hasImage: true },
    ],
    aiMessages: [{ body: 'Pode nos enviar a arte quando desejar.' }],
    products: [product],
    companyProfile: { serviceRules: 'CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada.' },
    hasCurrentImage: true,
  });
  assert.equal(imageContextReply, 'Ficam R$ 500,00 no total. Para iniciar, pedimos 50% de sinal.', 'usa quantidade anterior e não interpreta pergunta de preço no PIX como escolha confirmada de pagamento');

  assert.equal(nextOrderChecklistReply({
    currentText: 'Já tenho a arte.',
    customerMessages: ['Quero 10 canecas personalizadas.', 'Já tenho a arte.'],
    aiMessages: [{ body: 'Você prefere retirar ou receber por entrega?' }],
    products: [product],
    companyProfile: { serviceRules: 'CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada.' },
  }), 'Pode nos enviar a arte quando desejar.', 'não confunde arte pronta com arquivo anexado nem salta para entrega/retirada');

  addCustomerMessage('Quero 10 canecas personalizadas.', { targetContactId: deliveryPromptContactId });
  addAiMessage('Você prefere retirar ou receber por entrega?', deliveryPromptContactId);
  addCustomerMessage('Já tenho a arte.', { targetContactId: deliveryPromptContactId });
  const deliveryAskedTooEarly = await processIncomingMessage(deliveryPromptContactId, 'Já tenho a arte.');
  assert.equal(deliveryAskedTooEarly?.replyText, 'Pode nos enviar a arte quando desejar.', 'mesmo após a pergunta antiga sobre entrega, volta ao arquivo de arte ainda não anexado');

  assert.equal(nextOrderChecklistReply({
    currentText: 'Pode ser no cartão.',
    customerMessages: ['Quero 10 canecas personalizadas.', { body: 'Imagem enviada', hasImage: true }, 'Pode ser no cartão.'],
    aiMessages: [{ body: 'Qual forma de pagamento você prefere?' }],
    products: [product],
    companyProfile: { serviceRules: 'CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada.' },
  }), 'Confirmando: 10 unidades de Caneca personalizada; pagamento via cartão. Total: R$ 250,00. Sinal de 50%: R$ 125,00. Está correto?', 'pagamento não PIX tem sinal de 50% sobre total sem desconto');

  const shirt = createCatalogProduct({ name: 'Camiseta personalizada', price: 45, unit: 'un', item_type: 'service', category: 'Personalizados', track_stock: false });
  assert.equal(catalogPriceReply({currentText:'Me fala o preço da camiseta',products:[shirt]}),'A unidade custa R$ 45,00.');
  assert.equal(catalogPriceReply({currentText:'Quanto custa uma caneca?',products:[product]}),'A unidade custa R$ 25,00.');
  assert.equal(catalogPriceReply({currentText:'Quanto custa 20 camisetas?',products:[shirt]}),'Ficam R$ 900,00 no total.');
  assert.equal(catalogPriceReply({currentText:'Quanto custa 1000 camisetas?',products:[shirt]}),'','não transformar quantidade inválida em orçamento unitário');
  assert.equal(catalogPriceReply({currentText:'Qual o valor da camiseta?',products:[{...shirt,price:0}]}),'');
  assert.equal(catalogPriceReply({
    currentText: 'quanto fica as 20 caneca no pix?', products: [product], companyProfile: { serviceRules: 'Desconto via PIX: R$ 5,00 por pedido.' },
  }), 'No PIX, ficam R$ 495,00 no total.');
} finally {
  simulation.desligar();
}

console.log('OK: upload real antes de avançar, contexto de quantidade, escolha de pagamento, sinal de 50% pós desconto, confirmação do cliente e repasse humano.');
