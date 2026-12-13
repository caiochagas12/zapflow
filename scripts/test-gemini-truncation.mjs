import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 para usar o banco isolado em memória.');
}

const { callBYOK } = await import('../server/ai.mjs');

async function run(finishReason, maxTokens = 320) {
  let sent = null;
  const responseText = 'Resposta aparentemente completa.';
  const result = await callBYOK({
    system: 'teste',
    messages: [{ role: 'user', content: 'oi' }],
    maxTokens,
    maxRetries: 2,
    providerOverride: 'gemini',
    modelOverride: 'gemini-flash-latest',
    apiKeyOverride: 'test-key',
    fetchImpl: async (_url, init) => {
      sent = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: responseText }] }, finishReason }],
          usageMetadata: { candidatesTokenCount: 40, thoughtsTokenCount: 280 },
        }),
      };
    },
  });
  return { sent, result, responseText };
}

const { sent, result, responseText } = await run('MAX_TOKENS');
assert.equal(sent.generationConfig.maxOutputTokens, 2048);
assert.equal(result.ok, false);
assert.equal(result.truncated, true);
assert.equal(result.finishReason, 'MAX_TOKENS');
assert.equal(result.text, '', 'conteúdo truncado não deve ser disponibilizado para envio');
assert.equal(result.usage.reasoningTokens, 280, 'captura os tokens de raciocínio do Gemini');

const larger = await run('STOP', 3000);
assert.equal(larger.sent.generationConfig.maxOutputTokens, 3000);
assert.equal(larger.result.ok, true);
assert.equal(larger.result.text, responseText);

console.log('  V Gemini aplica piso de 2048 tokens, registra reasoning tokens e descarta respostas MAX_TOKENS');
