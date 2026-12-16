import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, db, getSetting, uid, aoAbrirUnidade, unidadeAtualId } from './db.mjs';
import { listOrderLines } from './order-lines.mjs';

const ASSET_DIR = path.join(DATA_DIR, 'media', 'orders');
const MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_BRAND = { name: "D'ARTES", primary: '#122F90', secondary: '#FD6748', background: '#FDF8EB' };

export function initOrderAssetsSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS order_attachments (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, order_line_id TEXT,
      filename TEXT NOT NULL, mime TEXT NOT NULL, size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL, storage_relpath TEXT NOT NULL, actor TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_order_attachments_order ON order_attachments(order_id, created_at);
    CREATE TABLE IF NOT EXISTS order_personalizations (
      id TEXT PRIMARY KEY, order_line_id TEXT NOT NULL, unit_index INTEGER NOT NULL,
      specs_json TEXT NOT NULL DEFAULT '{}', artwork_version_id TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(order_line_id, unit_index)
    );
    CREATE TABLE IF NOT EXISTS artwork_versions (
      id TEXT PRIMARY KEY, order_line_id TEXT NOT NULL, personalization_id TEXT,
      version_no INTEGER NOT NULL, attachment_id TEXT, status TEXT NOT NULL DEFAULT 'pending',
      created_by TEXT NOT NULL, created_at TEXT NOT NULL, observations TEXT NOT NULL DEFAULT '',
      UNIQUE(order_line_id, personalization_id, version_no)
    );
    CREATE TABLE IF NOT EXISTS artwork_events (
      id TEXT PRIMARY KEY, artwork_version_id TEXT NOT NULL, action TEXT NOT NULL,
      actor TEXT NOT NULL, observations TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_artwork_line ON artwork_versions(order_line_id, version_no DESC);
  `);
}
aoAbrirUnidade(initOrderAssetsSchema);

function actor(req) { return String(req.authUser?.email || req.authUser?.name || req.authUser?.id || 'owner'); }
function orderFor(id) { return db.prepare('SELECT * FROM orders WHERE id = ?').get(id); }
function lineFor(orderId, lineId) { return db.prepare('SELECT * FROM order_lines WHERE id = ? AND order_id = ?').get(lineId, orderId); }
function fail(message, statusCode = 400) { throw Object.assign(new Error(message), { statusCode }); }
function decodeDataUrl(value) {
  const m = String(value || '').match(/^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) fail('Arquivo deve ser um data URL base64 válido.');
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (!buf.length || buf.length > MAX_BYTES) fail('Arquivo vazio ou acima do limite de 10 MB.');
  return { mime: m[1].toLowerCase(), buf };
}
function validMagic(mime, buf) {
  if (mime === 'image/png') return buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (mime === 'image/jpeg') return buf.length >= 3 && buf.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  if (mime === 'application/pdf') return buf.subarray(0, 5).toString('ascii') === '%PDF-';
  return false;
}
function safeExt(mime) { return ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'application/pdf': 'pdf' })[mime]; }

function latestArtwork(orderId) {
  return db.prepare(`SELECT av.*, ol.order_id FROM artwork_versions av JOIN order_lines ol ON ol.id = av.order_line_id WHERE ol.order_id = ? ORDER BY av.created_at`).all(orderId);
}
export function assertArtworkAuthorized(orderId, lineId = null) {
  const versions = latestArtwork(orderId).filter((version) => !lineId || version.order_line_id === lineId);
  const latest = new Map();
  for (const v of versions) {
    const key = `${v.order_line_id}:${v.personalization_id || ''}`;
    if (!latest.has(key) || Number(v.version_no) > Number(latest.get(key).version_no)) latest.set(key, v);
  }
  const pending = [...latest.values()].filter((v) => v.status !== 'approved');
  if (pending.length) fail('Aprovação de arte pendente para iniciar a produção.', 409);
}

function htmlEscape(value) { return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function orderDocument(orderId, kind) {
  const order = orderFor(orderId); if (!order) fail('Pedido não encontrado.', 404);
  const lines = listOrderLines(orderId);
  const brand = { ...DEFAULT_BRAND, ...(getSetting('brand_config', {}) || {}) };
  const customer = htmlEscape(order.customer_name || 'Cliente');
  const internal = kind === 'internal';
  const title = kind === 'quotation' ? 'Orçamento comercial' : internal ? 'Ordem de serviço — Interna' : 'Ordem de serviço — Cliente';
  const rows = lines.map((l) => `<tr><td>${htmlEscape(l.item_name)}</td><td>${Number(l.ordered_qty)}</td><td>${internal ? `R$ ${(Number(l.unit_cost_cents || 0) / 100).toFixed(2)}` : `R$ ${(Number(l.unit_price_cents || 0) / 100).toFixed(2)}`}</td><td>R$ ${(Number(l.line_total_cents || 0) / 100).toFixed(2)}</td></tr>`).join('');
  const total = (Number(order.total_amount || 0)).toFixed(2);
  const privateBlock = internal ? `<p>Observações internas: ${htmlEscape(order.notes || '')}</p><p>Status de arte: ${latestArtwork(orderId).map((v) => htmlEscape(v.status)).join(', ') || 'não aplicável'}</p>` : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${htmlEscape(title)}</title><style>:root{--primary:${htmlEscape(brand.primary)};--secondary:${htmlEscape(brand.secondary)};--bg:${htmlEscape(brand.background)}}body{font-family:Arial,sans-serif;background:var(--bg);color:#172033;padding:32px}h1{color:var(--primary);border-bottom:4px solid var(--secondary)}table{width:100%;border-collapse:collapse}td,th{padding:8px;border-bottom:1px solid #ddd;text-align:left}</style></head><body><h1>${htmlEscape(brand.name)} · ${htmlEscape(title)}</h1><p>Cliente: ${customer}</p><p>Pedido: ${htmlEscape(order.id)}</p><table><thead><tr><th>Item</th><th>Qtd.</th><th>Valor unitário</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table><p><strong>Total: R$ ${total}</strong></p>${privateBlock}</body></html>`;
}

const WINANSI = { á: '\xE1', à: '\xE0', â: '\xE2', ã: '\xE3', ä: '\xE4', é: '\xE9', ê: '\xEA', ë: '\xEB', í: '\xED', î: '\xEE', ï: '\xEF', ó: '\xF3', ô: '\xF4', õ: '\xF5', ö: '\xF6', ú: '\xFA', û: '\xFB', ü: '\xFC', ç: '\xE7', Á: '\xC1', À: '\xC0', Â: '\xC2', Ã: '\xC3', É: '\xC9', Ê: '\xCA', Í: '\xCD', Ó: '\xD3', Ô: '\xD4', Õ: '\xD5', Ú: '\xDA', Ç: '\xC7', '—': '\x97', '’': '\x92' };
function pdfEscape(value) { return String(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)').replace(/[^\x20-\x7e\xA0-\xFF]/g, (c) => WINANSI[c] || '?'); }
function orderPdf(orderId, kind) {
  const order = orderFor(orderId); if (!order) fail('Pedido não encontrado.', 404);
  const lines = listOrderLines(orderId); const internal = kind === 'internal'; const brand = { ...DEFAULT_BRAND, ...(getSetting('brand_config', {}) || {}) };
  const title = kind === 'quotation' ? 'Orçamento comercial' : internal ? 'Ordem de serviço - Interna' : 'Ordem de serviço - Cliente';
  const adjustmentLines = Number(order.discount_cents || 0) || Number(order.freight_cents || 0) ? [`Subtotal: R$ ${(Number(order.subtotal_cents || 0) / 100).toFixed(2)}`, `Desconto: R$ ${(Number(order.discount_cents || 0) / 100).toFixed(2)}`, `Frete: R$ ${(Number(order.freight_cents || 0) / 100).toFixed(2)}`] : [];
  const text = [`${brand.name || 'ZapFlow'} - ZapFlow`, title, `Cliente: ${order.customer_name || 'Cliente'}`, `Pedido: ${order.id}`, '', ...lines.map((l) => `${l.item_name} | qtd ${l.ordered_qty} | R$ ${((internal ? Number(l.unit_cost_cents || 0) : Number(l.unit_price_cents || 0)) / 100).toFixed(2)} | total R$ ${(Number(l.line_total_cents || 0) / 100).toFixed(2)}`), '', ...adjustmentLines, `Total: R$ ${Number(order.total_amount || 0).toFixed(2)}`];
  if (internal) text.push(`Observacoes internas: ${order.notes || ''}`);
  const commands = ['BT', '/F1 11 Tf', '50 790 Td', ...text.flatMap((line, i) => [`(${pdfEscape(line)}) Tj`, i < text.length - 1 ? '0 -18 Td' : '']), 'ET'].join('\n');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${Buffer.byteLength(commands, 'latin1')} >>\nstream\n${commands}\nendstream`];
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  let pdf = '%PDF-1.4\n'; const offsets = [0]; objects.forEach((obj, i) => { offsets.push(Buffer.byteLength(pdf, 'latin1')); pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`; }); const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n `).join('\n')}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

export function registerOrderAssetRoutes(app) {
  app.post('/api/orders/:id/attachments', (req, res) => {
    try {
      const order = orderFor(req.params.id); if (!order) fail('Pedido não encontrado.', 404);
      const { mime, buf } = decodeDataUrl(req.body?.dataUrl);
      if (!safeExt(mime) || !validMagic(mime, buf)) fail('Tipo ou conteúdo de arquivo não permitido.');
      const id = uid('att'); const ext = safeExt(mime); const filename = path.basename(String(req.body?.filename || `arquivo.${ext}`)).replace(/[^\w. -]/g, '_').slice(0, 120) || `arquivo.${ext}`;
      const lineId = req.body?.orderLineId ? String(req.body.orderLineId) : null;
      if (lineId && !lineFor(order.id, lineId)) fail('Linha do pedido inválida.', 404);
      const rel = path.join(String(unidadeAtualId()), order.id, `${id}.${ext}`); const full = path.join(ASSET_DIR, rel); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, buf, { mode: 0o600 });
      const now = new Date().toISOString(); const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      db.prepare('INSERT INTO order_attachments (id, order_id, order_line_id, filename, mime, size_bytes, sha256, storage_relpath, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, order.id, lineId, filename, mime, buf.length, sha256, rel, actor(req), now);
      res.json({ ok: true, attachment: { id, order_id: order.id, order_line_id: lineId, filename, mime, size_bytes: buf.length, sha256, created_at: now } });
    } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); }
  });
  app.get('/api/orders/:id/attachments', (req, res) => { const order = orderFor(req.params.id); if (!order) return res.status(404).json({ ok: false, error: 'Pedido não encontrado.' }); res.json({ ok: true, attachments: db.prepare('SELECT id, order_id, order_line_id, filename, mime, size_bytes, sha256, created_at FROM order_attachments WHERE order_id = ? ORDER BY created_at').all(order.id) }); });
  app.get('/api/orders/:id/attachments/:attachmentId', (req, res) => {
    const a = db.prepare('SELECT * FROM order_attachments WHERE id = ? AND order_id = ?').get(req.params.attachmentId, req.params.id);
    if (!a) return res.status(404).json({ ok: false, error: 'Anexo não encontrado.' });
    const full = path.resolve(ASSET_DIR, a.storage_relpath);
    if (!full.startsWith(`${path.resolve(ASSET_DIR)}${path.sep}`) || !fs.existsSync(full)) return res.status(404).json({ ok: false, error: 'Arquivo não encontrado.' });
    const bytes = fs.readFileSync(full);
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== a.sha256) {
      return res.status(409).json({ ok: false, error: 'Anexo corrompido. Restaure o arquivo do backup.' });
    }
    res.type(a.mime); res.setHeader('Content-Disposition', `attachment; filename="${a.filename.replace(/"/g, '')}"`); res.send(bytes);
  });
  app.post('/api/orders/:id/lines/:lineId/personalizations', (req, res) => { try { const line = lineFor(req.params.id, req.params.lineId); if (!line) fail('Linha do pedido não encontrada.', 404); const unitIndex = Number(req.body?.unitIndex); if (!Number.isInteger(unitIndex) || unitIndex < 1 || unitIndex > Number(line.ordered_qty)) fail('Unidade personalizada fora da quantidade do item.'); const id = uid('pers'); const now = new Date().toISOString(); db.prepare('INSERT INTO order_personalizations (id, order_line_id, unit_index, specs_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, line.id, unitIndex, JSON.stringify(req.body?.specs || {}), now, now); res.status(201).json({ ok: true, personalization: { id, order_line_id: line.id, unit_index: unitIndex, specs: req.body?.specs || {}, created_at: now } }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
  app.get('/api/orders/:id/personalizations', (req, res) => { if (!orderFor(req.params.id)) return res.status(404).json({ ok: false, error: 'Pedido não encontrado.' }); const rows = db.prepare('SELECT p.* FROM order_personalizations p JOIN order_lines l ON l.id = p.order_line_id WHERE l.order_id = ? ORDER BY l.id, p.unit_index').all(req.params.id).map((p) => ({ ...p, specs: JSON.parse(p.specs_json || '{}') })); res.json({ ok: true, personalizations: rows }); });
  app.get('/api/orders/:id/artwork', (req, res) => { if (!orderFor(req.params.id)) return res.status(404).json({ ok: false, error: 'Pedido não encontrado.' }); res.json({ ok: true, artwork: latestArtwork(req.params.id) }); });
  app.post('/api/orders/:id/lines/:lineId/artwork-versions', (req, res) => { try { const line = lineFor(req.params.id, req.params.lineId); if (!line) fail('Linha do pedido não encontrada.', 404); const personalizationId = req.body?.personalizationId ? String(req.body.personalizationId) : null; if (personalizationId && !db.prepare('SELECT id FROM order_personalizations WHERE id = ? AND order_line_id = ?').get(personalizationId, line.id)) fail('Personalização inválida.', 404); const latest = db.prepare('SELECT MAX(version_no) AS n FROM artwork_versions WHERE order_line_id = ? AND personalization_id IS ?').get(line.id, personalizationId)?.n || 0; const id = uid('art'); const now = new Date().toISOString(); db.prepare('INSERT INTO artwork_versions (id, order_line_id, personalization_id, version_no, attachment_id, status, created_by, created_at, observations) VALUES (?, ?, ?, ?, ?, \'pending\', ?, ?, ?)').run(id, line.id, personalizationId, Number(latest) + 1, req.body?.attachmentId || null, actor(req), now, String(req.body?.observations || '')); res.status(201).json({ ok: true, artwork: db.prepare('SELECT * FROM artwork_versions WHERE id = ?').get(id) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
  app.post('/api/orders/:id/artwork/:versionId/review', (req, res) => { try { const v = db.prepare('SELECT av.* FROM artwork_versions av JOIN order_lines l ON l.id = av.order_line_id WHERE av.id = ? AND l.order_id = ?').get(req.params.versionId, req.params.id); if (!v) fail('Versão de arte não encontrada.', 404); const action = String(req.body?.action || ''); const status = { approved: 'approved', rejected: 'rejected', revision_requested: 'revision_requested' }[action]; if (!status) fail('Ação de aprovação inválida.'); const now = new Date().toISOString(); db.exec('BEGIN'); try { db.prepare('UPDATE artwork_versions SET status = ? WHERE id = ?').run(status, v.id); db.prepare('INSERT INTO artwork_events (id, artwork_version_id, action, actor, observations, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(uid('artev'), v.id, action, actor(req), String(req.body?.observations || ''), now); db.exec('COMMIT'); } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; } res.json({ ok: true, artwork: db.prepare('SELECT * FROM artwork_versions WHERE id = ?').get(v.id) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
  for (const [suffix, kind] of [['quotation', 'quotation'], ['service-order', 'customer'], ['internal-service-order', 'internal']]) app.get(`/api/orders/:id/documents/${suffix}`, (req, res) => { try { const pdf = orderPdf(req.params.id, kind); res.type('application/pdf').set('Content-Disposition', `attachment; filename="${suffix}-${req.params.id}.pdf"`).send(pdf); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
}
