import { getSetting } from './db.mjs';

const DEFAULTS = {
  pausa: { ligado: false },
  modoTeste: { ligado: false, numeros: [] },
  limiteDia: { ligado: false, valor: 120 },
  espacamento: { ligado: false, minSeg: 45, maxSeg: 180 },
  horario: { ligado: false, inicio: '08:00', fim: '20:00', dias: [1, 2, 3, 4, 5] },
  iaPorConversa: { ligado: false, valor: 15 },
  iaPorDia: { ligado: false, valor: 300 },
  iaAtraso: { ligado: false, minSeg: 6, maxSeg: 18 },
  teto: { ligado: false, valorReais: 25 },
};
const ids = Object.keys(DEFAULTS);
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const known = id => typeof id === 'string' && Object.hasOwn(DEFAULTS, id);
const whole = v => Number.isSafeInteger(v) && v >= 0;
const seconds = v => whole(v) && v <= Math.floor(2147483647 / 1000);
const clock = v => typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
const phone = v => typeof v === 'string' && /^\+?[\d() .-]+$/.test(v.trim()) && /^\d{8,15}$/.test(v.replace(/\D/g,''));
const validators = {
  ligado: v => typeof v === 'boolean',
  valor: whole,
  minSeg: seconds,
  maxSeg: seconds,
  inicio: clock,
  fim: clock,
  dias: v => Array.isArray(v) && v.every(d=>Number.isInteger(d)&&d>=0&&d<=6),
  numeros: v => Array.isArray(v) && v.every(phone),
  valorReais: v => Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER / 1e6,
};
function validFields(id, value) {
  return record(value) && Object.keys(value).every(key => Object.hasOwn(DEFAULTS[id], key) && validators[key](value[key]));
}
function configuredIds(raw) {
  if(!record(raw) || Object.keys(raw).some(k=>k!=='_configured'&&!known(k))) return null;
  if(Object.hasOwn(raw,'_configured') && (!Array.isArray(raw._configured) || !raw._configured.every(known))) return null;
  return [...new Set(raw._configured || Object.keys(raw))];
}
export function readGuardrailConfiguration(raw) {
  if (arguments.length === 0) {
    try { raw=getSetting('guardrails_config',null); } catch { return {valid:false,present:true,paused:false}; }
  }
  const present = raw !== null;
  const saved = present ? raw : {};
  const paused = record(saved) && record(saved.pausa) && saved.pausa.ligado === true;
  const configured = configuredIds(saved);
  if (!configured) return { valid:false, present, paused };
  // Emergency is an explicit safety override even when legacy configuration metadata drifts.
  if(paused && !configured.includes('pausa')) configured.push('pausa');
  const guards = structuredClone(DEFAULTS);
  for (const id of ids) {
    const active = configured.includes(id);
    const supplied = Object.hasOwn(saved,id);
    const row = supplied ? saved[id] : {};
    if (!validFields(id,row) || (active && (!supplied || typeof row.ligado!=='boolean' ||
        (row.ligado && Object.keys(DEFAULTS[id]).some(k=>!Object.hasOwn(row,k)))))) return { valid:false, present, paused };
    guards[id] = {...guards[id],...row,ligado:active && row.ligado===true};
    if ((id==='espacamento'||id==='iaAtraso') && guards[id].minSeg > guards[id].maxSeg) return {valid:false,present,paused};
  }
  return { valid:true, present, paused, configured, guards };
}
export function guardrailPatch(raw, id, patch) {
  if (!known(id)) return { status:404, error:'Trava não encontrada.' };
  if (!validFields(id,patch) || !Object.keys(patch).length) return { status:400,error:'Configuração da trava inválida.' };
  const before = readGuardrailConfiguration(raw);
  const configured = before.valid ? before.configured : configuredIds(raw);
  if (!configured) return {status:409,error:'Configuração das travas indeterminada; revisão necessária.'};
  const rows = before.valid ? before.guards : raw;
  const previous = record(rows[id]) ? rows[id] : {};
  const next = {...rows,[id]:{...previous,...patch},_configured:[...new Set([...configured,id])]};
  const after = readGuardrailConfiguration(next);
  if (!after.valid) return {status:400,error:'Configuração das travas inválida; nenhuma alteração foi salva.'};
  return { value:{...after.guards,_configured:after.configured}, guards:after.guards, invalidateReception:!before.valid||after.paused };
}