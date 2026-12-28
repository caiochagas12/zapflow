import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Este teste exige banco isolado em memoria.');
}

const { db } = await import('../server/db.mjs');
const { redeDb } = await import('../server/rede.mjs');
const { criarLink } = await import('../server/cliente-links.mjs');
const { registerClientePaginaRoutes } = await import('../server/cliente-pagina.mjs');

const now = new Date().toISOString();
const past = new Date(Date.now() - 86400_000).toISOString();
const fixture = (id, answered, expired) => {
  db.prepare('INSERT INTO avaliacoes (id, cliente_id, ref, tipo, pergunta, pedido_em, nota, respondido_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, 'cliente-ficticio', id, 'entrega', 'Avaliacao ficticia de teste', now, answered ? 8 : null, answered ? now : null);
  const token = criarLink({ tipo: 'avaliacao', refId: id, clienteId: 'cliente-ficticio' });
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  if (answered) redeDb.prepare('UPDATE rede_links_cliente SET usado_em = ? WHERE token_hash = ?').run(now, hash);
  if (expired) redeDb.prepare('UPDATE rede_links_cliente SET expira_em = ? WHERE token_hash = ?').run(past, hash);
  return { token, hash, id };
};

const app = express();
registerClientePaginaRoutes(app);
const server = await new Promise(resolve => {
  const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
});
const base = 'http://127.0.0.1:' + server.address().port;
const read = async item => {
  const res = await fetch(base + '/c/' + item.token);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  return { status: res.status, html: await res.text() };
};

try {
  const open = fixture('valid-open', false, false);
  const answered = fixture('valid-answered', true, false);
  const expiredOpen = fixture('expired-open', false, true);
  const expiredAnswered = fixture('expired-answered', true, true);
  const a = await read(open);
  assert.equal(a.status, 200);
  assert.match(a.html, /Avaliacao ficticia de teste/);
  assert.match(a.html, /Enviar nota/);
  const b = await read(answered);
  assert.equal(b.status, 200);
  assert.match(b.html, /Sua nota/);
  for (const item of [expiredOpen, expiredAnswered]) {
    const before = redeDb.prepare('SELECT * FROM rede_links_cliente WHERE token_hash = ?').get(item.hash);
    const result = await read(item);
    assert.equal(result.status, 410);
    assert.match(result.html, /Este link expirou/);
    assert.doesNotMatch(result.html, /Avaliacao ficticia de teste|Sua nota|<form|class="marca"/);
    const evaluation = db.prepare('SELECT * FROM avaliacoes WHERE id = ?').get(item.id);
    const submitted = await fetch(base + '/c/' + item.token, {
      method: 'POST',
      body: new URLSearchParams({ nota: '9' }),
    });
    assert.equal(submitted.status, 410);
    assert.equal(submitted.headers.get('cache-control'), 'no-store');
    assert.match(await submitted.text(), /Este link expirou/);
    assert.deepEqual(db.prepare('SELECT * FROM avaliacoes WHERE id = ?').get(item.id), evaluation);
    assert.deepEqual(redeDb.prepare('SELECT * FROM rede_links_cliente WHERE token_hash = ?').get(item.hash), before);
  }
  console.log('Validade de leitura dos links: estados vigentes e expirados, historico preservado.');
} finally {
  await new Promise(resolve => server.close(resolve));
}
