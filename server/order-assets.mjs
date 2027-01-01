import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { DATA_DIR, db, getSetting, uid, aoAbrirUnidade, unidadeAtualId } from './db.mjs';
import { listOrderLines } from './order-lines.mjs';
import { pode } from './permissoes.mjs';
import { orderFinancialSummary } from './order-financial-workflow.mjs';
import { recordClaraProductionNotice, recordReviewedClaraProductionNotice } from './clara-production-notice.mjs';
import { recordClaraHomologationPixRequest } from './clara-pix-homologation.mjs';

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
    CREATE TABLE IF NOT EXISTS clara_artwork_approvals (
      version_id TEXT PRIMARY KEY, event_id TEXT NOT NULL, operator_id TEXT NOT NULL,
      source TEXT NOT NULL CHECK(source IN ('supplied_ready','customer_approved'))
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
  const encoded = m[2].replace(/\s+/g, '');
  const buf = Buffer.from(encoded, 'base64');
  if (encoded !== buf.toString('base64')) fail('Arquivo deve ser um data URL base64 válido.');
  if (!buf.length || buf.length > MAX_BYTES) fail('Arquivo vazio ou acima do limite de 10 MB.');
  return { mime: m[1].toLowerCase(), buf };
}
function validStructure(mime, buf) {
  if (mime === 'image/png') {
    if (!buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return false;
    let at = 8, hasData = false;
    while (at + 12 <= buf.length) {
      const len = buf.readUInt32BE(at), end = at + 12 + len;
      if (end > buf.length) return false;
      const type = buf.toString('ascii', at + 4, at + 8);
      if (!/^[A-Za-z]{4}$/.test(type) || crc32(buf.subarray(at + 4, end - 4)) !== buf.readUInt32BE(end - 4)) return false;
      if (at === 8) {
        if (type !== 'IHDR' || len !== 13 || !buf.readUInt32BE(at + 8) || !buf.readUInt32BE(at + 12)) return false;
      } else if (type === 'IHDR') return false;
      if (type === 'IDAT' && len) hasData = true;
      if (type === 'IEND') return hasData && len === 0 && end === buf.length;
      at = end;
    }
    return false;
  }
  if (mime === 'image/jpeg') {
    if (buf.length < 4 || buf.readUInt16BE(0) !== 0xffd8 || buf.readUInt16BE(buf.length - 2) !== 0xffd9) return false;
    let at = 2, frame = false;
    while (at + 4 <= buf.length - 2) {
      if (buf[at++] !== 0xff) return false;
      while (at < buf.length - 2 && buf[at] === 0xff) at++;
      const marker = buf[at++];
      if (at + 2 > buf.length - 2) return false;
      const len = buf.readUInt16BE(at);
      if (len < 2 || at + len > buf.length - 2) return false;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        if (len < 11 || !buf.readUInt16BE(at + 3) || !buf.readUInt16BE(at + 5)) return false;
        frame = true;
      }
      if (marker === 0xda) return frame && len >= 6 && at + len < buf.length - 2;
      at += len;
    }
    return false;
  }
  if (mime === 'application/pdf') {
    if (!/^%PDF-(?:1\.[0-7]|2\.0)(?:\r|\n)/.test(buf.toString('latin1', 0, 12))) return false;
    const tail = buf.toString('latin1', Math.max(0, buf.length - 4096));
    const match = tail.match(/startxref\s+(\d+)\s+%%EOF[\t\n\f\r ]*$/);
    if (!match) return false;
    const offset = Number(match[1]);
    return Number.isSafeInteger(offset) && offset > 0 && offset < buf.length &&
      /^(?:xref\b|\d+\s+\d+\s+obj\b)/.test(buf.toString('latin1', offset, Math.min(buf.length, offset + 80)));
  }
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

export function approvedClaraArtwork(orderId) {
  try { assertProductionAssetsReady(orderId,'em_producao'); } catch { return null; }
  const rows=db.prepare(`SELECT t.versionId,t.status,a.id attachmentId,a.sha256,a.storage_relpath,a.order_line_id attachmentLine,t.lineId,
    c.event_id,c.operator_id,c.source,e.action,e.id latestEvent
    FROM (${artworkTasks}) t LEFT JOIN artwork_versions v ON v.id=t.versionId
    LEFT JOIN order_attachments a ON a.id=v.attachment_id AND a.order_id=t.orderId
    LEFT JOIN clara_artwork_approvals c ON c.version_id=v.id
    LEFT JOIN artwork_events e ON e.id=(SELECT e2.id FROM artwork_events e2 WHERE e2.artwork_version_id=v.id ORDER BY e2.rowid DESC LIMIT 1)
    WHERE t.orderId=? ORDER BY t.lineId,t.personalizationId`).all(orderId);
  if(!rows.length||rows.some(r=>r.status!=='approved'||!r.attachmentId||(r.attachmentLine&&r.attachmentLine!==r.lineId)||!r.operator_id||r.action!=='approved'||r.latestEvent!==r.event_id||!['supplied_ready','customer_approved'].includes(r.source)))return null;
  for(const r of rows){
    const file=path.resolve(ASSET_DIR,r.storage_relpath);
    if(!file.startsWith(path.resolve(ASSET_DIR)+path.sep)||!fs.existsSync(file)||crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==r.sha256)return null;
  }
  return crypto.createHash('sha256').update(JSON.stringify(rows.map(r=>[r.versionId,r.attachmentId,r.sha256,r.event_id,r.operator_id,r.source]))).digest('hex');
}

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
function money(cents) { return `R$ ${(Number(cents || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; }
function brazilDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
}
function wrappedLines(value, limit = 49) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return [''];
  const width = (value) => [...value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')].reduce((sum, c) => sum + (/[MW@%&]/.test(c) ? 1 : /[A-Zwm]/.test(c) ? 0.8 : /[ilI.,:;!|' ]/.test(c) ? 0.35 : /[a-z0-9]/.test(c) ? 0.62 : 0.8), 0);
  const words = text.match(/R\$ [\d.,-]+|\S+/g); const lines = []; let line = '';
  for (const word of words) {
    if (width(word) > limit) {
      if (line) { lines.push(line); line = ''; }
      let chunk = '';
      for (const char of word) {
        if (width(chunk + char) > limit) { lines.push(chunk); chunk = ''; }
        chunk += char;
      }
      line = chunk;
      continue;
    }
    if (line && width(`${line} ${word}`) > limit) { lines.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}
function flattenSpecs(value, prefix = '') {
  if (value === null || value === undefined || value === '') return [];
  if (Array.isArray(value)) return value.flatMap((item, index) => flattenSpecs(item, prefix ? `${prefix} ${index + 1}` : `Item ${index + 1}`));
  if (typeof value === 'object') {
    const labels = { specification: 'Descrição', personalizationRequired: 'Personalização obrigatória', artworkApprovalRequired: 'Aprovação de arte obrigatória' };
    return Object.entries(value).flatMap(([key, item]) => {
      const label = labels[key] || key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/^./, (letter) => letter.toUpperCase());
      return flattenSpecs(item, prefix ? `${prefix} · ${label}` : label);
    });
  }
  return [`${prefix ? `${prefix}: ` : ''}${typeof value === 'boolean' ? (value ? 'Sim' : 'Não') : String(value)}`];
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
  const primary = `${pr.toFixed(3)} ${pg.toFixed(3)} ${pb.toFixed(3)}`;
  const accent = `${sr.toFixed(3)} ${sg.toFixed(3)} ${sb.toFixed(3)}`;
  const pages = []; let commands = []; let y = 0;
  const customerLines = wrappedLines(`Cliente: ${customer}`, 49);
  if (customerLines.length > 2) paragraphs = [`Cliente (nome completo): ${customer}`, ...paragraphs];
  const text = (value, x, baseline, size = 10, color = '0.12 0.16 0.22', bold = false) =>
    `BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color} rg ${x} ${baseline} Td (${pdfEscape(value)}) Tj ET`;
  const beginPage = () => {
    commands = [
      text(brand.name || "D'ARTES", 48, 790, 22, primary, true),
      text(title, 48, 762, 13, primary, true),
    ];
    y = 738;
    for (const line of customerLines.slice(0, 2)) { commands.push(text(line, 48, y, 10)); y -= 14; }
    commands.push(text(reference, 48, y, 9));
    y -= 14;
    commands.push(`q ${accent} RG 2 w 48 ${y} m 547 ${y} l S Q`);
    y -= 20;
  };
  const finishPage = () => { pages.push(commands); };
  beginPage();
  for (const paragraph of paragraphs) {
    const { text: value, size = 10, leading = 15, gap = 5, tone = 'body' } = typeof paragraph === 'string' ? { text: paragraph } : paragraph;
    if (!String(value ?? '').trim()) { y -= gap; continue; }
    const color = tone === 'heading' || tone === 'total' ? primary : '0.12 0.16 0.22';
    const lines = wrappedLines(value, Math.floor(499 / size));
    if (tone === 'heading' && y < 110) { finishPage(); beginPage(); }
    for (const line of lines) {
      if (y < 70) { finishPage(); beginPage(); }
      commands.push(text(line, 48, y, size, color, tone !== 'body'));
      y -= leading;
    }
    y -= gap;
  }
  if (footerNote) {
    for (const line of wrappedLines(footerNote, 62)) {
      if (y < 70) { finishPage(); beginPage(); }
      commands.push(text(line, 48, y, 8, '0.35 0.38 0.42')); y -= 11;
    }
  }
  finishPage();
  const pageCount = pages.length; const pageRefs = pages.map((_p, i) => 3 + i); const contentStart = 3 + pageCount; const fontRef = contentStart + pageCount;
  pages.forEach((page, index) => {
    page.push('q 0.82 0.84 0.88 RG 0.6 w 48 48 m 547 48 l S Q');
    page.push(text(`${brand.name || "D'ARTES"} · Página ${index + 1} de ${pageCount}`, 48, 32, 8, '0.35 0.38 0.42'));
  });
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pageRefs.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >>`];
  for (let i = 0; i < pageCount; i += 1) objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontRef} 0 R /F2 ${fontRef + 1} 0 R >> >> /Contents ${contentStart + i} 0 R >>`);
  for (const page of pages) {
    const stream = page.join('\n');
    objects.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
  }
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
  const paragraphs = [{ text: proposal.title, size: 13, leading: 18, gap: 9, tone: 'heading' }, `Código: ${proposal.id}`, `Data: ${brazilDate(proposal.created_at)}`];
  for (const [index, item] of items.entries()) {
    paragraphs.push({ text: `${index + 1}. ${item.nome}`, size: 11, leading: 16, gap: 3, tone: 'heading' });
    if (item.descricao) paragraphs.push({ text: `Descrição: ${item.descricao}`, size: 9, leading: 13, gap: 2 });
    paragraphs.push(`Quantidade: ${Number(item.quantidade || 0)} ${item.unidade || 'un'}`);
    if (includeValues) paragraphs.push(`Valor unitário: ${money(item.preco_unit_cents)}`, `Desconto: ${money(item.desconto_cents)} · Total: ${money(item.total_cents)}`);
    paragraphs.push('');
  }
  if (!items.length && proposal.product_id) {
    const product = db.prepare('SELECT name FROM products WHERE id=?').get(proposal.product_id);
    if (product) paragraphs.push({ text: `Produto: ${product.name}`, size: 10, leading: 15 });
  }
  if (includeValues) paragraphs.push({ text: `Valor do orçamento: ${money(Math.round(Number(proposal.amount || 0) * 100))}`, size: 13, leading: 18, tone: 'total' });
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
    paragraphs.push(`Quantidade: ${Number(line.ordered_qty || 0)} ${line.unit || 'un'}`);
    if (internal) {
      if (includeCosts) {
        const unitCost = line.unit_cost_cents === null ? null : Number(line.unit_cost_cents);
        paragraphs.push(unitCost === null ? 'Custo unitário: não informado' : `Custo unitário: ${money(unitCost)} · Custo total: ${money(unitCost * Number(line.ordered_qty || 0))}`);
      }
      let composition = []; try { composition = flattenSpecs(JSON.parse(line.composition_json || '[]')); } catch {}
      for (const spec of composition) paragraphs.push({ text: `Especificação técnica · ${spec}`, leading: 13, gap: 1 });
      for (const personalization of personalizations.filter((p) => p.order_line_id === line.id)) {
        const specs = flattenSpecs(personalization.specs);
        if (specs.length) paragraphs.push({ text: `Unidade ${personalization.unit_index} · ${specs.join(' · ')}`, size: 9, leading: 13, gap: 2 });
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
    const totalCents = Math.round(Number(order.total_amount || 0) * 100);
    paragraphs.push({ text: `Total ao cliente: ${money(totalCents)}`, size: 13, leading: 18, gap: 7, tone: 'total' });
    if (order.payment_policy_enforced) {
      const deposit = Number(order.deposit_required_cents || 0);
      if (deposit) paragraphs.push(`Sinal combinado: ${money(deposit)}`);
    }
    if (kind === 'customer' && includeCosts) {
      const financial = orderFinancialSummary(orderId);
      if (financial) {
        if (financial.revenueCents !== totalCents) paragraphs.push(`Valor líquido atualizado: ${money(financial.revenueCents)}`);
        paragraphs.push(`Valor recebido: ${money(financial.receivedCents)}`, { text: `Saldo a receber: ${money(financial.outstandingCents)}`, size: 11, leading: 16, tone: 'total' });
      }
    }
  }
  const deliveryInfo = [order.expected_delivery_at ? `Previsão de entrega: ${brazilDate(order.expected_delivery_at)}` : '', order.delivery_address ? `Endereço de entrega: ${order.delivery_address}` : '', order.delivery_instructions ? `Instruções de entrega: ${order.delivery_instructions}` : ''].filter(Boolean);
  if (!internal && deliveryInfo.length) paragraphs.push(...deliveryInfo);
  return buildNativePdf({ title, customer: order.customer_name || 'Cliente', reference: `Pedido: ${order.id}`, brand, paragraphs });
}
export function attachOrderFile(orderId, body, author, onRollback) {
  const order = orderFor(orderId); if (!order) fail('Pedido não encontrado.', 404);
  const { mime, buf } = decodeDataUrl(body?.dataUrl);
  if (!safeExt(mime) || !validStructure(mime, buf)) fail('Tipo ou conteúdo de arquivo não permitido.');
  const id = uid('att'); const ext = safeExt(mime); const filename = path.basename(String(body?.filename || `arquivo.${ext}`)).replace(/[^\w. -]/g, '_').slice(0, 120) || `arquivo.${ext}`;
  const lineId = body?.orderLineId ? String(body.orderLineId) : null;
  if (lineId && !lineFor(order.id, lineId)) fail('Linha do pedido inválida.', 404);
  const rel = path.join(String(unidadeAtualId()), order.id, `${id}.${ext}`); const full = path.join(ASSET_DIR, rel); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, buf, { mode: 0o600 });
  onRollback?.push(() => fs.rmSync(full, { force: true }));
  const now = new Date().toISOString(); const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  db.prepare('INSERT INTO order_attachments (id, order_id, order_line_id, filename, mime, size_bytes, sha256, storage_relpath, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, order.id, lineId, filename, mime, buf.length, sha256, rel, author, now);
  return { id, order_id: order.id, order_line_id: lineId, filename, mime, size_bytes: buf.length, sha256, created_at: now };
}

export function registerOrderAssetRoutes(app) {
  app.post('/api/orders/:id/attachments', (req, res) => {
    try {
      res.json({ ok: true, attachment: attachOrderFile(req.params.id, req.body, actor(req)) });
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
  app.post('/api/orders/:id/artwork/:versionId/review', (req, res) => { try { const v = db.prepare('SELECT av.* FROM artwork_versions av JOIN order_lines l ON l.id = av.order_line_id WHERE av.id = ? AND l.order_id = ?').get(req.params.versionId, req.params.id); if (!v) fail('Versão de arte não encontrada.', 404); const action = String(req.body?.action || ''); const status = { approved: 'approved', rejected: 'rejected', revision_requested: 'revision_requested' }[action]; if (!status) fail('Ação de aprovação inválida.'); const source=req.body?.approvalSource;
    if(source!==undefined&&(status!=='approved'||!['supplied_ready','customer_approved'].includes(source)||req.authType!=='session'||!req.authUser?.id||!v.attachment_id))fail('Confirme a origem da aprovação e o arquivo vigente.',409);
    if(source!==undefined&&db.prepare('SELECT 1 FROM artwork_versions WHERE order_line_id=? AND personalization_id IS ? AND version_no>?').get(v.order_line_id,v.personalization_id,v.version_no))fail('A versão da arte mudou.',409);
    const now = new Date().toISOString(); db.exec('BEGIN'); try { db.prepare('UPDATE artwork_versions SET status = ? WHERE id = ?').run(status, v.id);
    const eventId=uid('artev');
    db.prepare('INSERT INTO artwork_events (id, artwork_version_id, action, actor, observations, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(eventId, v.id, action, actor(req), String(req.body?.observations || ''), now);
    if(source!==undefined)db.prepare('INSERT INTO clara_artwork_approvals(version_id,event_id,operator_id,source) VALUES(?,?,?,?) ON CONFLICT(version_id) DO UPDATE SET event_id=excluded.event_id,operator_id=excluded.operator_id,source=excluded.source').run(v.id,eventId,req.authUser.id,source); if (status === 'approved') { recordClaraHomologationPixRequest(req.params.id); recordClaraProductionNotice(req.params.id); recordReviewedClaraProductionNotice(req.params.id); } db.exec('COMMIT'); } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; } res.json({ ok: true, artwork: db.prepare('SELECT * FROM artwork_versions WHERE id = ?').get(v.id) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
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
