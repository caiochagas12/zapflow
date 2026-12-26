import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

delete process.env.ZAPFLOW_SEED_EXAMPLES;

for (const examples of [false, true]) {
  const { api, stop } = await startTestServer({ env: examples ? {} : { ZAPFLOW_SEED_EXAMPLES: '0' } });
  try {
    const session = await api('/api/auth/status');
    assert.equal(session.json?.authenticated, true);
    const { status, json } = await api('/api/bootstrap');
    assert.equal(status, 200);
    for (const [field, count] of Object.entries({
      contacts: 2, products: 4, suppliers: 1, orders: 1, expenses: 1, proposals: 0, meetings: 0,
    })) {
      assert.equal(json[field]?.length, examples ? count : 0, field);
    }
    if (examples) {
      const messages = await api('/api/contacts/cnt_demo1/messages');
      assert.equal(messages.status, 200);
      assert.equal(messages.json?.length, 1, 'the demo conversation contains no hard-coded AI reply');
    }
    assert.ok(json.agents.some(({ id }) => id === 'ag_sdr'));
    assert.ok(Array.isArray(json.workflows));
    assert.equal(json.workflows.some(({ id }) => id === 'wf_main'), false, 'legacy multi-agent workflow remains removed');
    assert.equal(json.commercialStages.length, 5);
    assert.ok(json.operationalStages.some(({ id }) => id === 'concluido'));
    assert.equal(json.activePacks.length, 6);
    assert.equal(json.aiConfig.provider, 'openai');
    assert.ok(json.workspace.businessName);
    assert.match(json.mcp.token, /^zfw_/);
  } finally {
    stop();
  }
}

console.log('Cadastro inicial verificado nos modos piloto e padrão.');
