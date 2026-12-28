import assert from 'node:assert/strict';
import { db, uid, unidadeAtualId } from '../server/db.mjs';
import '../server/carteira.mjs';
import { midiaNoAlcance } from '../server/alcance.mjs';
import { startTestServer } from './lib/servidor-de-teste.mjs';

assert.equal(process.env.ZAPFLOW_TEST_MEMORY, '1');
const now = new Date().toISOString();
const contact = uid('cnt');
const pessoa = uid('usr');
db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at, vendedor_id, atendente_id) VALUES (?, 'Fixture', '556600000671', 'novo', 'geral', 0, '{}', ?, ?, ?, ?)").run(contact, now, now, pessoa, pessoa);
const meta = { imageUrl: '/api/media/fixture.jpg', audioUrl: '/api/audio/fixture.ogg', fileUrl: '/api/media/fixture.pdf' };
db.prepare("INSERT INTO messages (id, contact_id, sender, body, meta_json, created_at) VALUES (?, ?, 'client', 'Fixture', ?, ?)").run(uid('msg'), contact, JSON.stringify(meta), now);
const req = (id, path) => ({
  authType: 'session', authUser: { id }, unidadeId: unidadeAtualId(), path,
  permissoes: { alcance: { conversas: 'meus' }, especiais: [] }
});
for (const url of Object.values(meta)) {
  const prefixo = url.startsWith('/api/audio/') ? '/api/audio' : '/api/media';
  const filename = url.slice(prefixo.length);
  assert.equal(midiaNoAlcance(req(pessoa, filename), prefixo), true, 'mídia da própria carteira');
  assert.equal(midiaNoAlcance(req(uid('usr'), filename), prefixo), false, 'política de carteira restrita');
}
assert.equal(midiaNoAlcance(req(pessoa, '/sem-vinculo.jpg'), '/api/media'), false);

const srv = await startTestServer();
try {
  const c = await srv.api('/api/contacts', { method: 'POST', body: { name: 'Fixture audio', phone: '556600000672' } });
  assert.equal(c.status, 200);
  const ogg = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(24)]).toString('base64');
  const uploaded = await srv.api('/api/contacts/' + c.json.id + '/audio-upload', { method: 'POST', body: { dataUrl: 'data:audio/ogg;base64,' + ogg, mode: 'simulate_client' } });
  assert.equal(uploaded.status, 200, uploaded.text);
  const raw = await srv.raw(uploaded.json.audioUrl);
  assert.equal(raw.status, 200, 'áudio criado continua disponível à conta autorizada');
  assert.equal(raw.headers.get('cache-control'), 'private, no-store');
  assert.equal(Buffer.from(await raw.arrayBuffer()).toString('base64'), ogg);
} finally {
  srv.stop();
}
console.log('PASS política de acesso à mídia e download autorizado de áudio.');
