import crypto from 'node:crypto';
import QRCode from 'qrcode';

// Gerador real de Pix BR Code padrão BACEN (EMVCo + CRC16-CCITT 0x1021)
function tlv(id, value) {
  const str = String(value);
  const len = String(str.length).padStart(2, '0');
  return `${id}${len}${str}`;
}

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 .\-@/]/g, '')
    .trim();
}

function crc16ccitt(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) crc = ((crc << 1) ^ 0x1021) & 0xffff;
      else crc = (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function isValidCpf(d) {
  if (!/^\d{11}$/.test(d) || new Set(d).size === 1) return false;
  const digit = (len) => {
    const sum = [...d.slice(0, len)].reduce((acc, n, i) => acc + Number(n) * (len + 1 - i), 0);
    return ((sum * 10) % 11) % 10;
  };
  return digit(9) === Number(d[9]) && digit(10) === Number(d[10]);
}

// A chave vai crua para o BR Code, então precisa estar no formato do DICT:
// CPF/CNPJ só números, telefone +55DDDNÚMERO, e-mail e chave aleatória em minúsculas.
export function normalizePixKey(raw) {
  const key = String(raw || '').trim();
  if (!key) return '';
  if (key.includes('@')) return key.toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) return key.toLowerCase();
  const digits = key.replace(/\D/g, '');
  if (digits.length === 14) return digits; // CNPJ
  // 11 dígitos pode ser CPF ou celular: "+", parênteses ou espaço indicam telefone; senão, CPF válido fica CPF.
  if (digits.length === 11) return isValidCpf(digits) && !/[+()\s]/.test(key) ? digits : `+55${digits}`;
  if (digits.length === 13 && digits.startsWith('55')) return `+${digits}`; // celular com 55
  if (digits.length === 10) return `+55${digits}`; // fixo com DDD
  return key;
}

// txid (campo 62-05) identifica a cobrança no extrato: tem que ser único para dar para conciliar.
function buildPixCharge({ key, merchantName, city, amount, txid = `ZF${crypto.randomBytes(10).toString('hex').toUpperCase()}`, description = '' }) {
  const cleanKey = normalizePixKey(key);
  if (!cleanKey) {
    return { ok: false, error: 'Configure sua chave Pix em Conexões antes de gerar cobranças.' };
  }

  const name = stripAccents(merchantName || 'ZAPFLOW').slice(0, 25) || 'ZAPFLOW';
  const cityClean = stripAccents(city || 'SAO PAULO').slice(0, 15) || 'SAO PAULO';
  const cleanTxid = stripAccents(txid).replace(/[^a-zA-Z0-9]/g, '').slice(0, 25) || `ZF${crypto.randomBytes(10).toString('hex').toUpperCase()}`;
  const desc = stripAccents(description).slice(0, 40);

  let merchantAccount = tlv('00', 'br.gov.bcb.pix') + tlv('01', cleanKey);
  if (desc) merchantAccount += tlv('02', desc);

  let payload =
    tlv('00', '01') +
    tlv('26', merchantAccount) +
    tlv('52', '0000') +
    tlv('53', '986');

  const numAmount = Number(amount);
  if (numAmount > 0) {
    payload += tlv('54', numAmount.toFixed(2));
  }

  payload +=
    tlv('58', 'BR') +
    tlv('59', name) +
    tlv('60', cityClean) +
    tlv('62', tlv('05', cleanTxid)) +
    '6304';

  const brCode = payload + crc16ccitt(payload);

  return {
    ok: true,
    brCode,
    amount: numAmount > 0 ? numAmount : 0,
    key: cleanKey,
    merchantName: name,
    city: cityClean,
    txid: cleanTxid,
    description: description || 'Cobrança Pix',
  };
}

// Real production uses this existing PNG rendering path.
export async function generatePixCharge(options) {
  const charge = buildPixCharge(options);
  if (!charge.ok) return charge;
  return { ...charge, qrDataUrl: await QRCode.toDataURL(charge.brCode, { width: 240, margin: 1 }) };
}

// The reserved .invalid recipient is deliberately non-payable. This never reads
// unit keys or provider configuration and uses only the existing QR encoder.
export function generateHomologationPixCharge(amount) {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Valor inválido para homologação.');
  const charge = buildPixCharge({key:'pagamento@zapflow.invalid',merchantName:'ZAPFLOW TESTE',city:'TESTE',amount,description:'TESTE - NAO PAGAR'});
  const matrix = QRCode.create(charge.brCode).modules;
  const margin=4, size=matrix.size+margin*2;
  let path='';
  for(let y=0;y<matrix.size;y++)for(let x=0;x<matrix.size;x++)if(matrix.get(y,x))path+=`M${x+margin} ${y+margin}h1v1h-1z`;
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path fill="#000" d="${path}"/></svg>`;
  return {...charge,qrDataUrl:'data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64')};
}
