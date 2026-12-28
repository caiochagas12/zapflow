import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 para usar o banco isolado em memória.');
}

const { db, setSetting, uid, seedDefaults } = await import('../server/db.mjs');
const { createCatalogProduct } = await import('../server/catalog-v3.mjs');
const { processIncomingMessage, knownDeliveryCoverageReply, knownDeliveryDeadlineReply, removeUnrequestedArtFollowup, priceReplyAfterArtConfirmation, missingOrderContextArtReply } = await import('../server/ai.mjs');
const { catalogAvailabilityReply } = await import('../server/ai-order-checklist.mjs');
const { ligarIaSimulada } = await import('./lib/ia-simulada.mjs');

const serviceRules = 'Seja séria, direta e econômica. Responda apenas ao que foi perguntado, sem animação excessiva, bordões, introduções ou perguntas extras. Use a conversa inteira; nunca pergunte de novo o que já foi informado. Use somente fatos cadastrados; não invente. Quando perguntarem o expediente, reproduza somente o campo Horário comercial, sem acrescentar hoje, dia da semana, se está aberto agora ou qualquer inferência. Cartão de crédito e débito são aceitos. CANECAS: checklist: quantidade, arte (se existe e qual), pagamento, envio ou retirada. Prazo MÍNIMO: 1–15 un. 24h; 16–30 un. 48h; 31–100 un. 72h. São mínimos, não máximos. Se o cliente pedir prazo posterior, como 7 dias para 20 canecas, diga que atende ao mínimo; não diga indisponível nem prometa consultar equipe. Se pedir antes do mínimo, informe o mínimo aplicável. BLUSAS DE ALGODÃO: 30 unidades em 20 dias são viáveis; não compare com prazo de canecas. OLINDA: entrega por Uber Moto quando pedido estiver pronto; não prometa entrega hoje.';
setSetting('company_profile', {
  companyName: 'D’ARTES',
  businessHours: 'Atendemos das 8h às 18h, de segunda a sábado.',
  serviceRules,
});
setSetting('agent_routing', { mode: 'single', primaryAgentId: 'ag_sdr' });
const contactId = uid('cnt');
const now = new Date().toISOString();
db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'Teste de fatos confirmados', '556600000099', 'novo', 'geral', 0, '{}', ?, ?)")
  .run(contactId, now, now);
db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'client', 'Quanto ficam 3 canecas?', '{}', ?)")
  .run(uid('msg'), contactId, now);
db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'ai', 'Ficam R$ 75,00 no total. Você já tem a arte pronta?', '{}', ?)")
  .run(uid('msg'), contactId, new Date(Date.now() + 1).toISOString());

const simulation = ligarIaSimulada({ resposta: body => body.messages.at(-1)?.content?.includes('horas') ? 'Atendemos das 8h às 18h, de segunda a sábado.' : 'Personalização significa adaptar o produto ao seu pedido.' });
assert.equal(knownDeliveryDeadlineReply('daqui 7 dias tem como?', [{ sender: 'client', body: 'eu quero 20 canecas' }], { serviceRules }), 'Sim.');
assert.equal(knownDeliveryDeadlineReply('qual o prazo mínimo pra entregar 15 canecas?', [], { serviceRules }), 'São 24h após o pagamento do sinal, que é 50% do valor.');
assert.equal(knownDeliveryDeadlineReply('qual o prazo de 20 canecas?', [], { serviceRules }), 'São 48h após o pagamento do sinal, que é 50% do valor.');
assert.equal(knownDeliveryDeadlineReply('prazo para 31 canecas?', [], { serviceRules }), 'São 72h após o pagamento do sinal, que é 50% do valor.');
assert.equal(knownDeliveryDeadlineReply('qual o prazo das canecas?', [], { serviceRules }), 'Qual quantidade de canecas você precisa?');
assert.equal(knownDeliveryDeadlineReply('qual o prazo para canecas?', [{ sender: 'client', body: 'Quero 15 canecas.' }], { serviceRules }), 'São 24h após o pagamento do sinal, que é 50% do valor.');
try {
  const result = await processIncomingMessage(contactId, 'Sim, tenho. Vocês aceitam cartão?');
  assert.equal(result?.replyText, 'Sim, aceitamos cartão de crédito e débito.', 'pergunta de pagamento não deve reabrir o checklist da arte');
  assert.equal(removeUnrequestedArtFollowup('Aceita cartão?', 'Sim, aceitamos cartão. A arte já foi recebida?'), 'Sim, aceitamos cartão.');
  assert.equal(removeUnrequestedArtFollowup('Aceita cartão? E a arte já chegou?', 'Sim, aceitamos cartão. A arte já foi recebida?'), 'Sim, aceitamos cartão. A arte já foi recebida?', 'preserva pergunta de arte quando o cliente também perguntar por ela');
  assert.equal(
    priceReplyAfterArtConfirmation('Tenho a arte, são 10 artes diferentes pra 10 canecas, fica quanto?', 'Ficam R$ 250,00 no total. Você precisa de ajuda para criar as artes ou prefere enviar elas agora?'),
    'Ficam R$ 250,00 no total. Pode nos enviar a arte quando desejar.',
    'quando arte pronta e preço aparecem na mesma mensagem, devolve apenas o total e um convite sem pergunta',
  );
  assert.equal(priceReplyAfterArtConfirmation('Tenho a arte, fica quanto?', 'Ficam R$ 250,00 no total, você precisa de ajuda com a arte?'), 'Ficam R$ 250,00 no total. Pode nos enviar a arte quando desejar.', 'também remove perguntas grudadas na mesma frase do total');
  assert.equal(priceReplyAfterArtConfirmation(['Tenho, vou enviar aqui.', 'Quanto ficam as 15?'], 'O total é R$ 370,00 (R$ 25,00 por unidade com desconto de R$ 5,00 via PIX).', true), 'O total é R$ 370,00. Pode nos enviar a arte quando desejar.', 'quando a pessoa já disse que vai enviar a arte, o lembrete não repete preço unitário nem cálculo');
  assert.equal(priceReplyAfterArtConfirmation(['Tenho, vou enviar aqui.', 'Quanto ficam as 15 no Pix?'], 'O valor final é R$ 370,00 (R$ 25,00 por unidade com desconto de R$ 5,00 via PIX).', true), 'O valor final é R$ 370,00. Pode nos enviar a arte quando desejar.', 'mantém somente o total mesmo quando o modelo introduz o cálculo como valor final');
  assert.equal(priceReplyAfterArtConfirmation('Ainda não tenho a arte. Fica quanto?', 'Ficam R$ 250,00 no total.'), 'Ficam R$ 250,00 no total.', 'não afirma que a arte está pronta quando o cliente disse que não tem');
  assert.equal(missingOrderContextArtReply('Já tenho a arte pronta.', false), 'Qual produto e quantas unidades você precisa?', 'sem produto ou quantidade, primeiro coleta contexto e não pede o arquivo');
  assert.equal(missingOrderContextArtReply('Já tenho a arte pronta.', true), '', 'não interrompe um pedido cujo produto e quantidade já estão registrados');
  assert.equal(missingOrderContextArtReply('Ainda não tenho arte, vocês criam?', false), '', 'arte pendente não é confundida com confirmação de arte pronta');
  assert.equal(simulation.chamadas.length, 0,'consulta composta de cartão usa o fato cadastrado, sem chamar o modelo');
  const general = await processIncomingMessage(contactId,'O que significa personalização?');
  assert.equal(general.replyText,'Personalização significa adaptar o produto ao seu pedido.');
  assert.equal(simulation.chamadas.length, 1);
  const request = simulation.chamadas[0];
  assert.match(request.system, /FATOS CONFIRMADOS:.*responda diretamente.*Não diga que vai confirmar/s);
  assert.ok(request.system.includes(serviceRules), 'o modelo recebe as regras confirmadas de cartão e prazo de canecas');
  assert.match(request.system, /ESTILO DE RESPOSTA: seja cordial, direto e econômico, sem entusiasmo exagerado nem repetir o pedido do cliente\. Responda somente ao que foi perguntado; não acrescente contexto, datas, prefácios, elogios, ofertas ou perguntas desnecessárias/s);
  assert.match(request.system, /Responda uma pergunta por vez: checklist não é roteiro para repetir em toda mensagem\. Se o cliente perguntar sobre pagamento ou cartão, responda somente isso; não acrescente uma pergunta pendente sobre arte\./);
  assert.match(request.system, /Horário comercial: Atendemos das 8h às 18h, de segunda a sábado\./);
  assert.match(request.system, /Seja séria, direta e econômica.*reproduza somente o campo Horário comercial, sem acrescentar hoje, dia da semana, se está aberto agora ou qualquer inferência/s);
  assert.match(request.system, /CANECAS: checklist:.*pagamento.*envio ou retirada/i);
  assert.match(request.system, /Prazo MÍNIMO:.*São mínimos, não máximos/i);
  assert.match(request.system, /7 dias para 20 canecas, diga que atende ao mínimo/i);
  assert.match(request.system, /BLUSAS DE ALGODÃO: 30 unidades em 20 dias são viáveis/i);
  assert.ok(request.messages.some((message) => message.role === 'user' && String(message.content).includes('O que significa personalização?')));
  assert.ok(request.messages.some((message) => message.role === 'user' && message.content === 'Quanto ficam 3 canecas?'), 'o produto e a quantidade anteriores continuam no contexto');
  assert.ok(request.messages.some((message) => message.role === 'assistant' && message.content.includes('Você já tem a arte pronta?')), 'a pergunta anterior da Clara continua no contexto');
  assert.doesNotMatch(request.system, /Sem esses dados, diga: “Vou confirmar as formas de pagamento e o prazo de entrega para você\.”/);
  await processIncomingMessage(contactId, 'fico aberto até que horas?');
  assert.equal(simulation.chamadas.length, 2);
  assert.match(simulation.chamadas[1].system, /Horário comercial: Atendemos das 8h às 18h, de segunda a sábado\./);
  assert.match(simulation.chamadas[1].system, /ESTILO DE RESPOSTA: seja cordial, direto e econômico, sem entusiasmo exagerado nem repetir o pedido do cliente\. Responda somente ao que foi perguntado; não acrescente contexto, datas, prefácios, elogios, ofertas ou perguntas desnecessárias/s);
  const deadline = await processIncomingMessage(contactId, 'qual o prazo para 15 canecas?');
  assert.equal(deadline?.replyText, 'São 24h após o pagamento do sinal, que é 50% do valor.');
  assert.equal(simulation.chamadas.length, 2, 'o prazo e a condição do sinal são respondidos deterministicamente sem expor a faixa interna');
  createCatalogProduct({ name: 'Caneca personalizada', price: 25, unit: 'un', item_type: 'service', category: 'Personalizados', track_stock: false });
  const artContactId = uid('cnt');
  const artNow = new Date().toISOString();
  db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'EVAL arte pronta e preço', '556600000098', 'novo', 'geral', 0, '{}', ?, ?)")
    .run(artContactId, artNow, artNow);
  simulation.desligar();
  const artSimulation = ligarIaSimulada({ resposta: 'Ficam R$ 250,00 no total. Você precisa de ajuda para criar as artes ou prefere enviar elas agora?' });
  try {
    const artResult = await processIncomingMessage(artContactId, 'Tenho a arte, são 10 artes diferentes pra 10 canecas, fica quanto?');
    assert.equal(artResult?.replyText, 'Ficam R$ 250,00 no total. Pode nos enviar a arte quando desejar.', 'a resposta final remove as duas perguntas redundantes do modelo');
    assert.equal(artSimulation.chamadas.length, 0, 'o preço e lembrete são autorizados pelo catálogo, sem depender da resposta do modelo');
  } finally {
    artSimulation.desligar();
  }

  const contextualPriceContactId = uid('cnt');
  createCatalogProduct({ name: 'Adesivo 4x4 A4', price: 8, unit: 'folha', item_type: 'service', category: 'Personalizados', track_stock: false });
  const products = (await import('../server/catalog-v3.mjs')).listCatalogProducts();
  assert.equal(catalogAvailabilityReply({ currentText: 'Vocês trabalham com personalização?', products }), '', 'categoria genérica não é produto ausente');
  assert.equal(catalogAvailabilityReply({ currentText: 'Vocês fazem brindes?', products }), '', 'categoria genérica segue para o atendimento');
  assert.equal(catalogAvailabilityReply({ currentText: 'Vocês fazem topo de bolo?', products: [] }), '', 'catálogo vazio não prova indisponibilidade');
  assert.equal(catalogAvailabilityReply({ currentText: 'Vocês fazem topo de bolo?', products }), 'Não fazemos.', 'produto fora do catálogo recebe apenas uma resposta negativa');
  assert.equal(catalogAvailabilityReply({ currentText: 'Vocês fazem canecas?', products }), 'Sim, fazemos caneca personalizada.', 'disponibilidade positiva autorizada pelo catálogo');
  assert.equal(catalogAvailabilityReply({ currentText: 'vcs fazem adesivo chefe?', products }), 'Sim, fazemos adesivo 4x4 A4.', 'disponibilidade positiva autorizada mesmo com gíria');
  assert.equal(catalogAvailabilityReply({ currentText: 'vocês fazem entrega física pra Recife?', products }), '', 'perguntas de entrega não são classificadas como produto fora do catálogo');
  const contextualPriceNow = new Date().toISOString();
  db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'EVAL preço no contexto', '556600000097', 'novo', 'geral', 0, '{}', ?, ?)")
    .run(contextualPriceContactId, contextualPriceNow, contextualPriceNow);
  const contextualHistory = [
    ['client', 'Tenho, vou enviar aqui. São 15 canecas pro evento da minha igreja e queria saber se aceita cartão.'],
    ['ai', 'Aceitamos cartão de crédito e débito. Você vai nos enviar a arte agora?'],
  ];
  for (const [index, [sender, body]] of contextualHistory.entries()) {
    db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, \'{}\', ?)')
      .run(uid('msg'), contextualPriceContactId, sender, sender === 'ai' ? 'Clara' : null, body, new Date(Date.now() + index).toISOString());
  }
  const contextualPriceSimulation = ligarIaSimulada({ resposta: 'O valor final é R$ 350,00 (R$ 25,00 por unidade com desconto de R$ 5,00 via PIX). Pode nos enviar a arte quando desejar.' });
  try {
    const contextualPrice = await processIncomingMessage(contextualPriceContactId, 'Quanto ficam as 15?');
    assert.equal(contextualPrice?.replyText, 'Ficam R$ 375,00 no total. Pode nos enviar a arte quando desejar.', 'calcula o valor pelo histórico, não aplica PIX sem escolha e não repete o cálculo');
    assert.equal(contextualPriceSimulation.chamadas.length, 0, 'preço com produto e quantidade confirmados é determinístico');
    const unavailableProductContactId = uid('cnt');
    db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'EVAL produto fora do catálogo', '556600000096', 'novo', 'geral', 0, '{}', ?, ?)")
      .run(unavailableProductContactId, contextualPriceNow, contextualPriceNow);
    const unavailableProduct = await processIncomingMessage(unavailableProductContactId, 'Vocês fazem topo de bolo?');
    assert.equal(unavailableProduct?.replyText, 'Não fazemos.', 'não oferece outros produtos quando a empresa não produz o item solicitado');
    assert.equal(contextualPriceSimulation.chamadas.length, 0, 'produto fora do catálogo recebe resposta determinística sem chamada ao modelo');
  } finally {
    contextualPriceSimulation.desligar();
  }
} finally {
  simulation.desligar();
}

console.log('Clara receives confirmed payment and mug delivery facts and no longer gets the obsolete confirmation instruction.');
const oldRule = `ATENDIMENTO OBJETIVO PARA CLIENTES:\nUse o nome comum do produto. Para preço, diga apenas o total em uma frase curta e pergunte se a arte está pronta, por exemplo: “Ficam R$ 24,00 no total. Você já tem a arte pronta?” Se estiver pronta, não repita o preço; mencione formas de pagamento e prazo de entrega só com dados confirmados. Sem esses dados, diga: “Vou confirmar as formas de pagamento e o prazo de entrega para você.” Se não estiver pronta, pergunte: “Você precisa de ajuda para criar a arte?”`;
const customInstruction = 'LAB: regra personalizada da equipe.';
db.prepare("UPDATE agents SET system_prompt=? WHERE id='ag_sdr'").run(customInstruction + '\n\n' + oldRule);
seedDefaults();
const migrated = db.prepare("SELECT system_prompt FROM agents WHERE id='ag_sdr'").get().system_prompt;
assert.ok(migrated.includes(customInstruction), 'migration must preserve operator instructions');
assert.ok(!migrated.includes(oldRule), 'obsolete managed rule must be replaced');
assert.equal(migrated.split('ATENDIMENTO OBJETIVO PARA CLIENTES:').length - 1, 1, 'managed rule is not duplicated');
assert.match(migrated, /Trate as formas de pagamento e os prazos registrados nas regras da empresa como confirmados/);
seedDefaults();
assert.equal(db.prepare("SELECT system_prompt FROM agents WHERE id='ag_sdr'").get().system_prompt, migrated, 'migration is idempotent');
console.log('Clara baseline: verified payment, delivery, art and trusted context facts.');

const { mugDeadlineHours } = await import('../server/ai-order-checklist.mjs');
const tiers = { serviceRules: 'CANECAS: prazo mínimo 1–15 un. 24h; 16–30 un. 48h; 31–100 un. 72h.' };
for (const [quantity, expected] of [[1,24],[15,24],[16,48],[30,48],[31,72],[100,72],[101,null]]) assert.equal(mugDeadlineHours(quantity,tiers),expected);
assert.equal(mugDeadlineHours(20,{serviceRules:'CANECAS: prazo indefinido'}),null);

const coverageContact = uid('cnt');
db.prepare("INSERT INTO contacts (id,name,phone,stage,niche,deal_value,dossier_json,created_at) VALUES (?,'EVAL entrega','556600000889','novo','geral',0,'{}',?)").run(coverageContact,new Date().toISOString());
setSetting('company_profile',{companyName:'Fixture',serviceRules:'Entregamos em Olinda por moto Uber quando o pedido estiver pronto.'});
const deliveryModel=ligarIaSimulada({resposta:'Sim.'});
try {
  const result=await processIncomingMessage(coverageContact,'Entregam em Olinda?',{live:true});
  assert.equal(result.replyText,'Sim, entregamos em Olinda por moto Uber quando o pedido estiver pronto.');
  assert.equal(deliveryModel.chamadas.length,0,'fato cadastrado responde sem depender de improvisação do modelo');
} finally {deliveryModel.desligar();}

assert.equal(knownDeliveryCoverageReply('entregam em Olinda?', {serviceRules:'OLINDA: entrega por Uber Moto quando pedido estiver pronto; não prometa entrega hoje.'}),'Sim, entregamos em Olinda por Uber Moto quando pedido estiver pronto.');
assert.equal(knownDeliveryCoverageReply('entregam em Recife?', {serviceRules:'Entregamos em Olinda por moto Uber quando o pedido estiver pronto.'}),'');
assert.equal(knownDeliveryCoverageReply('entregam em Olinda?', {serviceRules:'Entregamos em Olinda por moto Uber. Não entregamos em Olinda.'}),'');
assert.equal(knownDeliveryCoverageReply('Quero entrega em Olinda', {serviceRules:'Entregamos em Olinda por moto Uber.'}),'','não confundir consulta com escolha de envio');
assert.equal(knownDeliveryCoverageReply('entregam em Olinda e Recife?', {serviceRules:'Entregamos em Olinda por moto Uber.'}),'');
console.log('PASS: cobertura de entrega confirmada com condições cadastradas, sem promessa para destinos desconhecidos.');
