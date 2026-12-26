import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 para usar o banco isolado em memória.');
}

const { db, setSetting, uid, seedDefaults } = await import('../server/db.mjs');
const { processIncomingMessage, knownDeliveryDeadlineReply, removeUnrequestedArtFollowup, priceReplyAfterArtConfirmation } = await import('../server/ai.mjs');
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

const simulation = ligarIaSimulada({ resposta: 'Sim, aceitamos cartão de crédito e débito. A arte já foi recebida?' });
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
  assert.equal(priceReplyAfterArtConfirmation('Ainda não tenho a arte. Fica quanto?', 'Ficam R$ 250,00 no total.'), 'Ficam R$ 250,00 no total.', 'não afirma que a arte está pronta quando o cliente disse que não tem');
  assert.equal(simulation.chamadas.length, 1);
  const request = simulation.chamadas[0];
  assert.match(request.system, /FATOS CONFIRMADOS:.*responda diretamente.*Não diga que vai confirmar/s);
  assert.ok(request.system.includes(serviceRules), 'o modelo recebe as regras confirmadas de cartão e prazo de canecas');
  assert.match(request.system, /ESTILO DE RESPOSTA: seja sério, direto e econômico\. Responda somente ao que foi perguntado; não acrescente contexto, datas, prefácios, elogios, ofertas ou perguntas desnecessárias/s);
  assert.match(request.system, /Responda uma pergunta por vez: checklist não é roteiro para repetir em toda mensagem\. Se o cliente perguntar sobre pagamento ou cartão, responda somente isso; não acrescente uma pergunta pendente sobre arte\./);
  assert.match(request.system, /Horário comercial: Atendemos das 8h às 18h, de segunda a sábado\./);
  assert.match(request.system, /Seja séria, direta e econômica.*reproduza somente o campo Horário comercial, sem acrescentar hoje, dia da semana, se está aberto agora ou qualquer inferência/s);
  assert.match(request.system, /CANECAS: checklist:.*pagamento.*envio ou retirada/i);
  assert.match(request.system, /Prazo MÍNIMO:.*São mínimos, não máximos/i);
  assert.match(request.system, /7 dias para 20 canecas, diga que atende ao mínimo/i);
  assert.match(request.system, /BLUSAS DE ALGODÃO: 30 unidades em 20 dias são viáveis/i);
  assert.ok(request.messages.some((message) => message.role === 'user' && message.content === 'Sim, tenho. Vocês aceitam cartão?'));
  assert.ok(request.messages.some((message) => message.role === 'user' && message.content === 'Quanto ficam 3 canecas?'), 'o produto e a quantidade anteriores continuam no contexto');
  assert.ok(request.messages.some((message) => message.role === 'assistant' && message.content.includes('Você já tem a arte pronta?')), 'a pergunta anterior da Clara continua no contexto');
  assert.doesNotMatch(request.system, /Sem esses dados, diga: “Vou confirmar as formas de pagamento e o prazo de entrega para você\.”/);
  await processIncomingMessage(contactId, 'fico aberto até que horas?');
  assert.equal(simulation.chamadas.length, 2);
  assert.match(simulation.chamadas[1].system, /Horário comercial: Atendemos das 8h às 18h, de segunda a sábado\./);
  assert.match(simulation.chamadas[1].system, /ESTILO DE RESPOSTA: seja sério, direto e econômico\. Responda somente ao que foi perguntado; não acrescente contexto, datas, prefácios, elogios, ofertas ou perguntas desnecessárias/s);
  const deadline = await processIncomingMessage(contactId, 'qual o prazo para 15 canecas?');
  assert.equal(deadline?.replyText, 'São 24h após o pagamento do sinal, que é 50% do valor.');
  assert.equal(simulation.chamadas.length, 2, 'o prazo e a condição do sinal são respondidos deterministicamente sem expor a faixa interna');
  const artContactId = uid('cnt');
  const artNow = new Date().toISOString();
  db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'EVAL arte pronta e preço', '556600000098', 'novo', 'geral', 0, '{}', ?, ?)")
    .run(artContactId, artNow, artNow);
  simulation.desligar();
  const artSimulation = ligarIaSimulada({ resposta: 'Ficam R$ 250,00 no total. Você precisa de ajuda para criar as artes ou prefere enviar elas agora?' });
  try {
    const artResult = await processIncomingMessage(artContactId, 'Tenho a arte, são 10 artes diferentes pra 10 canecas, fica quanto?');
    assert.equal(artResult?.replyText, 'Ficam R$ 250,00 no total. Pode nos enviar a arte quando desejar.', 'a resposta final remove as duas perguntas redundantes do modelo');
    assert.equal(artSimulation.chamadas.length, 1, 'o caso é validado numa chamada ao fluxo simulado');
  } finally {
    artSimulation.desligar();
  }
} finally {
  simulation.desligar();
}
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
