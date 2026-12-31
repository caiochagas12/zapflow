import { db, getSetting, getSettingDaUnidade, unidadeAtualId } from './db.mjs';
import { ehDono, podeAbrirUnidade, redeDb } from './rede.mjs';
import { claraPilotMode } from './clara-pilot.mjs';
import { readGuardrailConfiguration } from './guardrail-config.mjs';
import { getAutoReplyConfig, hasPendingReceptionWork } from './inbound.mjs';
import { receptionTransportReadiness } from './wa-numeros.mjs';
import { lerAjuste } from './ajustes.mjs';

const state = value => value === true ? 'pass' : value === false ? 'fail' : 'unknown';
const combine = values => values.includes('fail') ? 'fail' : values.includes('unknown') ? 'unknown' : 'pass';
const check = run => { try { return state(run()); } catch { return 'unknown'; } };
const exists = (database, sql, ...params) => Boolean(database.prepare(sql).get(...params));
const disabled = value => value === false ? true : value === true ? false : null;
const oneNumber = () => {
  // No account, phone or credential fields are selected.
  const rows = db.prepare('SELECT id, provedor, ativo, resposta_automatica FROM wa_numeros LIMIT 2').all();
  return rows.length === 1 ? rows[0] : null;
};

function channels(number) {
  if (!number || number.provedor !== 'baileys' || number.ativo !== 1) return false;
  if (process.env.ZAPFLOW_INSTAGRAM_ENABLED === '1' || process.env.TRACKING_PUBLIC_PORT) return false;
  if (exists(redeDb,"SELECT 1 FROM instagram_bindings WHERE unit_id=? AND status IN ('connected','pending') LIMIT 1",unidadeAtualId()) ||
      exists(db,'SELECT 1 FROM tracking_sites WHERE active=1 LIMIT 1')) return false;
  // Presence of a legacy WhatsApp setup is not evidence it is safely inactive.
  if (exists(db,"SELECT 1 FROM settings WHERE key='garimpo_connections' AND (json_type(value,'$.providers.whatsapp') IS NOT NULL OR json_type(value,'$.active.whatsapp') IS NOT NULL) LIMIT 1")) return null;
  return receptionTransportReadiness(number.id);
}

function pendingWork() {
  if (hasPendingReceptionWork()) return false;
  if (exists(db,`SELECT 1 FROM human_approvals WHERE consumed_at IS NULL AND status IN ('approved','rejected','countered')
    AND continuation_status IN ('pending','generating','generated','delivery_failed') LIMIT 1`)) return false;
  // Conservatively include deferred retries, even when the contact is currently paused.
  return !exists(db,`SELECT 1 FROM messages WHERE sender='ai' AND json_extract(meta_json,'$.retryResolved') IS NOT 1
    AND json_extract(meta_json,'$.retryAt') IS NOT NULL LIMIT 1`);
}

export function pilotReadinessSnapshot() {
  let number, numberError=false;
  try { number=oneNumber(); } catch { numberError=true; }
  const checks = {
    emergency: check(()=>{const state=readGuardrailConfiguration();return state.valid ? state.paused : null;}),
    numberMode: numberError ? 'unknown' : check(()=>{
      if (!number || number.provedor !== 'baileys' || number.ativo !== 1 || number.resposta_automatica !== 0) return false;
      const mode=claraPilotMode(number.id);
      return mode===null ? null : mode==='off';
    }),
    generalAutomation: check(()=>{
      const a=getAutoReplyConfig(),autonomous=getSettingDaUnidade('clara_autonomous_order_enabled',false);
      const combined=combine([state(disabled(a.enabled)),state(disabled(a.aiFallback)),state(disabled(autonomous))]);
      return combined==='pass' ? true : combined==='fail' ? false : null;
    }),
    privateSession: numberError || !number ? 'unknown' : check(()=>!exists(db,`SELECT 1 FROM settings WHERE key=? AND (value IS NULL OR value<>'null') LIMIT 1`,`clara_private_reception_session:${number.id}`)),
    inboundChannels: numberError ? 'unknown' : check(()=>channels(number)),
    backgroundAutomation: check(()=>{
      const rules=['status.semanal','aviso.whatsapp','avaliacao.nota_entrega','avaliacao.nps','validacao.concluir_etapa'];
      return rules.every(k=>lerAjuste(k)===false) && !exists(db,"SELECT 1 FROM processos WHERE status NOT IN ('concluido','cancelado') LIMIT 1");
    }),
    pendingWork: check(pendingWork),
    // This unit-level diagnostic never selects or establishes authority over a recipient.
    recipientBinding: 'unknown',
  };
  const result=combine(Object.values(checks));
  return { status: result==='pass' ? 'ready' : result==='fail' ? 'blocked' : 'unknown', checkedAt: new Date().toISOString(), checks };
}

export function registerClaraPilotReadinessRoute(app) {
  app.get('/api/clara/pilot-readiness',(req,res)=>{
    res.set('Cache-Control','private, no-store');
    if(req.authType!=='session'||!ehDono(req.authUser)||req.verComoPor||req.contextoUnidade?.origem!=='explicita'||
        !podeAbrirUnidade(req.authUser,req.contextoUnidade.unidadeId)||req.contextoUnidade.unidadeId!==unidadeAtualId()) {
      return res.status(403).json({error:'Diagnostico disponivel somente ao dono na unidade selecionada.'});
    }
    return res.json(pilotReadinessSnapshot());
  });
}
