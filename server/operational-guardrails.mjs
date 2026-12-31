import { db, inicioDoDiaLocal, operationTimezone } from './db.mjs';
import { readGuardrailConfiguration } from './guardrail-config.mjs';
import { variantesDoTelefone } from './telefone.mjs';

db.exec(`CREATE TABLE IF NOT EXISTS operational_guardrail_reservations (
  id TEXT PRIMARY KEY, message_id TEXT NOT NULL, contact_id TEXT NOT NULL, ai INTEGER NOT NULL,
  created_at TEXT NOT NULL
)`);

const parts = (date = new Date()) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: operationTimezone(), weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(date).map(x => [x.type, x.value]));
const weekday = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const minutes = value => { const [h, m] = String(value || '00:00').split(':').map(Number); return h * 60 + m; };

export function operationalGuardrailBlock(contact, { ai = false, simulated = false } = {}) {
  if (simulated) return null;
  const state = readGuardrailConfiguration();
  if (state.paused) return {id:'pausa',message:'Trava operacional: pausa geral ativa.'};
  if (!state.valid) return {id:'configuracao',message:'Trava operacional: configuração indeterminada; revisão necessária.'};
  if (!state.present) return null;
  const config = state.guards;
  const phone = String(contact?.phone || '').replace(/\D/g, '');
  const now = parts();
  const minute = (Number(now.hour) % 24) * 60 + Number(now.minute);
  const enabled = id => config[id].ligado;
  const block = (id, message) => ({ id, message });
  if (enabled('modoTeste')) {
    const allowed = new Set((config.modoTeste.numeros || []).flatMap(variantesDoTelefone));
    if (!phone || !variantesDoTelefone(phone).some(x => allowed.has(x))) return block('modoTeste', 'Trava operacional: telefone fora da lista autorizada do modo teste.');
  }
  if (enabled('horario')) {
    const start = minutes(config.horario.inicio), end = minutes(config.horario.fim);
    const within = start <= end ? minute >= start && minute < end : minute >= start || minute < end;
    const dayAllowed = (config.horario.dias || []).includes(weekday[now.weekday]);
    if (!within || !dayAllowed) return block('horario', 'Trava operacional: fora do horário ou dos dias permitidos.');
  }
  const since = inicioDoDiaLocal();
  const pending = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(ai),0) ai FROM operational_guardrail_reservations WHERE created_at >= ?').get(since);
  const sentToday = db.prepare("SELECT COUNT(*) n FROM messages WHERE sender IN ('ai','human') AND created_at >= ? AND json_extract(meta_json,'$.sent') = 1 AND COALESCE(json_extract(meta_json,'$.simulated'),0) = 0").get(since).n + pending.n;
  const aiToday = db.prepare("SELECT COUNT(*) n FROM messages WHERE sender = 'ai' AND created_at >= ? AND json_extract(meta_json,'$.sent') = 1 AND COALESCE(json_extract(meta_json,'$.simulated'),0) = 0 AND COALESCE(json_extract(meta_json,'$.aiFailed'),0) = 0").get(since).n + pending.ai;
  if (enabled('limiteDia') && sentToday >= Number(config.limiteDia.valor)) return block('limiteDia', 'Trava operacional: limite diário de envios atingido.');
  if (ai && enabled('iaPorDia') && aiToday >= Number(config.iaPorDia.valor)) return block('iaPorDia', 'Trava operacional: limite diário de respostas da IA atingido.');
  if (ai && enabled('iaPorConversa')) {
    const count = db.prepare("SELECT COUNT(*) n FROM messages WHERE contact_id = ? AND sender = 'ai' AND created_at >= ? AND json_extract(meta_json,'$.sent') = 1 AND COALESCE(json_extract(meta_json,'$.simulated'),0) = 0").get(contact.id, since).n
      + db.prepare('SELECT COUNT(*) n FROM operational_guardrail_reservations WHERE contact_id = ? AND ai = 1 AND created_at >= ?').get(contact.id, since).n;
    if (count >= Number(config.iaPorConversa.valor)) return block('iaPorConversa', 'Trava operacional: limite diário de respostas da IA nesta conversa atingido.');
  }
  if (enabled('teto')) {
    const cost = db.prepare('SELECT COALESCE(SUM(COALESCE(confirmed_cost_brl_micro, estimated_cost_brl_micro, 0) + external_api_cost_brl_micro),0) n FROM ai_usage_events WHERE created_at >= ?').get(since).n / 1_000_000;
    if (cost >= Number(config.teto.valorReais)) return block('teto', 'Trava operacional: teto diário de custo atingido.');
  }
  return null;
}

export function reserveOperationalSend(contact, { ai = false, simulated = false, messageId } = {}) {
  if (simulated || !readGuardrailConfiguration().present) return { id: null };
  db.exec('BEGIN IMMEDIATE');
  try {
    const blocked = operationalGuardrailBlock(contact, { ai });
    if (blocked) { db.exec('ROLLBACK'); return { blocked }; }
    const id = `ogr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
    db.prepare('INSERT INTO operational_guardrail_reservations (id,message_id,contact_id,ai,created_at) VALUES (?,?,?,?,?)')
      .run(id, messageId || id, contact.id, ai ? 1 : 0, new Date().toISOString());
    db.exec('COMMIT');
    return { id };
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

export function finishOperationalSend(reservationId) {
  if (reservationId) db.prepare('DELETE FROM operational_guardrail_reservations WHERE id = ?').run(reservationId);
}

export async function waitOperationalSpacing(contact, { ai = false } = {}) {
  const state = readGuardrailConfiguration();
  if (state.paused) return {id:'pausa',message:'Trava operacional: pausa geral ativa.'};
  if (!state.valid) return {id:'configuracao',message:'Trava operacional: configuração indeterminada; revisão necessária.'};
  if (!state.present) return null;
  const config = state.guards;
  const configured = id => !Array.isArray(config._configured) || config._configured.includes(id);
  const spacing = config.espacamento;
  if (spacing.ligado) {
    const latestSent = db.prepare("SELECT created_at FROM messages WHERE sender IN ('ai','human') AND json_extract(meta_json,'$.sent') = 1 AND COALESCE(json_extract(meta_json,'$.simulated'),0) = 0 ORDER BY created_at DESC LIMIT 1").get()?.created_at || '';
    const latestReserved = db.prepare('SELECT created_at FROM operational_guardrail_reservations ORDER BY created_at DESC LIMIT 1').get()?.created_at || '';
    const latest = latestSent > latestReserved ? { created_at: latestSent } : latestReserved ? { created_at: latestReserved } : null;
    const minSeg = Math.max(0, Number(spacing.minSeg) || 0);
    const maxSeg = Math.max(minSeg, Number(spacing.maxSeg) || minSeg);
    const min = (minSeg + Math.floor(Math.random() * (maxSeg - minSeg + 1))) * 1000;
    if (latest) {
      const remaining = Date.parse(latest.created_at) + min - Date.now();
      if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining));
    }
  }
  if (ai && config.iaAtraso.ligado) {
    const min = Math.max(0, Number(config.iaAtraso.minSeg) || 0), max = Math.max(min, Number(config.iaAtraso.maxSeg) || min);
    const seconds = min + Math.floor(Math.random() * (max - min + 1));
    if (seconds) await new Promise(resolve => setTimeout(resolve, seconds * 1000));
  }
  return operationalGuardrailBlock(contact, { ai });
}
