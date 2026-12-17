import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, db, getSetting, uid, aoAbrirUnidade, unidadeAtualId } from './db.mjs';
import { listOrderLines } from './order-lines.mjs';
import { pode } from './permissoes.mjs';
import { orderFinancialSummary } from './order-financial-workflow.mjs';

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
const requiresNames = `CASE WHEN json_valid(composition_json) THEN json_extract(composition_json, '$.personalizationRequired') END`;

function hasPersonalizationName(specs) {
  return [specs?.texto, specs?.name, specs?.nome].some((value) => typeof value === 'string' && value.trim().length > 0);
}

function assertPersonalizationNames(orderId, lineId) {
  const lines = db.prepare(`SELECT id, item_name, ordered_qty FROM order_lines WHERE order_id=? AND (? IS NULL OR id=?) AND ${requiresNames}`).all(orderId, lineId, lineId);
  const units = db.prepare('SELECT unit_index, specs_json FROM order_personalizations WHERE order_line_id=? AND unit_index BETWEEN 1 AND ?');
  for (const line of lines) {
    const named = units.all(line.id, line.ordered_qty).filter((unit) => Number.isInteger(unit.unit_index) && hasPersonalizationName(JSON.parse(unit.specs_json))).length;
    if (named < line.ordered_qty) fail(`Informe um nome por unidade de ${line.item_name} (${named} de ${line.ordered_qty} preenchidos).`, 409);
  }
}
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
export const artworkTasks = `
  WITH targets AS (
    SELECT order_line_id, personalization_id FROM artwork_versions
    UNION
    SELECT order_line_id, id FROM order_personalizations
    UNION
    SELECT l.id, NULL FROM order_lines l
    WHERE CASE WHEN json_valid(l.composition_json) THEN json_extract(l.composition_json, '$.artworkApprovalRequired') END
      AND NOT EXISTS (SELECT 1 FROM order_personalizations p WHERE p.order_line_id=l.id)
  )
  SELECT l.order_id AS orderId, l.id AS lineId, t.personalization_id AS personalizationId,
    v.id AS versionId, l.item_name, o.customer_name, COALESCE(v.status, 'create') AS status,
    CASE WHEN json_valid(l.composition_json) THEN json_extract(l.composition_json, '$.artworkApprovalRequired') END AS required
  FROM targets t JOIN order_lines l ON l.id=t.order_line_id JOIN orders o ON o.id=l.order_id
  LEFT JOIN artwork_versions v ON v.id=(
    SELECT newest.id FROM artwork_versions newest
    WHERE newest.order_line_id=l.id AND newest.personalization_id IS t.personalization_id
    ORDER BY newest.version_no DESC LIMIT 1
  )`;

export function assertProductionAssetsReady(orderId, toStage, lineId = null) {
  if (['recebido', 'preparo', 'aprovacao', 'cancelado'].includes(toStage)) return;
  const pending = db.prepare(`SELECT 1 FROM (${artworkTasks}) WHERE orderId=? AND (? IS NULL OR lineId=?)
    AND status!='approved' AND (required OR status!='create') LIMIT 1`).get(orderId, lineId, lineId);
  if (pending) fail('Aprovação de arte pendente para iniciar a produção.', 409);
  assertPersonalizationNames(orderId, lineId);
}

const WINANSI_EXTRA = { '\u20AC': '\x80', '\u201A': '\x82', '\u0192': '\x83', '\u201E': '\x84', '\u2026': '\x85', '\u2020': '\x86', '\u2021': '\x87', '\u02C6': '\x88', '\u2030': '\x89', '\u0160': '\x8A', '\u2039': '\x8B', '\u0152': '\x8C', '\u017D': '\x8E', '\u2018': '\x91', '\u2019': '\x92', '\u201C': '\x93', '\u201D': '\x94', '\u2022': '\x95', '\u2013': '\x96', '\u2014': '\x97', '\u2122': '\x99', '\u0161': '\x9A', '\u203A': '\x9B', '\u0153': '\x9C', '\u017E': '\x9E', '\u0178': '\x9F' };
function pdfEscape(value) {
  return String(value ?? '').replace(/[^\x20-\x7e\xA0-\xFF]/g, (c) => WINANSI_EXTRA[c] || c.normalize('NFD').replace(/[\u0300-\u036f]/g, '') || '?')
    .replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}
function pdfColor(value, fallback) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(value || ''));
  const hex = match?.[1] || fallback;
  return [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
}
function money(cents) { return (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
function brazilDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
}
function wrappedLines(value, limit = 88) {
  const text = String(value ?? '').replace(/[\r\t]/g, ' ').replace(/\n+/g, ' ').trim();
  if (!text) return [''];
  const words = text.split(/\s+/); const lines = []; let line = '';
  for (const word of words) {
    if (word.length > limit) {
      if (line) { lines.push(line); line = ''; }
      for (let i = 0; i < word.length; i += limit) lines.push(word.slice(i, i + limit));
      continue;
    }
    if (line && `${line} ${word}`.length > limit) { lines.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}
function flattenSpecs(value, prefix = '') {
  if (value === null || value === undefined || value === '') return [];
  if (typeof value === 'boolean') return [];
  if (Array.isArray(value)) return value.flatMap((item, index) => flattenSpecs(item, prefix ? `${prefix} ${index + 1}` : ''));
  if (typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => {
    if (typeof item === 'boolean' || item == null || item === '') return [];
    const label = String(key).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/^./, (letter) => letter.toUpperCase());
    return flattenSpecs(item, prefix ? `${prefix} · ${label}` : label);
  });
  return [`${prefix ? `${prefix}: ` : ''}${String(value)}`];
}
function currentPersonalizations(orderId) {
  return db.prepare('SELECT p.*, l.item_name FROM order_personalizations p JOIN order_lines l ON l.id=p.order_line_id WHERE l.order_id=? ORDER BY l.created_at, p.unit_index').all(orderId).map((row) => {
    let specs = {}; try { specs = JSON.parse(row.specs_json || '{}'); } catch {}
    return { ...row, specs };
  });
}
function buildNativePdf({ title, customer = 'Cliente', reference, brand, paragraphs, footerNote = '' }) {
  const [pr, pg, pb] = pdfColor(brand.primary, '122F90');
  const [sr, sg, sb] = pdfColor(brand.secondary, 'FD6748');
  const pages = []; let commands = []; let y = 0;
  const text = (value, x, baseline, size = 10, color = '0.12 0.16 0.22', bold = false) =>
    `BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color} rg ${x} ${baseline} Td (${pdfEscape(value)}) Tj ET`;
  const beginPage = () => {
    commands = [`q 1 1 1 rg 0 0 595 842 re f Q`, text(brand.name || "D'ARTES", 48, 790, 23, `${pr.toFixed(3)} ${pg.toFixed(3)} ${pb.toFixed(3)}`, true), text(title.toUpperCase(), 48, 760, 11, `${sr.toFixed(3)} ${sg.toFixed(3)} ${sb.toFixed(3)}`, true), text(`Cliente  ${customer}`, 48, 735, 10, '0.12 0.16 0.22', true), text(reference, 48, 718, 9), `q ${sr.toFixed(3)} ${sg.toFixed(3)} ${sb.toFixed(3)} RG 1.6 w 48 704 m 547 704 l S Q`];
    y = 680;
  };
  const finishPage = () => { pages.push(commands); };
  beginPage();
  for (const paragraph of paragraphs) {
    if (paragraph?.type === 'table') {
      const [name, quantity, unitPrice, total] = paragraph.cells;
      if (y < 95) { finishPage(); beginPage(); }
      commands.push(`q 0.94 0.95 0.97 rg 48 ${y - 5} 499 20 re f Q`);
      commands.push(text(name, 54, y, 8, '0.12 0.16 0.22', true), text(quantity, 300, y, 8, '0.12 0.16 0.22', true), text(unitPrice, 356, y, 8, '0.12 0.16 0.22', true), text(total, 466, y, 8, '0.12 0.16 0.22', true));
      y -= 24; continue;
    }
    const { text: value, size = 10, leading = 15, gap = 5, tone = 'body', indent = 0 } = typeof paragraph === 'string' ? { text: paragraph } : paragraph;
    if (!String(value ?? '').trim()) { y -= gap; continue; }
    const color = tone === 'muted' ? '0.38 0.41 0.46' : tone === 'accent' ? `${pr.toFixed(3)} ${pg.toFixed(3)} ${pb.toFixed(3)}` : tone === 'highlight' ? `${sr.toFixed(3)} ${sg.toFixed(3)} ${sb.toFixed(3)}` : '0.12 0.16 0.22';
    const bold = ['heading', 'accent', 'highlight'].includes(tone);
    for (const line of wrappedLines(value, 88)) {
      if (y < 70) { finishPage(); beginPage(); }
      commands.push(text(line, 48 + indent, y, size, color, bold)); y -= leading;
    }
    y -= gap;
  }
  if (footerNote) for (const line of wrappedLines(footerNote, 95)) {
    if (y < 70) { finishPage(); beginPage(); }
    commands.push(text(line, 48, y, 8, '0.35 0.38 0.42')); y -= 11;
  }
  finishPage();
  const pageCount = pages.length; const pageRefs = pages.map((_p, i) => 3 + i); const contentStart = 3 + pageCount; const fontRef = contentStart + pageCount;
  pages.forEach((page, index) => { page.push('q 0.82 0.84 0.88 RG 0.6 w 48 48 m 547 48 l S Q'); page.push(text(`${brand.name || "D'ARTES"}  ·  ${title}  ·  Página ${index + 1} de ${pageCount}`, 48, 32, 8, '0.35 0.38 0.42')); });
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pageRefs.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >>`];
  for (let i = 0; i < pageCount; i += 1) objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontRef} 0 R /F2 ${fontRef + 1} 0 R >> >> /Contents ${contentStart + i} 0 R >>`);
  for (const page of pages) { const stream = page.join('\n'); objects.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`); }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(pdf, 'latin1')); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n `).join('\n')}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
function proposalPdf(proposalId, { includeValues = true } = {}) {
  const proposal = db.prepare('SELECT p.*, c.name AS customer_name FROM proposals p JOIN contacts c ON c.id=p.contact_id WHERE p.id=?').get(proposalId);
  if (!proposal) fail('Orçamento não encontrado.', 404);
  const brand = { ...DEFAULT_BRAND, ...(getSetting('brand_config', {}) || {}) };
  const content = String(proposal.content_md || '').replace(/^#{1,6}\s+/gm, '').replace(/\*\*(.*?)\*\*/g, '$1').replace(/\*(.*?)\*/g, '$1').replace(/`([^`]+)`/g, '$1');
  const items = db.prepare('SELECT * FROM proposta_itens WHERE proposal_id=? ORDER BY ordem, rowid').all(proposalId);
  const paragraphs = [{ text: proposal.title, size: 13, leading: 18, gap: 9 }, `Código: ${proposal.id}`, `Data: ${brazilDate(proposal.created_at)}`];
  for (const [index, item] of items.entries()) {
    paragraphs.push({ text: `${index + 1}. ${item.nome}`, size: 10, leading: 15, gap: 2 });
    if (item.descricao) paragraphs.push({ text: `Descrição: ${item.descricao}`, size: 9, leading: 13, gap: 2 });
    if (!internal && includeValues) { paragraphs.push({ type: 'table', cells: ['ITEM', 'QTD.', 'UNITÁRIO', 'TOTAL'] }); paragraphs.push({ type: 'table', cells: [String(line.item_name || 'Item').slice(0, 37), `${Number(line.ordered_qty || 0)} ${line.unit || 'un'}`, money(line.unit_price_cents), money(line.line_total_cents)] }); } else paragraphs.push(`Quantidade: ${Number(line.ordered_qty || 0)} ${line.unit || 'un'}`);
    if (includeValues) paragraphs.push(`Valor unitário: ${money(item.preco_unit_cents)} · Desconto: ${money(item.desconto_cents)} · Total: ${money(item.total_cents)}`);
    paragraphs.push('');
  }
  if (!items.length && proposal.product_id) {
    const product = db.prepare('SELECT name FROM products WHERE id=?').get(proposal.product_id);
    if (product) paragraphs.push({ text: `Produto: ${product.name}`, size: 10, leading: 15 });
  }
  if (includeValues) paragraphs.push(`Valor do orçamento: ${Number(proposal.amount || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`);
  paragraphs.push('', ...content.split(/\n\s*\n/).flatMap((paragraph) => [{ text: paragraph.replace(/\n/g, ' '), leading: 15, gap: 7 }]));
  return buildNativePdf({ title: 'Orçamento comercial', customer: proposal.customer_name || 'Cliente', reference: `Proposta: ${proposal.id}`, brand, paragraphs });
}
function orderPdf(orderId, kind, { includeValues = true, includeCosts = true } = {}) {
  const order = orderFor(orderId); if (!order) fail('Pedido não encontrado.', 404);
  const lines = listOrderLines(orderId); const internal = kind === 'internal'; const brand = { ...DEFAULT_BRAND, ...(getSetting('brand_config', {}) || {}) };
  const title = kind === 'quotation' ? 'Orçamento comercial' : internal ? 'Ordem de serviço interna' : 'Ordem de serviço do cliente';
  const paragraphs = []; const personalizations = internal ? currentPersonalizations(orderId) : [];
  for (const [index, line] of lines.entries()) {
    paragraphs.push({ text: `${index + 1}. ${line.item_name || 'Item'}`, size: 11, leading: 16, gap: 3, tone: 'heading' });
    if (!internal && includeValues) { paragraphs.push({ type: 'table', cells: ['ITEM', 'QTD.', 'UNITÁRIO', 'TOTAL'] }); paragraphs.push({ type: 'table', cells: [String(line.item_name || 'Item').slice(0, 37), `${Number(line.ordered_qty || 0)} ${line.unit || 'un'}`, money(line.unit_price_cents), money(line.line_total_cents)] }); } else paragraphs.push(`Quantidade: ${Number(line.ordered_qty || 0)} ${line.unit || 'un'}`);
    if (internal) {
      if (includeCosts) {
        const unitCost = line.unit_cost_cents === null ? null : Number(line.unit_cost_cents);
        paragraphs.push(unitCost === null ? 'Custo unitário: não informado' : `Custo unitário: ${money(unitCost)} · Custo total: ${money(unitCost * Number(line.ordered_qty || 0))}`);
      }
      let composition = []; try { composition = flattenSpecs(JSON.parse(line.composition_json || '[]')); } catch {}
      for (const spec of composition) paragraphs.push({ text: spec.replace(/^Specification:\s*/i, ""), leading: 13, gap: 1 });
      for (const personalization of personalizations.filter((p) => p.order_line_id === line.id)) {
        
        const specs = flattenSpecs(personalization.specs); if (specs.length) paragraphs.push({ text: `Unidade ${personalization.unit_index}  ·  ${specs.join('  ·  ')}`, size: 9, leading: 13, gap: 2, indent: 8 });
      }
    } else if (includeValues) {
      paragraphs.push(`Valor unitário: ${money(line.unit_price_cents)} · Total do item: ${money(line.line_total_cents)}`);
    }
    paragraphs.push('');
  }
  if (internal) {
    const operational = [order.deadline_at ? `Prazo combinado: ${brazilDate(order.deadline_at)}` : '', order.expected_delivery_at ? `Previsão de entrega: ${brazilDate(order.expected_delivery_at)}` : '', order.event_date ? `Data do evento: ${brazilDate(order.event_date)}` : '', order.delivery_address ? `Entrega em: ${order.delivery_address}` : '', order.delivery_instructions ? `Instruções de entrega: ${order.delivery_instructions}` : ''].filter(Boolean);
    if (operational.length) paragraphs.unshift(...operational);
    if (includeCosts) {
      const costLines = lines.filter((line) => line.unit_cost_cents !== null);
      const directCosts = db.prepare('SELECT amount_cents, status FROM order_direct_costs WHERE order_id=?').all(orderId);
      const totalCost = costLines.reduce((sum, line) => sum + Number(line.unit_cost_cents) * Number(line.ordered_qty || 0), 0) + directCosts.filter((cost) => cost.status === 'confirmed').reduce((sum, cost) => sum + Number(cost.amount_cents || 0), 0);
      paragraphs.push(`Custo total conhecido: ${money(totalCost)}`);
      const missing = lines.length - costLines.length;
      const pendingDirect = directCosts.filter((cost) => cost.status !== 'confirmed').length;
      if (missing || pendingDirect) paragraphs.push(`Custos pendentes: ${missing} item(ns) sem custo e ${pendingDirect} custo(s) direto(s) pendente(s)`);
    }
    if (order.notes) paragraphs.push({ text: `Notas internas: ${order.notes}`, size: 9, leading: 13, gap: 4 });
    const states = latestArtwork(orderId).reduce((latest, version) => {
      const key = `${version.order_line_id}:${version.personalization_id || ''}`;
      if (!latest.has(key) || Number(version.version_no) > Number(latest.get(key).version_no)) latest.set(key, version);
      return latest;
    }, new Map());
    if (states.size) paragraphs.push(`Status da arte atual: ${[...states.values()].map((version) => `${version.item_name || version.order_line_id}: ${version.status}`).join(' · ')}`);
  } else if (includeValues) {
    if (Number(order.discount_cents || 0) || Number(order.freight_cents || 0)) paragraphs.push(`Subtotal: ${money(order.subtotal_cents)}`, `Desconto: ${money(order.discount_cents)}`, `Frete: ${money(order.freight_cents)}`);
    const financial = orderFinancialSummary(orderId);
    paragraphs.push({ text: `TOTAL AO CLIENTE  ${money(Math.round(Number(order.total_amount || 0) * 100))}`, size: 14, leading: 20, tone: 'highlight', gap: 5 });
    const deposit = Number(financial?.terms?.depositRequiredCents || 0);
    if (deposit) paragraphs.push(`Sinal combinado: ${money(deposit)}`);
    paragraphs.push(`Valor recebido: ${money(financial?.receivedCents || 0)}`, { text: `Saldo a receber: ${money(financial?.outstandingCents || 0)}`, size: 11, leading: 16, tone: 'accent', gap: 8 });
  }
  const deliveryInfo = [order.expected_delivery_at ? `Previsão de entrega: ${brazilDate(order.expected_delivery_at)}` : '', order.delivery_address ? `Endereço de entrega: ${order.delivery_address}` : '', order.delivery_instructions ? `Instruções de entrega: ${order.delivery_instructions}` : ''].filter(Boolean);
  if (!internal && deliveryInfo.length) paragraphs.push(...deliveryInfo);
  return buildNativePdf({ title, customer: order.customer_name || 'Cliente', reference: `Pedido: ${order.id}`, brand, paragraphs });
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
  app.post('/api/orders/:id/lines/:lineId/personalizations', (req, res) => {
    try {
      const line = lineFor(req.params.id, req.params.lineId);
      if (!line) fail('Linha do pedido não encontrada.', 404);
      const unitIndex = Number(req.body?.unitIndex);
      if (!Number.isInteger(unitIndex) || unitIndex < 1 || unitIndex > Number(line.ordered_qty)) fail('Unidade personalizada fora da quantidade do item.');
      const specs = req.body?.specs || {};
      const named = hasPersonalizationName(specs);
      const required = db.prepare(`SELECT ${requiresNames} AS required FROM order_lines WHERE id=?`).get(line.id).required;
      if (required && !named) fail('Informe o nome da unidade personalizada.');

      const existing = db.prepare('SELECT * FROM order_personalizations WHERE order_line_id=? AND unit_index=?').get(line.id, unitIndex);
      const now = new Date().toISOString();
      if (existing) {
        const previousSpecs = JSON.parse(existing.specs_json);
        if (hasPersonalizationName(previousSpecs) || !named) fail('Já existe uma personalização para esta unidade.', 409);
        const corrected = { ...previousSpecs, ...specs };
        db.prepare('UPDATE order_personalizations SET specs_json=?, updated_at=? WHERE id=?').run(JSON.stringify(corrected), now, existing.id);
        return res.json({ ok: true, personalization: { ...existing, specs_json: JSON.stringify(corrected), specs: corrected, updated_at: now } });
      }
      const id = uid('pers');
      db.prepare('INSERT INTO order_personalizations (id, order_line_id, unit_index, specs_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, line.id, unitIndex, JSON.stringify(specs), now, now);
      res.status(201).json({ ok: true, personalization: { id, order_line_id: line.id, unit_index: unitIndex, specs, created_at: now } });
    } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); }
  });
  app.get('/api/orders/:id/personalizations', (req, res) => { if (!orderFor(req.params.id)) return res.status(404).json({ ok: false, error: 'Pedido não encontrado.' }); const rows = db.prepare('SELECT p.* FROM order_personalizations p JOIN order_lines l ON l.id = p.order_line_id WHERE l.order_id = ? ORDER BY l.id, p.unit_index').all(req.params.id).map((p) => ({ ...p, specs: JSON.parse(p.specs_json || '{}') })); res.json({ ok: true, personalizations: rows }); });
  app.get('/api/orders/:id/artwork', (req, res) => { if (!orderFor(req.params.id)) return res.status(404).json({ ok: false, error: 'Pedido não encontrado.' }); res.json({ ok: true, artwork: latestArtwork(req.params.id) }); });
  app.post('/api/orders/:id/lines/:lineId/artwork-versions', (req, res) => { try { const line = lineFor(req.params.id, req.params.lineId); if (!line) fail('Linha do pedido não encontrada.', 404); const personalizationId = req.body?.personalizationId ? String(req.body.personalizationId) : null; if (personalizationId && !db.prepare('SELECT id FROM order_personalizations WHERE id = ? AND order_line_id = ?').get(personalizationId, line.id)) fail('Personalização inválida.', 404); const attachmentId = req.body?.attachmentId || null; if (attachmentId && !db.prepare('SELECT 1 FROM order_attachments WHERE id=? AND order_id=? AND (order_line_id IS NULL OR order_line_id=?)').get(attachmentId, req.params.id, line.id)) fail('Anexo inválido para este item.', 404); const latest = db.prepare('SELECT MAX(version_no) AS n FROM artwork_versions WHERE order_line_id = ? AND personalization_id IS ?').get(line.id, personalizationId)?.n || 0; const id = uid('art'); const now = new Date().toISOString(); db.prepare('INSERT INTO artwork_versions (id, order_line_id, personalization_id, version_no, attachment_id, status, created_by, created_at, observations) VALUES (?, ?, ?, ?, ?, \'pending\', ?, ?, ?)').run(id, line.id, personalizationId, Number(latest) + 1, attachmentId, actor(req), now, String(req.body?.observations || '')); res.status(201).json({ ok: true, artwork: db.prepare('SELECT * FROM artwork_versions WHERE id = ?').get(id) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
  app.post('/api/orders/:id/artwork/:versionId/review', (req, res) => { try { const v = db.prepare('SELECT av.* FROM artwork_versions av JOIN order_lines l ON l.id = av.order_line_id WHERE av.id = ? AND l.order_id = ?').get(req.params.versionId, req.params.id); if (!v) fail('Versão de arte não encontrada.', 404); const action = String(req.body?.action || ''); const status = { approved: 'approved', rejected: 'rejected', revision_requested: 'revision_requested' }[action]; if (!status) fail('Ação de aprovação inválida.'); const now = new Date().toISOString(); db.exec('BEGIN'); try { db.prepare('UPDATE artwork_versions SET status = ? WHERE id = ?').run(status, v.id); db.prepare('INSERT INTO artwork_events (id, artwork_version_id, action, actor, observations, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(uid('artev'), v.id, action, actor(req), String(req.body?.observations || ''), now); db.exec('COMMIT'); } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; } res.json({ ok: true, artwork: db.prepare('SELECT * FROM artwork_versions WHERE id = ?').get(v.id) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
  app.get('/api/proposals/:id/documents/quotation', (req, res) => {
    try {
      const pdf = proposalPdf(req.params.id, { includeValues: req.authType !== 'session' || req.permissoes?.verValores !== false });
      res.type('application/pdf').set('Content-Disposition', `attachment; filename="quotation-${req.params.id}.pdf"`).send(pdf);
    } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); }
  });
  for (const [suffix, kind] of [['quotation', 'quotation'], ['service-order', 'customer'], ['internal-service-order', 'internal']]) {
    app.get(`/api/orders/:id/documents/${suffix}`, (req, res) => {
      try {
        const canSeeCosts = req.authType !== 'session' || (pode(req.permissoes, 'financeiro', 'ver') && req.permissoes?.verValores !== false);
        const pdf = orderPdf(req.params.id, kind, { includeValues: req.authType !== 'session' || req.permissoes?.verValores !== false, includeCosts: canSeeCosts });
        res.type('application/pdf').set('Content-Disposition', `attachment; filename="${suffix}-${req.params.id}.pdf"`).send(pdf);
      } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); }
    });
  }
}
