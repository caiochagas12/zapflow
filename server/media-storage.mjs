import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ID_UNIDADE_PRINCIPAL } from './rede.mjs';

const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const EM_MEMORIA = process.env.ZAPFLOW_TEST_MEMORY === '1';
const RAIZ = EM_MEMORIA ? process.env.ZAPFLOW_TESTE_PASTA_WA || path.join(DATA_DIR, '.test-memory') : DATA_DIR;

export function pastaDeMidia(unidadeId) {
  if (EM_MEMORIA) return path.join(RAIZ, 'media', String(unidadeId).replace(/[^\w-]/g, ''));
  return unidadeId === ID_UNIDADE_PRINCIPAL ? path.join(DATA_DIR, 'media') : path.join(DATA_DIR, 'unidades', String(unidadeId).replace(/[^\w-]/g, ''), 'media');
}

export function dataUrlDaMidia(filename, mimetype, mediaDir) {
  const safeName = path.basename(String(filename || ''));
  if (!/^(?:img|wa)_[\w-]+\.(?:jpg|jpeg|png|webp)$/i.test(safeName)) return '';
  const mime = String(mimetype || '').split(';')[0].toLowerCase();
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) return '';
  const root = path.resolve(mediaDir);
  const full = path.resolve(root, safeName);
  if (path.dirname(full) !== root || !fs.existsSync(full)) return '';
  const bytes = fs.readFileSync(full);
  if (!bytes.length || bytes.length > 25 * 1024 * 1024) return '';
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

export function dataUrlDaImagemSalva(imageUrl, unidadeId) {
  const filename = path.basename(String(imageUrl || '').split('?')[0]);
  const mime = /\.png$/i.test(filename) ? 'image/png' : /\.webp$/i.test(filename) ? 'image/webp' : 'image/jpeg';
  return dataUrlDaMidia(filename, mime, pastaDeMidia(unidadeId));
}
