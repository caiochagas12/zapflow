import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { db } from './db.mjs';

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_PIXELS = 16_000_000;
const MAX_SAVED_BYTES = 3 * 1024 * 1024;
const error = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

function formatOf(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return '';
}

async function sanitizePhoto(data) {
  if (typeof data !== 'string') throw error('Envie uma imagem JPEG, PNG ou WebP.');
  if (data.length > 64 + 4 * Math.ceil(MAX_BYTES / 3)) throw error('Foto grande demais (máximo 5 MiB).', 413);
  const prefix = /^data:image\/(jpeg|png|webp);base64,/.exec(data);
  if (!prefix) throw error('Envie uma imagem JPEG, PNG ou WebP.');
  const encoded = data.slice(prefix[0].length);
  const raw = Buffer.from(encoded, 'base64');
  if (raw.length > MAX_BYTES) throw error('Foto grande demais (máximo 5 MiB).', 413);
  if (!raw.length || raw.toString('base64') !== encoded || formatOf(raw) !== prefix[1]) throw error('Imagem inválida.');
  let bytes;
  try {
    const image = sharp(raw, { limitInputPixels: MAX_PIXELS, failOn: 'warning' });
    const meta = await image.metadata();
    if (meta.format !== prefix[1] || !meta.width || !meta.height || meta.width * meta.height > MAX_PIXELS || (meta.pages || 1) !== 1) throw error('Imagem inválida.');
    bytes = await image.rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  } catch {
    throw error('Imagem inválida ou resolução acima de 16 megapixels.');
  }
  if (!bytes.length || bytes.length > MAX_SAVED_BYTES) throw error('Foto grande demais após processamento.', 413);
  return bytes;
}

function requireProduct(productId) {
  if (!db.prepare('SELECT 1 FROM products WHERE id = ?').get(productId)) throw error('Item não encontrado.', 404);
}

export async function saveCatalogProductPhoto(productId, data) {
  requireProduct(productId);
  if (data === null) {
    db.prepare('DELETE FROM catalog_product_photos WHERE product_id = ?').run(productId);
    return;
  }
  const bytes = await sanitizePhoto(data);
  requireProduct(productId);
  db.prepare(`INSERT INTO catalog_product_photos (product_id, sha256, bytes) VALUES (?, ?, ?)
    ON CONFLICT(product_id) DO UPDATE SET sha256 = excluded.sha256, bytes = excluded.bytes`).run(productId, hash(bytes), bytes);
}

export function readCatalogProductPhoto(productId, revision) {
  const row = db.prepare(`SELECT f.sha256, f.bytes FROM catalog_product_photos f
    JOIN products p ON p.id = f.product_id WHERE f.product_id = ?`).get(productId);
  if (!row || (revision !== undefined && revision !== row.sha256)) return null;
  const bytes = Buffer.from(row.bytes);
  if (bytes.length > MAX_SAVED_BYTES || formatOf(bytes) !== 'webp' || hash(bytes) !== row.sha256) return null;
  return bytes;
}
