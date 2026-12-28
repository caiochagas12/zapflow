import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
try {
  const validCookies = api.cookies();
  const sessionName = validCookies.split('; ').find((cookie) => cookie.startsWith('zapflow_sid=')).split('=')[0];
  const incompleteEncoding = encodeURIComponent('é').slice(0, -1);
  const anonymous = novoCliente();
  const invalid = { headers: { Cookie: sessionName + '=' + incompleteEncoding } };

  const status = await anonymous('/api/auth/status', invalid);
  assert.equal(status.status, 200);
  assert.equal(status.json.authenticated, false);
  assert.equal(status.json.user, null);

  const valid = await api('/api/auth/status', { headers: { Cookie: validCookies + '; preference=' + incompleteEncoding } });
  assert.equal(valid.status, 200);
  assert.equal(valid.json.authenticated, true);

  const logout = await anonymous('/api/auth/logout', { ...invalid, method: 'POST' });
  assert.equal(logout.status, 200);
  assert.equal(logout.json.ok, true);

  assert.equal((await api('/api/auth/logout', { method: 'POST' })).status, 200);
  assert.equal((await api('/api/auth/status')).json.authenticated, false);
  assert.equal((await anonymous('/api/auth/status', { headers: { Cookie: validCookies } })).json.authenticated, false);
  console.log('OK: sessão inválida, cookies independentes, logout e revogação.');
} finally {
  stop();
}