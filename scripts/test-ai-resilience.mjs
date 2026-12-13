import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') throw new Error('Use o banco em memória.');
const { callBYOK } = await import('../server/ai.mjs');
const { db } = await import('../server/db.mjs');

const response = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (name) => headers[String(name).toLowerCase()] || null },
  json: async () => body,
});
const events = (id) => db.prepare('SELECT * FROM ai_attempt_events WHERE execution_id = ? ORDER BY attempt_no').all(id);

let calls = 0;
const recovered = await callBYOK({
  telemetry: { executionId: 'resilience-recovered' }, system: 'teste', messages: [{ role: 'user', content: 'oi' }],
  providerOverride: 'gemini', apiKeyOverride: 'test-key', maxRetries: 2, random: () => 0,
  fetchImpl: async () => (++calls === 1
    ? response(503, { error: { message: 'high demand' } })
    : response(200, { candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] })),
});
assert.equal(recovered.ok, true);
assert.equal(calls, 2);
assert.deepEqual(events('resilience-recovered').map((e) => [e.attempt_no, e.http_status, e.failure_category, e.result]), [[1, 503, 'provider_unavailable', 'retry_scheduled'], [2, 200, null, 'success']]);

calls = 0;
const auth = await callBYOK({
  telemetry: { executionId: 'resilience-auth' }, system: 'teste', messages: [{ role: 'user', content: 'oi' }],
  providerOverride: 'gemini', apiKeyOverride: 'test-key', maxRetries: 2,
  fetchImpl: async () => { calls += 1; return response(401, { error: { message: 'invalid api key' } }); },
});
assert.equal(auth.ok, false);
assert.equal(calls, 1);
assert.deepEqual(events('resilience-auth').map((e) => [e.http_status, e.failure_category, e.result]), [[401, 'authentication', 'failed']]);

let retryAfterCalls = 0;
const retryAfter = await callBYOK({
  telemetry: { executionId: 'resilience-retry-after' }, system: 'teste', messages: [{ role: 'user', content: 'oi' }],
  providerOverride: 'gemini', apiKeyOverride: 'test-key', maxRetries: 2, random: () => 0, totalTimeoutMs: 3_000,
  fetchImpl: async () => (++retryAfterCalls === 1
    ? response(429, { error: { message: 'rate limited' } }, { 'retry-after': '1' })
    : response(200, { candidates: [{ content: { parts: [{ text: 'recuperado' }] }, finishReason: 'STOP' }] })),
});
assert.equal(retryAfter.text, 'recuperado');
assert.equal(events('resilience-retry-after')[0].retry_after_ms, 1000);
assert.ok(events('resilience-retry-after')[0].wait_ms >= 1000);

let overBudgetCalls = 0;
const overBudget = await callBYOK({
  telemetry: { executionId: 'resilience-retry-after-over-budget' }, system: 'teste', messages: [{ role: 'user', content: 'oi' }],
  providerOverride: 'gemini', apiKeyOverride: 'test-key', maxRetries: 2, totalTimeoutMs: 1_000, random: () => 0,
  fetchImpl: async () => { overBudgetCalls += 1; return response(429, { error: { message: 'rate limited' } }, { 'retry-after': '10' }); },
});
assert.equal(overBudget.ok, false);
assert.equal(overBudgetCalls, 1);
assert.equal(events('resilience-retry-after-over-budget')[0].result, 'budget_exhausted');
assert.equal(events('resilience-retry-after-over-budget')[0].wait_ms, 0);

let timeoutCalls = 0;
const timeout = await callBYOK({
  telemetry: { executionId: 'resilience-timeout' }, system: 'teste', messages: [{ role: 'user', content: 'oi' }],
  providerOverride: 'gemini', apiKeyOverride: 'test-key', maxRetries: 2, attemptTimeoutMs: 20, totalTimeoutMs: 1_000,
  fetchImpl: () => { timeoutCalls += 1; return new Promise(() => {}); },
});
assert.equal(timeout.ok, false);
assert.equal(timeoutCalls, 1);
assert.equal(events('resilience-timeout')[0].failure_category, 'local_timeout');
assert.equal(events('resilience-timeout')[0].timeout_origin, 'local_total');

let lateResolve;
const late = await callBYOK({
  telemetry: { executionId: 'resilience-late-transport' }, system: 'teste', messages: [{ role: 'user', content: 'oi' }],
  providerOverride: 'gemini', apiKeyOverride: 'test-key', maxRetries: 0, attemptTimeoutMs: 20, totalTimeoutMs: 1_000,
  fetchImpl: () => new Promise((resolve) => { lateResolve = resolve; }),
});
assert.equal(late.ok, false);
lateResolve(response(200, { candidates: [{ content: { parts: [{ text: 'tarde demais' }] }, finishReason: 'STOP' }] }));
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ai_usage_events WHERE execution_id = 'resilience-late-transport'").get().n, 1);
assert.equal(events('resilience-late-transport')[0].result, 'failed');

let three = 0;
const exhausted = await callBYOK({
  telemetry: { executionId: 'resilience-three' }, system: 'teste', messages: [{ role: 'user', content: 'oi' }],
  providerOverride: 'gemini', apiKeyOverride: 'test-key', maxRetries: 3, random: () => 0, totalTimeoutMs: 9_000,
  fetchImpl: async () => { three += 1; return response(503, { error: { message: 'high demand' } }); },
});
assert.equal(exhausted.ok, false);
assert.equal(three, 3);
assert.deepEqual(events('resilience-three').map((e) => e.attempt_no), [1, 2, 3]);

console.log('OK Resilience: classificação, limite de três tentativas, timeout, Retry-After e telemetria');
