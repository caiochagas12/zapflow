import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const products = '/api/catalog/v3/products';
const image = async (background) => {
  const bytes = await sharp({ create: { width: 32, height: 24, channels: 3, background } }).withMetadata().png().toBuffer();
  return 'data:image/png;base64,' + bytes.toString('base64');
};
const red = await image('red');
const blue = await image('blue');
const { api, base, novoCliente, stop } = await startTestServer();
const ok = async (p, options, client = api) => {
  const r = await client(p, options);
  assert.ok(r.status < 300, p + ' => ' + r.status + ' ' + r.text.slice(0, 300));
  return r.json;
};
const photo = (id) => products + '/' + id + '/photo';
const save = (id, data, client = api, headers = {}) =>
  client(photo(id), { method: 'PUT', body: { photo_base64: data }, headers });
const raw = (p, client = api, headers = {}) =>
  fetch(base + p, { headers: { Cookie: client.cookies(), Origin: base, ...headers } });
const backup = () => raw('/api/backup-unidade/arquivo');
const decode = async (response) => JSON.parse(zlib.gunzipSync(Buffer.from(await response.arrayBuffer())).toString('utf8'));
try {
  const unit = (await ok('/api/rede')).unidadeAtual.id;
  const p = (await ok(products, { method: 'POST', body: { name: 'Caneca de teste', price: 28, image_url: 'https://example.invalid/caneca.png' } })).product;
  assert.equal(p.image_url, 'https://example.invalid/caneca.png');
  const first = await save(p.id, red);
  assert.equal(first.status, 200, 'upload local precisa existir e salvar: ' + first.status);
  const url = first.json.product.photo_url;
  assert.ok(url.startsWith(photo(p.id) + '?v='));
  assert.equal(first.json.product.image_url, p.image_url);
  const record = (await ok(products + '/' + p.id)).product;
  const listed = (await ok(products)).products.find(item => item.id === p.id);
  assert.equal(record.photo_url, url);
  assert.equal(listed.photo_url, url);
  assert.ok(!JSON.stringify(listed).includes(red.split(',')[1]));
  assert.equal((await fetch(base + url)).status, 401);
  const got = await raw(url);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'image/webp');
  assert.match(got.headers.get('cache-control') || '', /private.*no-store/);
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  const originalBytes = Buffer.from(await got.arrayBuffer());
  const sourceMeta = await sharp(Buffer.from(red.split(',')[1], 'base64')).metadata();
  assert.ok(sourceMeta.icc || sourceMeta.exif, 'a origem de teste deve ter metadados');
  const meta = await sharp(originalBytes).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 32);
  assert.equal(meta.height, 24);
  assert.equal(meta.exif, undefined);
  assert.equal(meta.icc, undefined);
  assert.equal((await save(p.id, red)).json.product.photo_url, url, 'retry da mesma foto idempotente');
  console.log('PASS_CATALOG_PHOTO_UPLOAD');

  for (const bad of [
    {},
    'not an image',
    red.replace('image/png', 'image/jpeg'),
    'data:image/svg+xml;base64,' + Buffer.from('<svg/>').toString('base64'),
    'data:image/png;base64,' + Buffer.alloc(15).toString('base64'),
  ]) {
    assert.equal((await save(p.id, bad)).status, 400);
  }
  const oversized = 'data:image/png;base64,' + Buffer.alloc(5 * 1024 * 1024 + 1, 1).toString('base64');
  assert.equal((await save(p.id, oversized)).status, 413);
  assert.equal((await ok(products + '/' + p.id)).product.photo_url, url);
  assert.deepEqual(Buffer.from(await (await raw(url)).arrayBuffer()), originalBytes);
  assert.equal((await save('prod_missing', blue)).status, 404);
  for (const format of ['jpeg', 'webp']) {
    const input = await sharp({ create: { width: 1700, height: 100, channels: 3, background: 'green' } }).toFormat(format).toBuffer();
    const saved = await save(p.id, 'data:image/' + format + ';base64,' + input.toString('base64'));
    assert.equal(saved.status, 200);
    const resized = await sharp(Buffer.from(await (await raw(saved.json.product.photo_url)).arrayBuffer())).metadata();
    assert.equal(resized.format, 'webp');
    assert.equal(resized.width, 1600);
    assert.equal(resized.height, 94);
  }
  assert.equal((await save(p.id, red)).json.product.photo_url, url);
  console.log('PASS_CATALOG_PHOTO_VALIDATION');

  const replaced = await save(p.id, blue);
  assert.equal(replaced.status, 200);
  const nextUrl = replaced.json.product.photo_url;
  assert.notEqual(nextUrl, url);
  assert.equal((await raw(url)).status, 404, 'foto substituida nao deve surgir pelo endereco anterior');
  const newBytes = Buffer.from(await (await raw(nextUrl)).arrayBuffer());
  assert.notDeepEqual(originalBytes, newBytes);
  assert.equal((await ok(products + '/' + p.id, { method: 'PATCH', body: { name: 'Caneca alterada' } })).product.photo_url, nextUrl);
  const file = await backup();
  assert.equal(file.status, 200);
  const archive = Buffer.from(await file.arrayBuffer());
  const parsed = JSON.parse(zlib.gunzipSync(archive).toString('utf8'));
  assert.equal(parsed.tabelas.catalog_product_photos.linhas.length, 1);
  assert.equal((await save(p.id, null)).status, 200);
  assert.equal((await raw(nextUrl)).status, 404);
  assert.equal((await ok(products + '/' + p.id)).product.photo_url, '');
  assert.equal((await ok(products + '/' + p.id)).product.image_url, p.image_url);
  const restored = await fetch(base + '/api/backup-unidade/restaurar', {
    method: 'POST', headers: { Cookie: api.cookies(), Origin: base, 'Content-Type': 'application/octet-stream', 'X-Senha': 'SenhaForte123' }, body: archive,
  });
  assert.equal(restored.status, 200, await restored.text());
  assert.deepEqual(Buffer.from(await (await raw(nextUrl)).arrayBuffer()), newBytes);
  console.log('PASS_CATALOG_PHOTO_BACKUP');

  const roles = (await ok('/api/rede/cargos')).cargos;
  const readerRole = roles.find(r => r.nome === 'Atendente');
  assert.ok(readerRole);
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Leitura catalogo', email: 'leitor@photo.test', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unit, cargoId: readerRole.id }] } });
  const reader = novoCliente();
  assert.equal((await reader.entrar('leitor@photo.test', 'SenhaForte123')).status, 200);
  assert.equal((await raw(nextUrl, reader, { 'x-zapflow-unidade': unit })).status, 200);
  assert.equal((await save(p.id, red, reader, { 'x-zapflow-unidade': unit })).status, 403);
  assert.equal((await save(p.id, null, reader, { 'x-zapflow-unidade': unit })).status, 403);

  const deniedRole = (await ok('/api/rede/cargos', { method: 'POST', body: { nome: 'Sem catalogo', icone: 'user-cog', cor: '#2563eb', permissoes: { modulos: { painel: ['ver'] } } } })).cargo;
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Sem catalogo', email: 'sem@photo.test', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unit, cargoId: deniedRole.id }] } });
  const denied = novoCliente();
  assert.equal((await denied.entrar('sem@photo.test', 'SenhaForte123')).status, 200);
  assert.equal((await raw(nextUrl, denied, { 'x-zapflow-unidade': unit })).status, 403);
  assert.equal((await save(p.id, red, denied, { 'x-zapflow-unidade': unit })).status, 403);

  const other = (await ok('/api/rede/empresas', { method: 'POST', body: { nome: 'Empresa isolada', unidade: { nome: 'Outro local', uf: 'PE' } } })).unidade.id;
  const header = { 'x-zapflow-unidade': other };
  assert.equal((await raw(nextUrl, api, header)).status, 404);
  assert.equal((await save(p.id, red, api, header)).status, 404);
  assert.equal((await raw(nextUrl, reader, header)).status, 403);
  assert.deepEqual(Buffer.from(await (await raw(nextUrl, api, { 'x-zapflow-unidade': unit })).arrayBuffer()), newBytes);
  console.log('PASS_CATALOG_PHOTO_ACL');

  const legacyCopy = { ...parsed, tabelas: { ...parsed.tabelas } };
  delete legacyCopy.tabelas.catalog_product_photos;
  const legacyArchive = zlib.gzipSync(Buffer.from(JSON.stringify(legacyCopy)));
  const oldRestored = await fetch(base + '/api/backup-unidade/restaurar', {
    method: 'POST', headers: { Cookie: api.cookies(), Origin: base, 'Content-Type': 'application/octet-stream', 'X-Senha': 'SenhaForte123', 'x-zapflow-unidade': unit }, body: legacyArchive,
  });
  assert.equal(oldRestored.status, 200);
  assert.equal((await raw(nextUrl, api, { 'x-zapflow-unidade': unit })).status, 404);
  assert.equal((await save(p.id, red, api, { 'x-zapflow-unidade': unit })).status, 200);
  await ok('/api/products/' + p.id, { method: 'DELETE', headers: { 'x-zapflow-unidade': unit } });
  assert.equal((await raw(url, api, { 'x-zapflow-unidade': unit })).status, 404);
  const afterDelete = await decode(await raw('/api/backup-unidade/arquivo', api, { 'x-zapflow-unidade': unit }));
  assert.equal(afterDelete.tabelas.catalog_product_photos.linhas.length, 0, 'fotos nao sobrevivem ao produto');
  console.log('PASS_CATALOG_PHOTO_CLEANUP');
} finally {
  stop();
}
