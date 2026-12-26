import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Reproduz o preload da suíte comum no EVAL Docker sem acessar o Ollama.
const result = spawnSync(process.execPath, [
  '--import', new URL('./lib/test-network-isolation.mjs', import.meta.url).href,
  fileURLToPath(new URL('./eval-clara-50.mjs', import.meta.url)),
  '--model=qwen3.5:9b',
], {
  encoding: 'utf8',
  timeout: 20000,
  env: {
    ...process.env, NODE_ENV: 'test', ZAPFLOW_TEST_MEMORY: '1',
    ZAPFLOW_TEST_OLLAMA_URL: 'http://host.docker.internal:11434',
  },
});
assert.ifError(result.error);
assert.equal(result.status, 1, result.stderr);
assert.match(result.stderr, /Acesso externo bloqueado na suite: http:\/\/host\.docker\.internal:11434/);
assert.match(result.stderr, /Error: EVAL inconclusivo/);
assert.doesNotMatch(result.stdout + result.stderr, /cliente \d+\/\d+|FALHA cliente|aceitação comportamental/);
const noModel = spawnSync(process.execPath, [
  '--import', new URL('./lib/test-network-isolation.mjs', import.meta.url).href,
  fileURLToPath(new URL('./eval-clara-50.mjs', import.meta.url)),
], { encoding: 'utf8', timeout: 20000, env: { ...process.env, NODE_ENV: 'test', ZAPFLOW_TEST_MEMORY: '1' } });
assert.ifError(noModel.error);
assert.equal(noModel.status, 2);
assert.match(noModel.stderr, /Nenhum modelo foi chamado/);
assert.doesNotMatch(noModel.stdout + noModel.stderr, /cliente \d+\/\d+|aceita.{0,4}o comportamental/);
const nonLocal = spawnSync(process.execPath, [
  '--import', new URL('./lib/test-network-isolation.mjs', import.meta.url).href,
  fileURLToPath(new URL('./eval-clara-50.mjs', import.meta.url)),
  '--model=qwen3.5:9b',
], { encoding: 'utf8', timeout: 20000, env: { ...process.env, NODE_ENV: 'test', ZAPFLOW_TEST_MEMORY: '1', ZAPFLOW_TEST_OLLAMA_URL: 'https://example.invalid' } });
assert.ifError(nonLocal.error);
assert.equal(nonLocal.status, 1);
assert.match(nonLocal.stderr, /Use apenas um endpoint Ollama local/);
assert.doesNotMatch(nonLocal.stdout + nonLocal.stderr, /cliente \d+\/\d+|aceita.{0,4}o comportamental/);
console.log('OK: bloqueio do Ollama interrompe o EVAL sem pontuar o atendimento.');
