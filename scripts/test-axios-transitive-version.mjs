import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
for (const name of ['@whiskeysockets/baileys', 'msedge-tts']) {
  const fromConsumer = createRequire(require.resolve(name));
  const axios = fromConsumer('axios');
  const [major, minor] = axios.VERSION.split('.').map(Number);
  assert.ok(major === 1 && minor >= 22, `${name}: Axios corrigido esperado, instalado ${axios.VERSION}`);
  await import(name);
  console.log(`PASS ${name}: Axios ${axios.VERSION}; modulo carregado.`);
}
