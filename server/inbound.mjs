import { scheduleBackground, runBackground } from './shutdown.mjs';
// Entrada única de mensagens do WhatsApp (Baileys/QR e API oficial/webhook).
// Salva o contato e a mensagem, roda a resposta automática por regras
// (palavra-chave, boas-vindas, fora do horário) e, se nada bater, a IA.
import { db, getSetting, setSetting, uid, unidadeAtualId, naUnidade } from './db.mjs';
import { processIncomingMessage } from './ai.mjs';
import { claraPilotMode, numberAutomationAllowed, currentReceptionSession, updateReceptionSession, pauseReceptionReview, invalidateReceptionOrigin, receptionEmergencyStopped } from './clara-pilot.mjs';
import { classifyScopeReview, reviewInbound, scopeReviewContinuation, isScopeReviewPause, pauseForScopeReview } from './scope-review.mjs';
import { observeSimulatedArtworkFeedback, recordArtworkFeedback } from './clara-artwork-feedback.mjs';
import { realArtworkDeliveryForFeedback } from './clara-artwork-delivery.mjs';
import { contatoPorTelefone, contatoWhatsAppOpaco } from './telefone.mjs';
import { claimApprovalContinuation, consumeApproval, getApproval, markContinuation, requireApprovalRecovery } from './human-approval.mjs';
import { finishOperationalSend, operationalGuardrailBlock, reserveOperationalSend, waitOperationalSpacing } from './operational-guardrails.mjs';
import { listCatalogProducts } from './catalog-v3.mjs';
import { nextOrderChecklistReply, pickupAddressInquiry, knownCardAcceptanceReply, knownPixAcceptanceReply } from './ai-order-checklist.mjs';
import { claraHomologationAllowed, claraHomologationUnitSelected, isCancellationRequest, pauseClaraCancellationForReview, pauseClaraReview } from './clara-order-runtime.mjs';
import './operations-workspace.mjs'; // Artwork-wait reads the operational order schema even before a quote.

const FUSO = 'America/Sao_Paulo';

// Busca rápida pelo id da mensagem no WhatsApp, para ignorar reentregas.
db.exec("CREATE INDEX IF NOT EXISTS idx_messages_wa_id ON messages (json_extract(meta_json, '$.waId'))");

// Até quando as respostas automáticas (regras e IA) ficam pausadas neste contato.
try {
  db.exec('ALTER TABLE contacts ADD COLUMN ai_paused_until TEXT');
} catch {}

export const AUTO_REPLY_DEFAULTS = {
  enabled: true,
  aiFallback: true,
  cooldownMin: 60,
  // Quando um atendente responde, a automação para neste contato por esse tempo (0 = não pausa).
  humanPauseHours: 12,
  // Espera o cliente parar de digitar antes de a IA responder (0 = responde cada mensagem na hora).
  aiDebounceSec: 8,
  welcome: {
    enabled: true,
    text: 'Oi, {nome}! 👋 Recebemos sua mensagem e já vamos te atender. Enquanto isso, me conta: como posso te ajudar?',
  },
  away: {
    enabled: false,
    start: '08:00',
    end: '18:00',
    days: [1, 2, 3, 4, 5],
    text: 'Oi, {nome}! Nosso horário é de seg a sex, 08h às 18h. Deixa sua mensagem que respondemos assim que abrir. 🙏',
  },
  // Modelo do botão "Follow-up" da conversa. Com chave de IA, ele serve de base para a IA escrever.
  followup: {
    text: 'Oi, {nome}! Lembrei do que conversamos sobre {assunto}. Consegui separar um horário rápido essa semana para te mostrar como resolvemos isso. Faz sentido para você?',
  },
  keywords: [
    { id: 'kw_preco', words: 'preço, valor, quanto custa', reply: 'Oi, {nome}! Já te passo os valores. Qual produto/serviço você quer saber?', enabled: true },
  ],
};

export function getAutoReplyConfig() {
  const cur = getSetting('auto_reply_rules', {}) || {};
  return {
    ...AUTO_REPLY_DEFAULTS,
    ...cur,
    welcome: { ...AUTO_REPLY_DEFAULTS.welcome, ...(cur.welcome || {}) },
    away: { ...AUTO_REPLY_DEFAULTS.away, ...(cur.away || {}) },
    followup: { ...AUTO_REPLY_DEFAULTS.followup, ...(cur.followup || {}) },
    keywords: Array.isArray(cur.keywords) ? cur.keywords : AUTO_REPLY_DEFAULTS.keywords,
  };
}

export function saveAutoReplyConfig(input = {}) {
  const base = getAutoReplyConfig();
  const next = {
    enabled: input.enabled ?? base.enabled,
    aiFallback: input.aiFallback ?? base.aiFallback,
    cooldownMin: Math.max(0, Number(input.cooldownMin ?? base.cooldownMin) || 0),
    humanPauseHours: Math.max(0, Math.min(720, Number(input.humanPauseHours ?? base.humanPauseHours) || 0)),
    aiDebounceSec: Math.max(0, Math.min(60, Number(input.aiDebounceSec ?? base.aiDebounceSec) || 0)),
    welcome: { ...base.welcome, ...(input.welcome || {}) },
    away: { ...base.away, ...(input.away || {}) },
    followup: { text: String(input.followup?.text ?? base.followup.text).trim() || AUTO_REPLY_DEFAULTS.followup.text },
    keywords: (Array.isArray(input.keywords) ? input.keywords : base.keywords)
      .map((k) => ({
        id: k.id || uid('kw'),
        words: String(k.words || '').trim(),
        reply: String(k.reply || '').trim(),
        enabled: k.enabled !== false,
      }))
      .filter((k) => k.words && k.reply),
  };
  setSetting('auto_reply_rules', next);
  return next;
}

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

function nowParts() {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: FUSO, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const p = Object.fromEntries(f.formatToParts(new Date()).map((x) => [x.type, x.value]));
  const dias = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { day: dias[p.weekday], minutes: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

const toMin = (hhmm) => {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

export function isOutsideHours(away) {
  const { day, minutes } = nowParts();
  if (!away.days?.includes(day)) return true;
  const ini = toMin(away.start);
  const fim = toMin(away.end);
  return ini <= fim ? minutes < ini || minutes >= fim : minutes < ini && minutes >= fim;
}

/** Decide qual regra responde. Retorna { kind, text } ou null. */
export function pickRuleReply({ text, name, isNew, lastAutoAt }) {
  const cfg = getAutoReplyConfig();
  if (!cfg.enabled) return null;
  const primeiro = String(name || '').split(' ')[0] || '';
  const fill = (t) => String(t).replaceAll('{nome}', primeiro).trim();
  const t = norm(text);

  for (const k of cfg.keywords) {
    if (k.enabled === false) continue;
    const words = k.words.split(',').map(norm).map((w) => w.trim()).filter(Boolean);
    if (words.some((w) => t.includes(w))) return { kind: 'palavra-chave', text: fill(k.reply) };
  }

  const emCooldown = lastAutoAt && Date.now() - lastAutoAt < cfg.cooldownMin * 60_000;
  if (cfg.away.enabled && isOutsideHours(cfg.away) && !emCooldown) return { kind: 'fora-do-horario', text: fill(cfg.away.text) };
  if (cfg.welcome.enabled && isNew) return { kind: 'boas-vindas', text: fill(cfg.welcome.text) };
  return null;
}

const lastAuto = new Map(); // contactId -> timestamp da última automática de horário

// Envia sem derrubar o fluxo, mas devolve o resultado (o erro não some).
function recordGuardrailBlock(contactId, blocked, messageId = null) {
  if (messageId) {
    db.prepare("UPDATE messages SET meta_json = json_set(meta_json, '$.sent', json('false'), '$.operationalGuardrail', ?, '$.reason', ?) WHERE id = ?")
      .run(blocked.id, blocked.message, messageId);
  }
  db.prepare("INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'note', 'Sistema', ?, ?, ?)")
    .run(uid('msg'), contactId, blocked.message, JSON.stringify({ operationalGuardrail: blocked.id, internal: true }), new Date().toISOString());
}

export async function sendSafely(send, text, contact = null, { ai = false, simulated = false, messageId = null, numeroId = null, automationOrigin = null, reception = null } = {}) {
  if (claraHomologationUnitSelected()) return {sent:false,simulated:true};
  if (contact && !ai) {
    const delayedBlock = await waitOperationalSpacing(contact);
    if (delayedBlock) { recordGuardrailBlock(contact.id, delayedBlock, messageId); return { sent: false, reason: delayedBlock.message, blockedBy: delayedBlock.id }; }
  }
  if (contact && !simulated && !(reception ? reception.current() : originAllowed(contact.id,{numeroId,automationOrigin}))) return { sent:false, blockedBy:'number-automation-off', reason:'Automacao desligada neste numero.' };
  const blocked = contact && operationalGuardrailBlock(contact, { ai, simulated });
  if (blocked) { recordGuardrailBlock(contact.id, blocked, messageId); return { sent: false, reason: blocked.message, blockedBy: blocked.id }; }
  const reservation = contact ? reserveOperationalSend(contact, { ai, simulated, messageId }) : { id: null };
  if (reservation.blocked) { recordGuardrailBlock(contact.id, reservation.blocked, messageId); return { sent: false, reason: reservation.blocked.message, blockedBy: reservation.blocked.id }; }
  if(reception&&!reception.current()){
    finishOperationalSend(reservation.id);
    return {sent:false,blockedBy:'session-stale',reason:'Sessão indisponível.'};
  }
  try {
    return { ...((await send(text,reception?{receptionCheck:reception.current}:undefined)) || {}), reservationId: reservation.id };
  } catch (err) {
    console.error('[inbound] falha ao enviar resposta:', err?.message || err);
    return { sent: false, ambiguous: true, reason: err?.message || 'Erro ao enviar.', reservationId: reservation.id };
  }
}

// Grava na mensagem se ela saiu pelo WhatsApp: a conversa mostra "não enviada" em vez de ✓.
// O waId fica junto: quando a mensagem volta como "enviada pelo celular", é reconhecida e ignorada.
export function recordSendResult(messageId, result) {
  if (!messageId) return;
  const sent = Boolean(result.sent ?? result.sentViaWhatsApp);
  db.prepare("UPDATE messages SET meta_json = json_set(meta_json, '$.sent', json(?), '$.ambiguous', json(?), '$.reason', ?, '$.waId', ?) WHERE id = ?").run(
    sent ? 'true' : 'false',
    result.ambiguous ? 'true' : 'false',
    sent ? null : result.reason || 'Não enviada pelo WhatsApp.',
    result.waId || null,
    messageId
  );
  finishOperationalSend(result.reservationId);
}

/**
 * Mensagem que o atendente mandou direto do celular (fora do ZapFlow). Entra na conversa como
 * resposta humana e pausa a automação neste contato, como quando se responde pelo ZapFlow.
 * Só para contato que já existe: conversa pessoal do número não vira lead.
 * @param {{ phone: string, text: string, waId?: string }} input
 */
export function recordOutgoingFromPhone({ phone, text, waId, numeroId = null }) {
  const clean = String(phone || '').replace(/\D/g, '');
  const body = String(text || '').trim();
  if (!clean || !body) return null;
  if (waId && db.prepare("SELECT 1 FROM messages WHERE json_extract(meta_json, '$.waId') = ? LIMIT 1").get(waId)) {
    return { duplicate: true };
  }
  const contact = contatoPorTelefone(db, clean);
  if (!contact) return { ignored: true };
  const now = new Date().toISOString();
  const id = uid('msg');
  db.prepare(
    "INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'human', 'Celular', ?, ?, ?)"
  ).run(id, contact.id, body, JSON.stringify({ waId: waId || null, fromPhone: true, sent: true, ...(numeroId ? { numeroId } : {}) }), now);
  db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
  pauseAutomation(contact.id);
  return { contactId: contact.id, messageId: id };
}

/** Atendente assumiu a conversa: regras e IA param de responder este contato por `hours` horas. */
export function pauseAutomation(contactId, hours = getAutoReplyConfig().humanPauseHours) {
  const h = Number(hours) || 0;
  if (h <= 0) return null;
  const until = new Date(Date.now() + h * 3600_000).toISOString();
  db.prepare('UPDATE contacts SET ai_paused_until = ? WHERE id = ?').run(until, contactId);
  return until;
}

function lastAnsweredRow(contactId, fromRowid = 0) {
  return db.prepare(`SELECT COALESCE(MAX(rowid),0) AS rowid FROM messages
    WHERE contact_id=? AND rowid>=? AND sender IN ('ai','human') AND json_extract(meta_json,'$.isolatedReceptionSessionId') IS NULL
    AND NOT (sender='ai' AND COALESCE(json_extract(meta_json,'$.aiFailed'),0)=1
      AND json_extract(meta_json,'$.humanApprovalId') IS NULL
      AND COALESCE(json_extract(meta_json,'$.deliveryAmbiguous'),0)<>1
      AND COALESCE(json_extract(meta_json,'$.ambiguous'),0)<>1)
    AND NOT (sender='human' AND COALESCE(json_extract(meta_json,'$.sent'),1)=0
      AND COALESCE(json_extract(meta_json,'$.ambiguous'),0)<>1)
  `).get(contactId,fromRowid).rowid;
}

/** Devolve a conversa para a automação. */
function storedOrigin(contactId, rowid = null) {
  const row = db.prepare("SELECT meta_json FROM messages WHERE contact_id=? AND sender='client' AND (? IS NULL OR rowid<=?) ORDER BY rowid DESC LIMIT 1").get(contactId,rowid,rowid);
  const meta = JSON.parse(row?.meta_json || '{}');
  return { numeroId:meta.numeroId || null, automationOrigin:meta.automationOrigin || null, isolatedReceptionSessionId:meta.isolatedReceptionSessionId || null };
}
function sourceAllowed(contactId, origin) {
  if (!origin?.unitId || !origin.contactId || !origin.numeroId) return false;
  const phone = db.prepare('SELECT phone FROM contacts WHERE id=?').get(contactId)?.phone;
  try {
    return naUnidade(origin.unitId,()=>Boolean(phone && db.prepare('SELECT 1 FROM contacts WHERE id=? AND phone=?').get(origin.contactId,phone)
      && db.prepare('SELECT 1 FROM wa_numeros WHERE id=?').get(origin.numeroId)
      && numberAutomationAllowed(origin.contactId,origin.numeroId) && claraPilotMode(origin.numeroId)===null));
  } catch { return false; }
}
function routedSend(contactId, origin, send) {
  return text => sourceAllowed(contactId,origin)
    ? naUnidade(origin.unitId,()=>send(text,origin.numeroId,origin.contactId))
    : {sent:false,blockedBy:'transfer-origin',reason:'Origem da transferencia exige atendimento humano.'};
}
function originAllowed(contactId, {numeroId,automationOrigin,isolatedReceptionSessionId}) {
  if(isolatedReceptionSessionId||storedOrigin(contactId).isolatedReceptionSessionId)return false;
  if (automationOrigin) return sourceAllowed(contactId,automationOrigin);
  const current = db.prepare('SELECT wa_numero_id FROM contacts WHERE id=?').get(contactId)?.wa_numero_id;
  if (!numeroId && claraPilotMode(current)!==null) return false;
  return numberAutomationAllowed(contactId,numeroId);
}
function lastClientNumero(contactId) {
  return db.prepare("SELECT json_extract(meta_json,'$.numeroId') id FROM messages WHERE contact_id=? AND sender='client' ORDER BY rowid DESC LIMIT 1").get(contactId)?.id || null;
}
function mixedPilotOrigins(contactId) {
  const rows=db.prepare(`SELECT DISTINCT json_extract(meta_json,'$.numeroId') id, json_extract(meta_json,'$.automationOrigin') origin FROM messages WHERE contact_id=? AND sender='client'
    AND COALESCE(json_extract(meta_json,'$.simulated'),0)=0 AND json_extract(meta_json,'$.isolatedReceptionSessionId') IS NULL AND rowid>COALESCE((SELECT MAX(rowid) FROM messages WHERE contact_id=? AND sender IN ('ai','human') AND json_extract(meta_json,'$.sent')=1 AND json_extract(meta_json,'$.isolatedReceptionSessionId') IS NULL),0)`).all(contactId,contactId);
  const routes = rows.map(row=>({id:row.id,origin:row.origin ? JSON.parse(row.origin) : null}));
  const keys = new Set(routes.map(({id,origin})=>origin ? `${origin.unitId}:${origin.numeroId}` : `${unidadeAtualId()}:${id}`));
  return keys.size>1 && routes.some(({id,origin})=>origin ? !sourceAllowed(contactId,origin) : claraPilotMode(id)!==null);
}
export function resumeAutomation(contactId) {
  const lastClient = db.prepare("SELECT json_extract(meta_json,'$.simulated') simulated FROM messages WHERE contact_id=? AND sender='client' ORDER BY rowid DESC LIMIT 1").get(contactId);
  if (!lastClient?.simulated && !claraHomologationUnitSelected() && (mixedPilotOrigins(contactId) || !originAllowed(contactId,storedOrigin(contactId)))) return {scopeReviewBlocked:true,reason:'Automacao desligada neste numero.'};
  const resumedAt = new Date().toISOString();
  const pendingCancellation = db.prepare(`SELECT 1 FROM messages WHERE contact_id=? AND sender='note'
    AND (json_extract(meta_json,'$.claraCancellationReview')=1 OR json_extract(meta_json,'$.pilotCommercialReview')=1) AND rowid > COALESCE((SELECT MAX(rowid) FROM messages
      WHERE contact_id=? AND sender='human' AND json_extract(meta_json,'$.sent')=1),0) LIMIT 1`).get(contactId,contactId);
  if (pendingCancellation) {
    db.prepare('UPDATE contacts SET ai_paused_until=? WHERE id=?').run('9999-12-31T23:59:59.999Z',contactId);
    return {scopeReviewBlocked:true,reason:'Decisao comercial ou cancelamento exige revisão humana.'};
  }
  const review = db.prepare(`
    SELECT rowid, meta_json FROM messages
    WHERE contact_id = ? AND sender = 'note'
      AND json_extract(meta_json, '$.scopeReview') = 1
      AND json_extract(meta_json, '$.scopeReviewResolved') IS NOT 1
    ORDER BY rowid DESC LIMIT 1
  `).get(contactId);
  if (!review) {
    const contact = db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(contactId);
    const claraReview = db.prepare("SELECT json_extract(meta_json,'$.claraReview') AS is_review FROM messages WHERE contact_id=? AND sender='note' ORDER BY rowid DESC LIMIT 1").get(contactId)?.is_review === 1;
    const pending = contact?.ai_paused_until && (!isScopeReviewPause(contact.ai_paused_until) || claraReview)
      ? db.prepare(`SELECT rowid,id,body,meta_json FROM messages WHERE contact_id=? AND sender='client'
          AND rowid > ? AND json_extract(meta_json,'$.isolatedReceptionSessionId') IS NULL
          ORDER BY rowid`).all(contactId,lastAnsweredRow(contactId)) : [];
    const simulationFlags = pending.map(m => JSON.parse(m.meta_json || '{}').simulated === true);
    if (simulationFlags.includes(true) && simulationFlags.includes(false)) {
      return { scopeReviewBlocked:true, reason:'Mensagens de canais diferentes exigem revisão da equipe.' };
    }
    db.prepare('UPDATE contacts SET ai_paused_until = NULL WHERE id = ?').run(contactId);
    const scopeCheck = scopeReviewContinuation(pending);
    if (scopeCheck.reason) {
      pauseForScopeReview(contactId,'',scopeCheck.reason,scopeCheck.flaggedMessageIds.at(-1));
      return {scopeReviewBlocked:true,reason:scopeCheck.reason};
    }
    for (const message of pending) {
      if (pauseClaraCancellationForReview(contactId,message.id,message.body,claraHomologationUnitSelected())) {
        return {scopeReviewBlocked:true,reason:'Cancelamento exige revisão humana.'};
      }
    }
    if (claraReview && pending.length && pending.every(message=>pickupAddressInquiry(message.body)) && String(getSetting('company_profile',{})?.pickupAddress || '').trim()) {
      const notes = db.prepare("SELECT rowid,body,meta_json FROM messages WHERE contact_id=? AND sender='note' AND rowid>? AND json_extract(meta_json,'$.claraReview')=1 ORDER BY rowid").all(contactId,pending[0].rowid);
      for (const note of notes) {
        const preceding = pending.findLast(message=>message.rowid<note.rowid);
        const meta = JSON.parse(note.meta_json || '{}');
        if (preceding && pickupAddressInquiry(preceding.body) && (meta.pickupAddressReview === true || note.body === 'A solicitação precisa de revisão humana. Atendimento pausado.')) {
          db.prepare("UPDATE messages SET meta_json=json_set(meta_json,'$.pickupAddressReviewResolved',json('true')) WHERE rowid=?").run(note.rowid);
        }
      }
    }
    const pendingText = getAutoReplyConfig().aiFallback && getSetting('ai_config', {}).autoReply !== false
      ? pending.map(m => String(m.body || '').trim()).filter(Boolean).join('\n') : '';
    return {scopeReview:false,pendingText,contextFromRowid:pending[0]?.rowid,simulated:pending.length > 0 && simulationFlags.every(Boolean)};
  }

  let reviewMeta = {};
  try { reviewMeta = JSON.parse(review.meta_json || '{}'); } catch {}
  const contextFromRowid = Number(reviewMeta.contextFromRowid) || db.prepare(`
    SELECT MAX(rowid) AS rowid FROM messages WHERE contact_id = ? AND sender = 'client' AND rowid < ?
  `).get(contactId, review.rowid)?.rowid || review.rowid;
  const lastReplyRowid = lastAnsweredRow(contactId, contextFromRowid);
  const pending = db.prepare(`
    SELECT id, body, meta_json FROM messages
    WHERE contact_id = ? AND sender = 'client' AND rowid >= ? AND rowid > ? AND json_extract(meta_json,'$.isolatedReceptionSessionId') IS NULL
    ORDER BY rowid
  `).all(contactId, contextFromRowid, lastReplyRowid);
  const simulationFlags = pending.map(m => JSON.parse(m.meta_json || '{}').simulated === true);
  if (simulationFlags.includes(true) && simulationFlags.includes(false)) {
    return { scopeReviewBlocked:true, reason:'Mensagens de canais diferentes exigem revisão da equipe.' };
  }
  const scopeCheck = scopeReviewContinuation(pending);
  const resumablePending = scopeCheck.reason ? scopeCheck.safeMessages : pending;
  const pendingText = resumablePending.map((message) => String(message.body || '').trim()).filter(Boolean).join('\n');
  const skippedMessageIds = pending.filter((message) => !resumablePending.includes(message)).map((message) => message.id).filter(Boolean);
  if (scopeCheck.reason && !scopeCheck.hasBusinessIntent) {
    db.prepare(`
      UPDATE messages SET body = ?,
        meta_json = json_set(meta_json, '$.scopeReviewResumeBlockedAt', ?, '$.scopeReviewResumeBlockedReason', ?)
      WHERE rowid = ? AND json_extract(meta_json, '$.scopeReviewResolved') IS NOT 1
    `).run(`Revisão humana necessária: a conversa continua pausada porque a mensagem ainda está fora do escopo. Motivo: ${scopeCheck.reason}`, resumedAt, scopeCheck.reason, review.rowid);
    return { scopeReview: true, scopeReviewBlocked: true, reason: scopeCheck.reason, contextFromRowid, pendingText };
  }

  db.prepare('UPDATE contacts SET ai_paused_until = NULL WHERE id = ?').run(contactId);
  db.prepare(`
    UPDATE messages
    SET body = ?, agent_name = 'Equipe',
        meta_json = json_set(meta_json, '$.scopeReviewResolved', json('true'), '$.scopeReviewResolvedAt', ?, '$.scopeReviewResumeClaimedAt', ?)
    WHERE rowid = ? AND json_extract(meta_json, '$.scopeReviewResolved') IS NOT 1
  `).run('Revisão concluída: a equipe retomou a IA para esta conversa. O atendimento automático está ativo novamente.', resumedAt, resumedAt, review.rowid);

  if (pendingText) {
    db.prepare(`
      UPDATE messages SET meta_json = json_set(meta_json, '$.scopeReviewResumeMessageIds', json(?), '$.scopeReviewExcludedMessageIds', json(?)) WHERE rowid = ?
    `).run(JSON.stringify(resumablePending.map((message) => message.id)), JSON.stringify(skippedMessageIds), review.rowid);
  }
  return {
    scopeReview: true,
    contextFromRowid,
    pendingText,
    simulated: resumablePending.length > 0 && resumablePending.every((message) => {
      try { return JSON.parse(message.meta_json || '{}').simulated === true; } catch { return false; }
    }),
    excludeMessageIds: skippedMessageIds,
  };
}

export function isAutomationPaused(contact) {
  return Boolean(contact?.ai_paused_until && Date.parse(contact.ai_paused_until) > Date.now());
}

// Cliente que manda várias mensagens seguidas ("oi" / "tudo bem?" / "quanto custa?") recebe UMA
// resposta da IA, depois de ficar aiDebounceSec sem mandar nada. Cada mensagem nova adia a resposta;
// a IA lê o histórico, então vê todas.
// Limite: fica em memória (um processo só); se o servidor reiniciar durante a espera, essa resposta não sai.
const aiTurn = new Map();
const aiRetryInFlight = new Set();
const aiGenerationInFlight = new Set();
const aiPending = new Map();
const checklistFollowups = new Map();

export function hasPendingReceptionWork() {
  const prefix=`${unidadeAtualId()}:`;
  return [aiRetryInFlight,aiGenerationInFlight,aiPending,checklistFollowups]
    .some(queue=>[...queue.keys()].some(key=>key.startsWith(prefix)));
}

export function scheduleChecklistFollowup(contactId, send, { simulated = false, numeroId = lastClientNumero(contactId), automationOrigin = null } = {}) {
  const key = `${unidadeAtualId()}:${contactId}`;
  clearTimeout(checklistFollowups.get(key)?.timer);
  const clients = db.prepare("SELECT rowid, body, meta_json FROM messages WHERE contact_id = ? AND sender = 'client' ORDER BY rowid").all(contactId);
  const customerMessages = clients.map((message) => {
    let meta = {}; try { meta = JSON.parse(message.meta_json || '{}'); } catch {}
    return { body: message.body, hasImage: Boolean(meta.imageUrl), messageId: message.rowid };
  });
  if (!customerMessages.at(-1)?.hasImage) return;
  const aiMessages = db.prepare("SELECT body FROM messages WHERE contact_id = ? AND sender = 'ai' ORDER BY rowid").all(contactId);
  const acknowledgement = String(aiMessages.at(-1)?.body || '');
  if (!/\b(?:recebi|recebemos)\b/i.test(acknowledgement) || acknowledgement.includes('?')) return;
  const question = nextOrderChecklistReply({
    customerMessages, aiMessages, products: listCatalogProducts(), companyProfile: getSetting('company_profile', {}), allowUnquantifiedProduct: true,
    checklistOrder: ['quantidade', 'pagamento', 'arte'],
  });
  if (!question || !/^(?:Qual quantidade voc[eê] precisa\?|Qual forma de pagamento voc[eê] prefere\?|Pode nos enviar a arte quando desejar\.)$/i.test(question)) return;
  const anchor = latestMessageRow(contactId);
  const timer = scheduleBackground(async () => {
    if (checklistFollowups.get(key)?.anchor !== anchor) return;
    checklistFollowups.delete(key);
    const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);
    if (!contact || latestMessageRow(contactId) !== anchor || isAutomationPaused(contact) || (!simulated && !originAllowed(contactId,{numeroId,automationOrigin}))) return;
    if (db.prepare("SELECT 1 FROM messages WHERE contact_id = ? AND rowid > ? AND sender IN ('client', 'human', 'ai') LIMIT 1").get(contactId, anchor)) return;
    const id = uid('msg');
    const now = new Date().toISOString();
    db.prepare("INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'ai', 'Clara', ?, ?, ?)")
      .run(id, contactId, question, JSON.stringify({ checklistFollowup: true, simulated }), now);
    const followupRow = latestMessageRow(contactId);
    let result = { sent: false, simulated: true };
    if (!simulated) {
      const delayedBlock = await waitOperationalSpacing(contact, { ai: true });
      const refreshed = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);
      if (delayedBlock) result = (recordGuardrailBlock(contactId, delayedBlock, id), { sent: false, reason: delayedBlock.message, blockedBy: delayedBlock.id });
      else if (latestMessageRow(contactId) !== followupRow || isAutomationPaused(refreshed)) result = { sent: false, reason: 'Follow-up cancelado: a conversa mudou ou foi pausada.', blockedBy: 'stale' };
      else result = await sendSafely(send, question, refreshed, { ai: true, messageId: id, numeroId, automationOrigin });
    }
    if (!simulated) recordSendResult(id, result);
  }, 12_000);
  checklistFollowups.set(key, { timer, anchor });
}

function latestMessageRow(contactId) {
  return db.prepare('SELECT rowid FROM messages WHERE contact_id = ? ORDER BY rowid DESC LIMIT 1').get(contactId)?.rowid || 0;
}

function updatedSince(contactId, rowid) {
  return Boolean(db.prepare("SELECT 1 FROM messages WHERE contact_id = ? AND rowid > ? AND sender IN ('client', 'human') LIMIT 1").get(contactId, rowid));
}

function receptionPending(contactId,session,numeroId){
  const answered=db.prepare(`SELECT COALESCE(MAX(rowid),?) n FROM messages WHERE contact_id=? AND rowid>?
    AND json_extract(meta_json,'$.sent')=1 AND ((sender='ai' AND json_extract(meta_json,'$.isolatedReceptionSessionId')=?)
    OR (sender='human' AND json_extract(meta_json,'$.numeroId')=?))`).get(session.boundary,contactId,session.boundary,session.id,numeroId).n;
  return db.prepare(`SELECT rowid,id,body,meta_json FROM messages WHERE contact_id=? AND rowid>? AND sender='client' AND json_extract(meta_json,'$.isolatedReceptionSessionId')=? ORDER BY rowid`)
    .all(contactId,answered,session.id).filter(m=>!session.excludedIds.includes(m.id));
}
function pendingCommercialReview(contactId){
  return Boolean(db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraOrderReview') IS NOT NULL AND json_extract(meta_json,'$.claraOrderDecision') IS NULL LIMIT 1").get(contactId));
}
function artworkWaitingOrders(contactId,homologation=false){
  return db.prepare("SELECT * FROM orders WHERE contact_id=? AND customer_origin=? AND substr(client_request_id,1,6)='clara_' AND op_stage IN ('recebido','preparo','aprovacao')").all(contactId,homologation?'Homologação Clara':'WhatsApp');
}
async function awaitingArtworkReply(contactId,numeroId,session,pending,profile,homologation=false){
  const candidates=artworkWaitingOrders(contactId,homologation);
  if(!candidates.length&&!session.awaitingArtworkOrderId)return undefined;
  if(candidates.length!==1||(session.awaitingArtworkOrderId&&session.awaitingArtworkOrderId!==candidates[0].id))return null;
  let state,signal;
  if(homologation){
    if(!claraHomologationAllowed())return null;
    const order=candidates[0],summaryId=order.client_request_id.slice(6);
    const review=db.prepare("SELECT rowid FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraOrderReview.homologation')=1 AND json_extract(meta_json,'$.claraOrderReview.summaryId')=? AND json_extract(meta_json,'$.claraOrderDecision.orderId')=? AND json_extract(meta_json,'$.claraOrderDecision.action')='approve'").get(contactId,summaryId,order.id);
    const summary=db.prepare("SELECT body,meta_json FROM messages WHERE id=? AND contact_id=? AND sender='ai'").get(summaryId,contactId);
    const meta=JSON.parse(summary?.meta_json||'{}'),q=meta.claraQuote;
    const total=Math.round(Number(order.total_amount)*100);
    if(!review||meta.claraHomologationReply!==true||meta.simulated!==true||!q?.homologation||q.text!==summary.body||q.totalCents!==total||!Number.isSafeInteger(total)||total<=0||q.logistics!=='retirada'||order.logistics_state!=='retirada'||q.items?.length!==1||order.deposit_required_cents!==Math.ceil(total/2)||JSON.parse(order.payment_terms_json||'{}').kind!=='upfront_50')return null;
    const lines=db.prepare('SELECT * FROM order_lines WHERE order_id=?').all(order.id),item=q.items[0];
    if(lines.length!==1)return null;
    const line=lines[0];
    if(line.cancelled_qty!==0||line.product_id!==item.product_id||(line.variant_id||null)!==(item.variant_id||null)||line.ordered_qty!==item.quantity||line.unit_price_cents!==item.unit_price_cents)return null;
    if(db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND rowid>? AND sender='note' AND (json_extract(meta_json,'$.claraCancellationReview')=1 OR json_extract(meta_json,'$.claraReview')=1 OR json_extract(meta_json,'$.pilotCommercialReview')=1 OR json_extract(meta_json,'$.scopeReview')=1 OR json_extract(meta_json,'$.securityBlocked')=1 OR json_extract(meta_json,'$.securityReview')=1) LIMIT 1").get(contactId,review.rowid))return null;
    const entry=db.prepare("SELECT * FROM fin_entries WHERE origin_type='order' AND order_id=? AND origin_ref_id=?").get(order.id,order.id);
    if(!entry||entry.amount_cents-entry.discount_cents!==total||entry.paid_cents!==0||entry.refunded_cents!==0)return {done:true};
    const {approvedClaraArtwork}=await import('./order-assets.mjs');
    state={order,total};
    signal=db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND json_extract(meta_json,'$.claraHomologationPixRequest')=1 AND json_extract(meta_json,'$.orderId')=?").get(contactId,order.id)?'sent':approvedClaraArtwork(order.id)?'ready':'awaiting_art';
  }else{
    const {reviewedPixOrder}=await import('./clara-production-notice.mjs');
    const {claraArtworkSignalStatus}=await import('./clara-artwork-signal.mjs');
    state=reviewedPixOrder(candidates[0].id);
    if(!state||state.numeroId!==numeroId)return null;
    signal=claraArtworkSignalStatus(state.order.id);
  }
  if(!['awaiting_art','ready','unavailable'].includes(signal))return {done:true};
  if(pending.length!==1)return null;
  const text=String(pending[0].body||'').normalize('NFD').replace(/\p{Diacritic}/gu,'').trim().toLowerCase().replace(/[?!.,]+$/,'');
  const brl=cents=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents/100);
  const quote=db.prepare("SELECT meta_json FROM messages WHERE id=? AND contact_id=? AND sender='ai'").get(state.order.client_request_id.slice(6),contactId);
  const deadline=JSON.parse(quote?.meta_json||'{}').claraQuote?.deadlineHours;
  if(/^(?:obrigad[oa]|valeu|ok|ta bom|tudo bem|entendi)$/.test(text))return {text:'Por nada! A equipe continua acompanhando seu pedido.'};
  if(/^(?:qual (?:e )?o (?:valor|preco) e (?:o )?prazo|quanto fica e qual (?:e )?o prazo)$/.test(text)&&Number.isSafeInteger(deadline)&&deadline>0)return {text:'O valor total combinado é '+brl(state.total)+'. O prazo mínimo é de '+deadline+'h após o sinal, com a arte aprovada.'};
  if(/^(?:qual (?:e )?o (?:valor|preco)(?: total)?(?: do pedido)?|quanto (?:custa|fica)(?: o pedido)?|qual (?:e )?o total)$/.test(text))return {text:'O valor total combinado do pedido é '+brl(state.total)+'.'};
  if(/^(?:qual (?:e )?o prazo(?: de (?:producao|entrega))?|quanto tempo demora(?: para ficar pront[oa])?)$/.test(text)&&Number.isSafeInteger(deadline)&&deadline>0)return {text:'O prazo mínimo combinado é de '+deadline+'h após o pagamento do sinal, com a arte aprovada.'};
  if(/^(?:como (?:esta|ficou) a arte|qual (?:e )?o status (?:da arte|do pedido)|a arte (?:ja )?esta pronta|ja esta pronto|o pedido (?:ja )?esta pronto)$/.test(text))return {text:signal==='ready'?'A arte está aprovada. Nossa equipe vai dar continuidade ao pedido.':'A equipe está cuidando da arte. O sinal só será solicitado após a aprovação da arte.'};
  if(/^(?:me (?:manda|envia) (?:o )?pix|pode (?:mandar|enviar) o pix|qual (?:e )?o valor do sinal|posso pagar(?: agora)?|como (?:faco para )?pagar)$/.test(text))return {text:signal==='ready'?'Nossa equipe vai confirmar a solicitação do sinal antes do envio.':'O pagamento do sinal será solicitado após a aprovação da arte.'};
  if(/^(?:qual (?:e )?o endereco(?: da loja)?|onde fica(?: a loja)?)$/.test(text)&&typeof profile?.pickupAddress==='string'&&profile.pickupAddress.trim())return {text:'Nosso endereço para retirada é '+profile.pickupAddress.trim()+'.'};
  if(/^(?:aceita(?:m|mos)? (?:pix|cartao|credito|debito)|voces aceitam (?:pix|cartao|credito|debito))$/.test(text)){
    const fact=knownPixAcceptanceReply(String(pending[0].body||''),profile)||knownCardAcceptanceReply(String(pending[0].body||''),profile);
    return fact?{text:fact}:null;
  }
  return null;
}
async function replyWithReception(contactId,send,options){
  const {reception,numeroId}=options;
  const key=`${unidadeAtualId()}:${contactId}`;
  const verify=()=>reception.verifyBinding(contactId);
  const admitted=()=>currentReceptionSession(contactId,numeroId,reception.id,verify());
  const session=admitted();
  if(!session)return {paused:true,replyText:null};
  if(aiGenerationInFlight.has(key)||aiRetryInFlight.has(key)){
    aiPending.set(key,{contactId,text:'',send,options});
    return {scheduled:true,replyText:null};
  }
  const contact=db.prepare('SELECT * FROM contacts WHERE id=?').get(contactId);
  const pending=receptionPending(contactId,session,numeroId);
  if(!pending.length||pending.some(m=>JSON.parse(m.meta_json||'{}').isolatedReceptionReady!==true))return {replyText:null};
  const sourceRow=pending.at(-1).rowid;
  const anchor=latestMessageRow(contactId);
  const ticket=aiTurn.get(key)||0;
  const current=()=>{
    return Boolean(!receptionEmergencyStopped()&&getSetting('ai_config',{}).autoReply!==false&&admitted()&&(aiTurn.get(key)||0)===ticket&&!updatedSince(contactId,anchor));
  };
  const pause=(reason,meta={})=>current()?pauseReceptionReview(contactId,numeroId,session.id,verify(),reason,sourceRow,meta):{stale:true,replyText:null};
  const scope=scopeReviewContinuation(pending);
  if(scope.reason||pending.some(m=>isCancellationRequest(m.body)))return pause(scope.reason||'Cancelamento exige revisão humana.');
  const blocked=operationalGuardrailBlock(contact,{ai:true});
  if(blocked){recordGuardrailBlock(contactId,blocked);return {blocked:true,replyText:null};}
  if(receptionEmergencyStopped()||getSetting('ai_config',{}).autoReply===false)return {blocked:true,replyText:null};
  aiGenerationInFlight.add(key);
  try{
    const input=pending.slice(-20).map(m=>String(m.body||'').trim()).filter(Boolean).join('\n');
    if(pendingCommercialReview(contactId))return pause('Decida o pedido pendente antes de retomar.',{pilotCommercialReview:true});
    const waiting=await awaitingArtworkReply(contactId,numeroId,session,pending,getSetting('company_profile',{}));
    if(!current())return {stale:true,replyText:null};
    if(waiting===null)return pause('Alteração ou dúvida sobre pedido em andamento exige revisão humana.',{pilotCommercialReview:true});
    if(waiting?.done)return {paused:true,replyText:null};
    const reply=waiting?.text?{replyText:waiting.text,awaitingArtwork:true}:await processIncomingMessage(contactId,input,{live:true,operational:false,isCurrent:current,receptionSession:{id:session.id,numeroId,binding:verify(),boundary:session.boundary,sourceRow},excludeMessageIds:session.excludedIds,imageDataUrl:sourceRow===reception.sourceRow?options.imageDataUrl:''});
    if(reply?.commercialAcceptanceAck||reply?.awaitingArtwork){
      if(!current())return {stale:true,replyText:null};
      const body=reply.commercialAcceptanceAck||reply.replyText, id=uid('msg');
      db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'ai','Clara',?,?,?)").run(id,contactId,body,JSON.stringify({sent:false,numeroId,isolatedReceptionSessionId:session.id,...(reply.commercialAcceptanceAck?{claraCommercialAcceptanceAck:true,confirmationId:reply.commercialReview.meta.claraOrderReview.confirmationId}:{claraArtworkInformation:true})}),new Date().toISOString());
      const spacing=await waitOperationalSpacing(contact,{ai:true});
      const result=spacing?(recordGuardrailBlock(contactId,spacing,id),{sent:false,reason:spacing.message,blockedBy:spacing.id}):current()?await sendSafely(send,body,contact,{ai:true,messageId:id,numeroId,reception:{current}}):{sent:false,blockedBy:'session-stale',reason:'Sessão indisponível.'};
      recordSendResult(id,result);
      if(reply.commercialAcceptanceAck&&current())return {...pause(reply.commercialReview.reason,{...reply.commercialReview.meta,relatedMessageId:id}),sent:Boolean(result.sent??result.sentViaWhatsApp)};
      if(!Boolean(result.sent??result.sentViaWhatsApp)&&current())pause('Envio não confirmado. Confira no WhatsApp original antes de continuar.');
      return {...reply,sent:Boolean(result.sent??result.sentViaWhatsApp)};
    }
    if(reply?.replyText&&reply.messageId){
      const spacing=await waitOperationalSpacing(contact,{ai:true});
      const result=spacing ? (recordGuardrailBlock(contactId,spacing,reply.messageId),{sent:false,reason:spacing.message,blockedBy:spacing.id})
        : current()?await sendSafely(send,reply.replyText,contact,{ai:true,messageId:reply.messageId,numeroId,reception:{current}}):{sent:false,reason:'Sessão indisponível ou conversa atualizada.',blockedBy:'session-stale'};
      recordSendResult(reply.messageId,result);
      if(!Boolean(result.sent??result.sentViaWhatsApp)&&current())pause('Envio não confirmado. Confira no WhatsApp original antes de continuar.');
      return {...reply,sent:Boolean(result.sent??result.sentViaWhatsApp)};
    }
    return reply;
  }finally{
    aiGenerationInFlight.delete(key);
    const queued=aiPending.get(key);
    if(queued){aiPending.delete(key);queueMicrotask(()=>runBackground(()=>replyWithAi(queued.contactId,queued.text,queued.send,queued.options)));}
  }
}
function resolvedPickupAddressReview(contactId,session,pending,contact){
  const address=getSetting('company_profile',{})?.pickupAddress;
  if(session.purpose!=='mug_order_review'||!session.paused||!session.reviewRow||typeof address!=='string'||!address.trim()||(contact?.ai_paused_until||null)!==session.globalPause)return false;
  if(!pending.length||pending[0].rowid!==session.reviewRow||pending.some(m=>!pickupAddressInquiry(m.body)||JSON.parse(m.meta_json||'{}').isolatedReceptionReady!==true||isCancellationRequest(m.body))||scopeReviewContinuation(pending).reason)return false;
  const notes=db.prepare("SELECT rowid,meta_json FROM messages WHERE contact_id=? AND sender='note' AND rowid>? AND json_extract(meta_json,'$.isolatedReceptionSessionId')=? ORDER BY rowid").all(contactId,session.boundary,session.id);
  if(notes.length!==1||notes[0].rowid<=session.reviewRow)return false;
  const meta=JSON.parse(notes[0].meta_json||'{}');
  return meta.internal===true&&meta.pickupAddressReview===true&&!meta.securityReview&&!meta.scopeReview&&!meta.claraCancellationReview&&!meta.claraOrderReview;
}
export async function resumeReceptionSession(contactId,numeroId,sessionId,verifyBinding,send){
  const binding=verifyBinding(contactId);
  const session=currentReceptionSession(contactId,numeroId,sessionId,binding,{allowPaused:true});
  if(!session)return {ok:false,reason:'Sessão ausente, expirada ou alterada.'};
  if(session.commercialClosed)return {ok:false,reason:'Pedido registrado; sessão comercial encerrada.'};
  if(session.purpose==='mug_order_review'&&db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraOrderReview.privateSessionId')=? AND json_extract(meta_json,'$.claraOrderDecision') IS NULL").get(contactId,sessionId))return {ok:false,reason:'Decida o pedido pendente ou revogue a sessão antes de retomar.'};
  const pending=receptionPending(contactId,session,numeroId);
  let excluded=session.excludedIds;
  let resumable=pending;
  const contact=db.prepare('SELECT ai_paused_until FROM contacts WHERE id=?').get(contactId);
  const resolvedAddress=resolvedPickupAddressReview(contactId,session,pending,contact);
  if(session.reviewRow&&!resolvedAddress){
    resumable=pending.filter(m=>m.rowid>session.reviewRow);
    const scope=scopeReviewContinuation(resumable);
    if(scope.reason||!scope.hasBusinessIntent||resumable.some(m=>isCancellationRequest(m.body))||resumable.some(m=>JSON.parse(m.meta_json||'{}').isolatedReceptionReady!==true))return {ok:false,reason:'Revisão humana exige nova mensagem comercial segura.'};
    const old=db.prepare("SELECT id FROM messages WHERE contact_id=? AND sender='client' AND rowid>? AND rowid<=? AND json_extract(meta_json,'$.isolatedReceptionSessionId')=?").all(contactId,session.boundary,session.reviewRow,session.id);
    excluded=[...new Set([...excluded,...old.map(m=>m.id)])];
  }else if(pending.some(m=>JSON.parse(m.meta_json||'{}').isolatedReceptionReady!==true)||scopeReviewContinuation(pending).reason||pending.some(m=>isCancellationRequest(m.body)))return {ok:false,reason:'Revisão da mensagem ainda pendente.'};
  if(!updateReceptionSession(contactId,numeroId,sessionId,binding,{paused:false,reviewRow:null,excludedIds:excluded,globalPause:contact?.ai_paused_until||null}))return {ok:false,reason:'Sessão alterada.'};
  if(!resumable.length)return {ok:true};
  const reply=await replyWithReception(contactId,send,{numeroId,reception:{id:sessionId,verifyBinding}});
  if(!currentReceptionSession(contactId,numeroId,sessionId,verifyBinding(contactId)))return {ok:false,reason:'Sessão alterada, pausada ou indisponível.'};
  return {ok:true,sent:reply?.sent===true,scheduled:Boolean(reply?.scheduled)};
}

async function replyWithAi(contactId, text, send, options = {}) {
  if(options.reception)return replyWithReception(contactId,send,options);
  if (options.homologation && !claraHomologationAllowed()) return {paused:true,replyText:null};
  const key = `${unidadeAtualId()}:${contactId}`;
  if (aiGenerationInFlight.has(key) || aiRetryInFlight.has(key)) {
    aiPending.set(key, { contactId, text, send, options });
    return { scheduled: true, replyText: null };
  }
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);
  const savedOrigin = storedOrigin(contactId);
  const automationOrigin = options.automationOrigin || savedOrigin.automationOrigin;
  const numeroId = options.numeroId || savedOrigin.numeroId;
  if (!options.simulated && automationOrigin && !sourceAllowed(contactId,automationOrigin)) return pauseClaraReview(contactId,'Origem de transferencia exige revisao humana.');
  if (isAutomationPaused(contact) || (!options.simulated && !originAllowed(contactId,{numeroId,automationOrigin}))) return null;
  if (!options.simulated && mixedPilotOrigins(contactId)) return pauseClaraReview(contactId,'Mensagens em numeros diferentes exigem revisao da equipe.');
  const initialBlock = operationalGuardrailBlock(contact, { ai: true, simulated: options.simulated === true });
  if (initialBlock) { recordGuardrailBlock(contactId, initialBlock); return { blocked: true, reason: initialBlock.message, blockedBy: initialBlock.id }; }
  const ticket = aiTurn.get(key) || 0;
  const anchor = latestMessageRow(contactId);
  const current = () => (options.simulated||originAllowed(contactId,{numeroId,automationOrigin})) && (aiTurn.get(key) || 0) === ticket && !updatedSince(contactId, anchor) && !isAutomationPaused(db.prepare('SELECT ai_paused_until FROM contacts WHERE id = ?').get(contactId));
  aiGenerationInFlight.add(key);
  try {
    const approvalId = options.approvalId || null;
    const inputText = options.resumeText || pendingClientText(contactId) || text;
    if(options.homologation){
      if(pendingCommercialReview(contactId)){
        db.prepare("UPDATE contacts SET ai_paused_until='9999-12-31T23:59:59.999Z' WHERE id=?").run(contactId);
        return {paused:true,reviewRequired:true,replyText:null};
      }
      const latest=db.prepare("SELECT body,meta_json FROM messages WHERE contact_id=? AND sender='client' ORDER BY rowid DESC LIMIT 1").get(contactId);
      const lm=JSON.parse(latest?.meta_json||'{}');
      const waiting=await awaitingArtworkReply(contactId,null,{},lm.simulated&&lm.claraHomologation&&latest.body===inputText?[latest]:[],getSetting('company_profile',{}),true);
      if(!current())return {stale:true,replyText:null};
      if(waiting===null)return pauseClaraReview(contactId,'Alteração ou dúvida sobre pedido em andamento exige revisão humana.',{pilotCommercialReview:true});
      if(waiting?.done)return {paused:true,replyText:null};
      if(waiting?.text){
        const id=uid('msg');db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'ai','Clara',?,?,?)").run(id,contactId,waiting.text,JSON.stringify({simulated:true,claraHomologationReply:true,claraArtworkInformation:true}),new Date().toISOString());
        return {messageId:id,replyText:waiting.text,agentName:'Clara'};
      }
    }
    const reply = await processIncomingMessage(contactId, inputText, { live: true, operational: !options.simulated, homologation: options.homologation === true, isCurrent: current, approvalId, contextFromRowid: options.contextFromRowid, excludeMessageIds: options.excludeMessageIds, imageDataUrl: options.imageDataUrl });
    const finalHandoffIsCurrent = () => reply?.handoffToHuman
      && (aiTurn.get(key) || 0) === ticket
      && !updatedSince(contactId, anchor);
    if (options.homologation) {
      if (reply?.replyText && (current() || finalHandoffIsCurrent()) && claraHomologationAllowed()) {
        if (approvalId) consumeApproval(approvalId,reply.messageId);
        if (!reply.handoffToHuman) scheduleChecklistFollowup(contactId,async()=>({sent:false,simulated:true}),{simulated:true});
      } else if (approvalId) {
        markContinuation(approvalId,'blocked',reply?.messageId || null);
      }
      return reply;
    }
    if (reply?.replyText && (current() || finalHandoffIsCurrent())) {
      if (approvalId) markContinuation(approvalId, 'generated', reply.messageId);
      const delayedBlock = await waitOperationalSpacing(contact, { ai: true });
      const sent = delayedBlock
        ? (recordGuardrailBlock(contactId, delayedBlock, reply.messageId), { sent: false, reason: delayedBlock.message, blockedBy: delayedBlock.id })
        : !current() && !finalHandoffIsCurrent()
          ? (recordGuardrailBlock(contactId, { id: 'stale', message: 'Resposta descartada: conversa atualizada antes do envio.' }, reply.messageId), { sent: false, reason: 'Resposta obsoleta.', blockedBy: 'stale' })
          : await sendSafely(send, reply.replyText, contact, { ai: true, simulated: options.simulated === true, messageId: reply.messageId, numeroId, automationOrigin });
      recordSendResult(reply.messageId, sent);
      if (Boolean(sent.sent ?? sent.sentViaWhatsApp) && !reply?.handoffToHuman) scheduleChecklistFollowup(contactId, send, { simulated: options.simulated === true, numeroId, automationOrigin });
      if (approvalId) {
        if (Boolean(sent.sent ?? sent.sentViaWhatsApp)) consumeApproval(approvalId, reply.messageId);
        else if (sent.ambiguous) {
          requireApprovalRecovery(approvalId, reply.messageId);
          db.prepare("UPDATE messages SET meta_json = json_set(meta_json, '$.approvalDeliveryAmbiguous', json('true'), '$.sent', json('false'), '$.reason', ?) WHERE id = ?").run(sent.reason || 'Resultado do envio pelo WhatsApp incerto.', reply.messageId);
        } else {
          markContinuation(approvalId, 'delivery_failed', reply.messageId);
          db.prepare("UPDATE messages SET meta_json = json_set(meta_json, '$.aiFailed', json('true'), '$.approvalDeliveryFailed', json('true'), '$.reason', ?) WHERE id = ?").run(sent.reason || 'Falha no envio pelo WhatsApp.', reply.messageId);
        }
      }
    } else if (approvalId) {
      if (reply?.messageId && !current()) db.prepare("UPDATE messages SET meta_json = json_set(meta_json, '$.stale', json('true'), '$.sent', json('false'), '$.reason', ?) WHERE id = ?").run('Resposta descartada: conversa atualizada ou intervenção humana.', reply.messageId);
      markContinuation(approvalId, current() ? 'failed' : 'stale', reply?.messageId || null);
    } else if (reply?.messageId && !current()) db.prepare("UPDATE messages SET meta_json = json_set(meta_json, '$.stale', json('true'), '$.sent', json('false'), '$.reason', ?) WHERE id = ?").run('Resposta descartada: conversa atualizada ou intervenção humana.', reply.messageId);
    return reply;
  } finally {
    aiGenerationInFlight.delete(key);
    const pending = aiPending.get(key);
    if (pending) {
      aiPending.delete(key);
      queueMicrotask(() => runBackground(() => replyWithAi(pending.contactId, pending.text, pending.send, pending.options)));
    }
  }
}

export async function resumePendingAutomation(contactId, resumed, send) {
  if (resumed?.scopeReviewBlocked) return { resumed: false, scopeReviewBlocked: true, reason: resumed.reason };
  if (!resumed?.pendingText) return { resumed: false };
  if (claraHomologationUnitSelected() && (!resumed.simulated || !claraHomologationAllowed())) return {resumed:false,blocked:true};
  if (resumed.simulated) {
    const homologation = claraHomologationUnitSelected();
    const reply = homologation
      ? await replyWithAi(contactId,resumed.pendingText,async()=>({sent:false,simulated:true}),{homologation:true,simulated:true,resumeText:resumed.pendingText,contextFromRowid:resumed.contextFromRowid,excludeMessageIds:resumed.excludeMessageIds})
      : await processIncomingMessage(contactId, resumed.pendingText, { homologation, contextFromRowid: resumed.contextFromRowid, excludeMessageIds: resumed.excludeMessageIds });
    return { resumed: Boolean(reply?.replyText || reply?.scheduled), simulated: true, scheduled: Boolean(reply?.scheduled), messageId: reply?.messageId || null, aiFailed: reply?.aiFailed || null };
  }
  const {numeroId,automationOrigin} = storedOrigin(contactId);
  const transport = automationOrigin ? routedSend(contactId,automationOrigin,send) : text=>send(text,numeroId);
  const reply = await replyWithAi(contactId, resumed.pendingText, transport, {
    numeroId,automationOrigin,
    resumeText: resumed.pendingText,
    contextFromRowid: resumed.contextFromRowid,
    excludeMessageIds: resumed.excludeMessageIds,
  });
  const delivery = reply?.messageId && db.prepare("SELECT json_extract(meta_json,'$.sent') AS sent FROM messages WHERE id=? AND contact_id=?").get(reply.messageId,contactId);
  const sent = delivery?.sent === 1;
  return { resumed: Boolean(sent || reply?.scheduled), simulated: false, scheduled: Boolean(reply?.scheduled), messageId: reply?.messageId || null,
    aiFailed: reply?.aiFailed || (reply?.replyText && !sent ? 'Envio da resposta não confirmado; a equipe deve conferir a conversa.' : null) };
}

function clientTurnBefore(contactId, createdAt, excludedMessageId = '', beforeRowId = null) {
  const rowFilter = beforeRowId ? ' AND rowid < ?' : '';
  const rows = db.prepare(`SELECT sender, body FROM messages WHERE contact_id = ? AND created_at <= ? AND id != ?${rowFilter} ORDER BY created_at DESC, rowid DESC LIMIT 20`)
    .all(...(beforeRowId ? [contactId, createdAt, excludedMessageId, beforeRowId] : [contactId, createdAt, excludedMessageId]));
  const burst = [];
  for (const row of rows) {
    if (row.sender !== 'client') break;
    burst.unshift(String(row.body || '').trim());
  }
  return burst.filter(Boolean).join('\n');
}

export async function recoverDueAiTurns(send) {
  if (getSetting('ai_config', {}).autoReply === false) return;
  const due = db.prepare(`SELECT m.id, m.contact_id FROM messages m JOIN contacts c ON c.id = m.contact_id
    WHERE m.sender = 'ai' AND (c.ai_paused_until IS NULL OR c.ai_paused_until <= ?)
    AND json_extract(m.meta_json, '$.retryResolved') IS NOT 1
    AND json_extract(m.meta_json, '$.retryAt') <= ? ORDER BY m.rowid LIMIT 10`).all(new Date().toISOString(), Date.now());
  for (const failure of due) {
    await retryFailedAiTurn(failure.contact_id, failure.id, send, { automatic: true });
  }
}

export async function retryFailedAiTurn(contactId, failureMessageId, send, { automatic = false } = {}) {
  const key = `${unidadeAtualId()}:${contactId}`;
  if (aiGenerationInFlight.has(key)) return { ok: false, busy: true, error: 'Uma resposta automática está em andamento.' };
  if (aiRetryInFlight.has(key)) return { ok: false, busy: true, error: 'Uma nova tentativa já está em andamento.' };
  aiRetryInFlight.add(key);
  try {
  const failure = db.prepare("SELECT rowid, * FROM messages WHERE id = ? AND contact_id = ? AND sender = 'ai'").get(failureMessageId, contactId);
  if(failure&&JSON.parse(failure.meta_json||'{}').isolatedReceptionSessionId)return {ok:false,blocked:true,error:'Sessão de recepção não admite reenvio automático ou manual de resposta antiga.'};
  if (!failure) return { ok: false, error: 'Aviso de falha não encontrado.' };
  const meta = JSON.parse(failure.meta_json || '{}');
  if (meta.retryResolved) return { ok: false, error: 'Este aviso já foi recuperado.' };
  if (meta.deliveryAmbiguous || meta.approvalDeliveryAmbiguous) return { ok: false, ambiguous: true, error: 'A entrega anterior ficou incerta; confirme a conversa antes de tentar novamente.' };
  if (!meta.aiFailed) return { ok: false, error: 'Esta mensagem não é um aviso de falha da IA.' };
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);
  if (!contact) return { ok: false, error: 'Contato não encontrado.' };
  if (isAutomationPaused(contact)) return { ok: false, error: 'A automação está pausada para este contato.' };
  const approvalId = meta.humanApprovalId || null;
  const anchor = latestMessageRow(contactId);
  if (approvalId && anchor !== failure.rowid) return { ok: false, stale: true, error: 'A conversa mudou desde o aviso.' };
  const recent = approvalId ? [] : db.prepare(`SELECT rowid, id, sender, body, meta_json FROM messages
    WHERE contact_id = ? AND sender IN ('client', 'human', 'ai')
    AND NOT (sender = 'ai' AND COALESCE(json_extract(meta_json, '$.aiFailed'), 0) = 1
      AND json_extract(meta_json, '$.humanApprovalId') IS NULL)
    ORDER BY rowid DESC LIMIT 24`).all(contactId);
  const latest = recent[0];
  const resolve = () => db.prepare("UPDATE messages SET meta_json = json_set(meta_json, '$.retryResolved', json('true')) WHERE id = ?").run(failure.id);
  if (!approvalId && latest?.sender !== 'client') { resolve(); return { ok: true, waiting: true }; }
  const clientMeta = JSON.parse(latest?.meta_json || '{}');
  const simulated = clientMeta.simulated === true || claraHomologationUnitSelected();
  const homologation = claraHomologationUnitSelected();
  if (homologation && !claraHomologationAllowed()) return {ok:false,blocked:true,error:'Revisão do atendimento necessária.'};
  const {numeroId,automationOrigin} = storedOrigin(contactId,approvalId ? getApproval(approvalId)?.turnRowid ?? 0 : null);
  const transport = automationOrigin ? routedSend(contactId,automationOrigin,(text,id)=>send(text,contact,id)) : text=>send(text,contact,numeroId);
  if (!simulated && (mixedPilotOrigins(contactId) || !originAllowed(contactId,{numeroId,automationOrigin}))) return {ok:false,blocked:true,error:'Automacao desligada neste numero.'};
  if (automatic && !simulated && (!getAutoReplyConfig().aiFallback || !(numeroId || automationOrigin?.numeroId))) {
    db.prepare("UPDATE messages SET meta_json = json_remove(meta_json, '$.retryAt') WHERE id = ?").run(failure.id);
    return { ok: false, error: 'A equipe precisa revisar este canal antes de retomar.' };
  }
  if (latest && await reviewInbound(contactId, latest.body, latest.id)) { resolve(); return { ok: true, scopeReview: true }; }
  const originalText = approvalId ? clientTurnBefore(contactId, failure.created_at, failure.id, failure.rowid) : latest?.body?.trim();
  if (!originalText) return { ok: false, error: 'Não encontrei a mensagem original para reprocessar.' };
  if (!simulated) {
    const blocked = operationalGuardrailBlock(contact, { ai: true });
    if (blocked) { recordGuardrailBlock(contactId, blocked, failure.id); return { ok: false, blocked: true, error: blocked.message }; }
  }
  const attempt = Number(meta.retryAttempts || 0) + 1;
  db.prepare("UPDATE messages SET meta_json = json_patch(json_remove(meta_json, '$.retryAt'), ?) WHERE id = ?")
    .run(JSON.stringify({ retryAttempts: attempt, ...(attempt < 3 && meta.retryAt ? { retryAt: Date.now() + 30000 * attempt } : {}) }), failure.id);
  aiTurn.set(key, (aiTurn.get(key) || 0) + 1);
    const current = () => (simulated||originAllowed(contactId,{numeroId,automationOrigin})) && !updatedSince(contactId, anchor) && !isAutomationPaused(db.prepare('SELECT ai_paused_until FROM contacts WHERE id = ?').get(contactId));
    if (approvalId && !claimApprovalContinuation(approvalId)) return { ok: false, stale: true, error: 'A autorização já foi usada ou está sendo processada.' };
    if (approvalId && meta.approvalDeliveryFailed) {
      if (!current()) { markContinuation(approvalId, 'stale', failure.id); return { ok: false, stale: true, error: 'A conversa mudou desde a falha de envio.' }; }
      const delayedBlock = await waitOperationalSpacing(contact, { ai: true });
      if (delayedBlock || !current()) {
        const blocked = delayedBlock || { id: 'stale', message: 'Resposta descartada: conversa atualizada antes do envio.' };
        recordGuardrailBlock(contactId, blocked, failure.id);
        return { ok: false, blocked: Boolean(delayedBlock), stale: !delayedBlock, error: blocked.message };
      }
      const resent = await sendSafely(transport, failure.body, contact, { ai: true, messageId: failure.id, numeroId, automationOrigin });
      recordSendResult(failure.id, resent);
      if (Boolean(resent.sent ?? resent.sentViaWhatsApp)) {
        consumeApproval(approvalId, failure.id);
        db.prepare("UPDATE messages SET meta_json = json_set(meta_json, '$.retryResolved', json('true'), '$.aiFailed', json('false')) WHERE id = ?").run(failure.id);
        return { ok: true, messageId: failure.id, replyText: failure.body, sent: true, reusedGeneratedReply: true };
      }
      if (resent.ambiguous) { requireApprovalRecovery(approvalId, failure.id); return { ok: false, ambiguous: true, error: 'O resultado do envio ficou incerto; confira a conversa antes de tentar novamente.' }; }
      markContinuation(approvalId, 'delivery_failed', failure.id);
      return { ok: false, messageId: failure.id, replyText: failure.body, sent: false, error: resent.reason || 'Falha no envio pelo WhatsApp.' };
    }
    const excluded = recent.filter(message => message.sender === 'client' && classifyScopeReview(message.body)).map(message => message.id);
    const reply = await processIncomingMessage(contactId, originalText, { live: !simulated, operational: !simulated, homologation, excludeMessageIds: [failure.id, ...excluded], isCurrent: current, approvalId });
    if (!reply?.replyText) {
      if (approvalId) markContinuation(approvalId, 'failed', reply?.messageId || null);
      else if (reply?.messageId) db.prepare("UPDATE messages SET meta_json = json_set(meta_json, '$.retryResolved', json('true')) WHERE id = ?").run(reply.messageId);
      return { ok: false, error: reply?.aiFailed || 'A conversa foi atualizada.', ...reply };
    }
    if (!current()) {
      db.prepare("UPDATE messages SET meta_json = json_set(meta_json, '$.stale', json('true'), '$.sent', json('false'), '$.reason', ?) WHERE id = ?").run('Resposta descartada: conversa atualizada durante a tentativa.', reply.messageId);
      return { ok: false, stale: true, error: 'A conversa foi atualizada durante a tentativa; a resposta não foi enviada.' };
    }
    if (simulated) { if(approvalId && homologation) consumeApproval(approvalId,reply.messageId); resolve(); return { ok: true, ...reply, simulated: true }; }
    const delayedBlock = await waitOperationalSpacing(contact, { ai: true });
    if (delayedBlock || !current()) {
      const blocked = delayedBlock || { id: 'stale', message: 'Resposta descartada: conversa atualizada antes do envio.' };
      recordGuardrailBlock(contactId, blocked, reply.messageId);
      return { ok: false, blocked: Boolean(delayedBlock), stale: !delayedBlock, error: blocked.message };
    }
    const sent = await sendSafely(transport, reply.replyText, contact, { ai: true, messageId: reply.messageId, numeroId, automationOrigin });
    recordSendResult(reply.messageId, sent);
    if (approvalId && Boolean(sent.sent ?? sent.sentViaWhatsApp)) consumeApproval(approvalId, reply.messageId);
    if (approvalId && sent.ambiguous) { requireApprovalRecovery(approvalId, reply.messageId); return { ok: false, ambiguous: true, error: 'A entrega ficou incerta; confirme a conversa antes de tentar novamente.' }; }
    if (sent.ambiguous) {
      db.prepare("UPDATE messages SET meta_json = json_set(meta_json, '$.deliveryAmbiguous', json('true'), '$.retryReplyId', ?) WHERE id = ?").run(reply.messageId, failure.id);
      db.prepare("UPDATE messages SET meta_json = json_set(json_remove(meta_json, '$.retryAt'), '$.deliveryAmbiguous', json('true')) WHERE id = ?").run(failure.id);
      return { ok: false, ambiguous: true, error: 'A entrega ficou incerta; confirme a conversa antes de tentar novamente.' };
    }
    if (!Boolean(sent.sent ?? sent.sentViaWhatsApp)) {
      if (approvalId) markContinuation(approvalId, 'delivery_failed', reply.messageId);
      return { ok: false, error: sent.reason || 'Falha no envio pelo WhatsApp.' };
    }
    db.prepare("UPDATE messages SET meta_json = json_set(meta_json, '$.retryResolved', json('true'), '$.retryReplyId', ?) WHERE id = ?").run(reply.messageId, failure.id);
    return { ok: true, ...reply, sent: Boolean(sent.sent ?? sent.sentViaWhatsApp) };
  } finally {
    aiRetryInFlight.delete(key);
    const pending = aiPending.get(key);
    if (pending) {
      aiPending.delete(key);
      queueMicrotask(() => runBackground(() => replyWithAi(pending.contactId, pending.text, pending.send, pending.options)));
    }
  }
}

export async function continueAfterHumanApproval(approvalId, send) {
  const approval = getApproval(approvalId);
  if (!approval || !['approved', 'rejected', 'countered'].includes(approval.status)) return { ok: false, error: 'Decisão de aprovação inválida.' };
  if (approval.consumedAt) return { ok: false, stale: true, error: 'A autorização já foi usada ou está sendo processada.' };
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(approval.contactId);
  if (!contact) return { ok: false, error: 'Contato não encontrado.' };
  if (isAutomationPaused(contact)) { markContinuation(approval.id, 'blocked'); return { ok: false, blocked: true, error: 'A automação foi pausada por atendimento humano.' }; }
  const latestClient = db.prepare("SELECT rowid FROM messages WHERE contact_id = ? AND sender = 'client' ORDER BY rowid DESC LIMIT 1").get(approval.contactId)?.rowid || 0;
  if (latestClient > approval.turnRowid) { markContinuation(approval.id, 'stale'); return { ok: false, stale: true, error: 'O pedido mudou depois da decisão; a autorização não será aplicada.' }; }
  const homologation = claraHomologationUnitSelected();
  if (homologation && !claraHomologationAllowed()) return {ok:false,blocked:true};
  if (!claimApprovalContinuation(approval.id)) return { ok: false, stale: true, error: 'A autorização já foi usada ou está sendo processada.' };
  const {numeroId,automationOrigin} = storedOrigin(approval.contactId,approval.turnRowid);
  if (!homologation && (mixedPilotOrigins(approval.contactId) || !originAllowed(approval.contactId,{numeroId,automationOrigin}))) {markContinuation(approval.id,'blocked');return {ok:false,blocked:true};}
  const transport = automationOrigin ? routedSend(approval.contactId,automationOrigin,send) : text=>send(text,numeroId);
  const reply = await replyWithAi(approval.contactId, '', transport, { numeroId, automationOrigin, approvalId: approval.id, homologation, simulated:homologation });
  const delivery = reply?.messageId && db.prepare("SELECT json_extract(meta_json,'$.sent') sent FROM messages WHERE id=? AND contact_id=?").get(reply.messageId,approval.contactId);
  const ok = homologation ? Boolean(getApproval(approval.id)?.consumedAt) : delivery?.sent === 1;
  return { ok, scheduled: Boolean(reply?.scheduled), messageId: reply?.messageId || null, aiFailed: reply?.aiFailed || (reply?.replyText && !ok ? 'Envio nao confirmado.' : null) };
}

// Tudo o que o cliente mandou desde a última resposta (nossa ou do atendente), numa mensagem só:
// a IA, a origem do lead e a detecção de intenção ("quanto custa?") veem a sequência inteira.
function pendingClientText(contactId) {
  const rows = db
    .prepare('SELECT sender, body, meta_json FROM messages WHERE contact_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 20')
    .all(contactId);
  const burst = [];
  for (const r of rows) {
    if (r.sender !== 'client'||JSON.parse(r.meta_json||'{}').isolatedReceptionSessionId) break;
    burst.unshift(String(r.body || '').trim());
  }
  return burst.filter(Boolean).join('\n');
}

function scheduleAiReply(contactId, text, send, waitMs, options = {}) {
  const chaveTurno = `${unidadeAtualId()}:${contactId}`; // ids se repetem entre unidades
  const ticket = (aiTurn.get(chaveTurno) || 0) + 1;
  aiTurn.set(chaveTurno, ticket);
  scheduleBackground(async () => {
    if (aiTurn.get(chaveTurno) !== ticket) return; // chegou mensagem mais nova: ela responde
    try {
      await replyWithAi(contactId, text, send, options);
    } catch (err) {
      console.error('[inbound] falha na resposta da IA:', err?.message || err);
    }
  }, waitMs);
}

// Respostas que o sistema pediu ao cliente (APROVO / AJUSTE, ACEITO / RECUSO, nota de 0 a 10).
// Cada intérprete devolve null (não é com ele) ou { tipo, resposta } (tratou; resposta = confirmação ao cliente).
const interpretes = [];
export function aoResponderAoSistema(fn, {pilotReview=false} = {}) {
  interpretes.push({fn,pilotReview});
}

// Quem quer saber que chegou mensagem de cliente (ex.: a distribuição automática do atendimento).
const aoChegar = [];
export function aoChegarMensagemDeCliente(fn) {
  aoChegar.push(fn);
}

/**
 * @param {{ phone: string, name?: string, text: string, waId?: string, send: (text: string) => Promise<any>, meta?: object, skipAutomation?: boolean }} input
 */
function encaminharTransferidos() {
  try {
    return Boolean(lerAjusteTransferencia('transferencia.encaminhar_mensagens'));
  } catch {
    return true;
  }
}
let lerAjusteTransferencia = () => true;
import('./ajustes.mjs').then((m) => (lerAjusteTransferencia = m.lerAjuste)).catch(() => {});

export async function handleClaraHomologationTurn(contactId,text,{meta={},imageDataUrl=''}={}) {
  if(!claraHomologationAllowed()) return {contactId,paused:true,blocked:true};
  const contact=db.prepare('SELECT id,phone,name FROM contacts WHERE id=?').get(contactId);
  if(!contact) return {contactId,blocked:true};
  return handleInboundMessage({phone:contact.phone,name:contact.name,text,meta,imageDataUrl,homologationContactId:contact.id});
}

export async function handleInboundMessage({ phone, name, text, waId, send, meta = {}, imageDataUrl = '', skipAutomation = false, numeroId = null, respostaAutomatica = true, saltos = 0, homologationContactId = null, automationOrigin = null, waRoute = null, opaqueWaIdentity = false, verifyReceptionBinding = null, receptionAdmission = null }) {
  const homologation = Boolean(homologationContactId);
  // Origin metadata is assigned only by the server transfer, never by inbound metadata.
  const {automationOrigin: ignoredOrigin,numeroId: ignoredNumero,waRoute: ignoredRoute,waOpaqueIdentity:ignoredOpaque,isolatedReceptionSessionId:ignoredSession,isolatedReceptionReady:ignoredReady,...cleanMeta}=meta; meta=cleanMeta;
  if(automationOrigin) meta={...meta,automationOrigin};
  if(waRoute && !homologation && numeroId) meta={...meta,waRoute};
  if(!homologation && (waRoute?.kind==='lid'||opaqueWaIdentity)) meta={...meta,waOpaqueIdentity:true};
  if (!homologation && claraHomologationUnitSelected()) return {paused:true,blocked:true};
  if (homologation) {
    if (!claraHomologationAllowed()) return {paused:true,blocked:true};
    send=async()=>({sent:false,simulated:true});
    meta={...meta,simulated:true,claraHomologation:true};
  }
  const clean = String(phone || '').replace(/\D/g, '');
  const body = String(text || '').trim();
  if ((!clean && !homologation) || !body) return null;
  // A Meta reenvia o webhook quando não recebe 200 a tempo, e o Baileys pode reentregar
  // mensagens ao reconectar: a mesma mensagem não pode ser salva nem respondida duas vezes.
  if (waId && db.prepare("SELECT 1 FROM messages WHERE json_extract(meta_json, '$.waId') = ? LIMIT 1").get(waId)) {
    return { duplicate: true };
  }
  const now = new Date().toISOString();

  // Cadastrado na mão sem o 55, ou com o 9 que o WhatsApp não manda: continua sendo a mesma pessoa.
  let contact = homologation ? db.prepare('SELECT * FROM contacts WHERE id=?').get(homologationContactId) : meta.waOpaqueIdentity ? db.prepare('SELECT * FROM contacts WHERE phone=?').get(clean) : contatoPorTelefone(db, clean);
  if (homologation && (!contact || contact.transferido_para)) return {contactId:homologationContactId,paused:true,blocked:true};
  if(!homologation && contact && !meta.waOpaqueIdentity && contatoWhatsAppOpaco(db,contact)){
    const {criarAviso}=await import('./avisos.mjs');
    criarAviso({chave:`wa-opaque-review:${contact.id}:${numeroId||'legacy'}`,tipo:'whatsapp',titulo:'Revisão de destinatário WhatsApp',texto:'Identidade opaca: confira no WhatsApp original. A entrada ambígua não foi associada nem respondida.',somenteInterno:true});
    return {blocked:true,reason:'Identidade WhatsApp opaca exige revisão.'};
  }
  if (!homologation && contact && contact.phone !== clean) {
    // Daqui para frente o telefone guardado é o que o WhatsApp usa (é por ele que a resposta sai).
    db.prepare('UPDATE contacts SET phone = ? WHERE id = ?').run(clean, contact.id);
    contact = { ...contact, phone: clean };
  }
  // Cliente transferido para outra unidade: a conversa nova vai para lá (V2). Aqui fica só o registro.
  if (contact?.transferido_para && saltos < 3 && encaminharTransferidos() && claraPilotMode(numeroId)!=='isolated_reception'&&!receptionAdmission?.isolated) {
    const { idsDasUnidadesAtivas } = await import('./rede.mjs');
    if (idsDasUnidadesAtivas().includes(contact.transferido_para)) {
      const destino = contact.transferido_para;
      const deOnde = unidadeAtualId();
      const origin = automationOrigin || {unitId:deOnde,numeroId:numeroId,contactId:contact.id};
      db.prepare(
        "INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'client', NULL, ?, ?, ?)"
      ).run(uid('msg'), contact.id, body, JSON.stringify({ ...(waId ? { waId } : {}), ...meta, ...(numeroId ? {numeroId}:{}), automationOrigin:origin, encaminhadaPara: contact.transferido_para_nome }), now);
      db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
      const guardedSend = value=>naUnidade(origin.unitId,()=>numberAutomationAllowed(origin.contactId,origin.numeroId) && claraPilotMode(origin.numeroId)===null ? send(value) : {sent:false,blockedBy:'transfer-origin',reason:'Origem da transferencia exige atendimento humano.'});
      const r = await naUnidade(destino, () => {
        if(meta.waOpaqueIdentity && !db.prepare(`SELECT 1 FROM contacts c JOIN messages m ON c.id=m.contact_id WHERE c.phone=?
          AND json_extract(m.meta_json,'$.waOpaqueIdentity')=1 LIMIT 1`).get(clean)) return {blocked:true,reason:'Identidade WhatsApp opaca exige revisão na unidade de origem.'};
        return handleInboundMessage({phone:clean,name,text:body,waId:null,send:guardedSend,automationOrigin:origin,opaqueWaIdentity:Boolean(meta.waOpaqueIdentity),meta:{...meta,...(waId?{waIdOrigem:waId}:{}),veioPelaUnidade:deOnde},imageDataUrl,skipAutomation,numeroId:null,respostaAutomatica,saltos:saltos+1});
      });
      return { ...(r || {}), encaminhada: destino };
    }
  }
  const isNew = !contact;
  if (!contact) {
    const cid = uid('cnt');
    db.prepare(
      "INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, ?, ?, 'novo', 'geral', 0, '{}', ?, ?)"
    ).run(cid, name || `Lead ${clean.slice(-4)}`, clean, now, now);
    contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(cid);
  } else {
    db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
    // Lead criado por um site sem assinatura: o nome foi digitado por qualquer um. Quando a
    // pessoa escreve de verdade, vale o nome do WhatsApp dela (e a resposta não usa o outro).
    let dossie = {};
    try {
      dossie = JSON.parse(contact.dossier_json || '{}') || {};
    } catch {}
    if (dossie.nomeNaoConferido) {
      const { nomeNaoConferido: _x, ...resto } = dossie;
      const nomeReal = String(name || '').trim().slice(0, 80) || `Lead ${clean.slice(-4)}`;
      db.prepare('UPDATE contacts SET name = ?, dossier_json = ? WHERE id = ?').run(nomeReal, JSON.stringify(resto), contact.id);
      contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contact.id);
    }
  }
  // A conversa fica no número por onde o cliente escreveu: a resposta sai por ele.
  if (numeroId) { db.prepare('UPDATE contacts SET wa_numero_id = ? WHERE id = ?').run(numeroId, contact.id); contact = {...contact, wa_numero_id:numeroId}; }

  const inboundId = uid('msg');
  db.prepare(
    "INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'client', NULL, ?, ?, ?)"
  ).run(inboundId, contact.id, body, JSON.stringify({ ...(waId ? { waId } : {}), ...(numeroId ? { numeroId } : {}), ...meta }), now);
  if(!homologation&&numeroId)invalidateReceptionOrigin(contact.id,numeroId,waRoute);
  // A durable operator media receipt permits internal observation, not reception or reply.
  if(!homologation&&!automationOrigin&&!skipAutomation&&waId&&numeroId){
    const artwork=realArtworkDeliveryForFeedback(contact.id,numeroId,waRoute,verifyReceptionBinding);
    if(artwork){
      const security=await reviewInbound(contact.id,body,inboundId,imageDataUrl);
      if(security)return {contactId:contact.id,paused:true,scopeReview:Boolean(security.scopeReview)};
      if(pauseClaraCancellationForReview(contact.id,inboundId,body))return {contactId:contact.id,paused:true,cancellationReview:true};
      const current=realArtworkDeliveryForFeedback(contact.id,numeroId,waRoute,verifyReceptionBinding);
      if(current?.deliveryMessageId===artwork.deliveryMessageId)recordArtworkFeedback(contact.id,inboundId,body,current);
      return {contactId:contact.id,paused:true};
    }
  }
  if(!homologation&&(receptionAdmission?.isolated||claraPilotMode(numeroId)==='isolated_reception'||claraPilotMode(contact.wa_numero_id)==='isolated_reception')){
    const binding=waRoute&&numeroId&&!automationOrigin&&typeof verifyReceptionBinding==='function'?verifyReceptionBinding(contact.id):null;
    const session=receptionAdmission?.sessionId?currentReceptionSession(contact.id,numeroId,receptionAdmission.sessionId,binding,{allowPaused:true}):null;
    if(!session){
      if(receptionAdmission?.sessionId||receptionAdmission?.stale)db.prepare("UPDATE messages SET meta_json=json_set(meta_json,'$.isolatedReceptionSessionId',?) WHERE id=?").run(receptionAdmission.sessionId||'unadmitted',inboundId);
      return {contactId:contact.id,manual:true,skipped:true};
    }
    const sourceRow=db.prepare('SELECT rowid FROM messages WHERE id=? AND contact_id=?').get(inboundId,contact.id).rowid;
    db.prepare("UPDATE messages SET meta_json=json_set(meta_json,'$.isolatedReceptionSessionId',?) WHERE id=?").run(session.id,inboundId);
    const recheck=()=>currentReceptionSession(contact.id,numeroId,session.id,verifyReceptionBinding(contact.id),{allowPaused:true});
    const review=(reason,security)=>{
      if(!recheck())return {paused:true};
      if(security)db.prepare("UPDATE messages SET meta_json=json_set(meta_json,'$.securityBlocked',json('true')) WHERE id=?").run(inboundId);
      return pauseReceptionReview(contact.id,numeroId,session.id,verifyReceptionBinding(contact.id),reason,sourceRow,{securityReview:Boolean(security)});
    };
    let reviewed;
    try{reviewed=await reviewInbound(contact.id,body,inboundId,imageDataUrl,review);}
    catch{return {...review('Falha ao inspecionar entrada.',true),contactId:contact.id};}
    if(reviewed)return {...reviewed,contactId:contact.id};
    if(!recheck())return {contactId:contact.id,manual:true,skipped:true};
    if(isCancellationRequest(body))return {...review('Cancelamento exige revisão humana.',false),contactId:contact.id};
    db.prepare("UPDATE messages SET meta_json=json_set(meta_json,'$.isolatedReceptionReady',json('true')) WHERE id=?").run(inboundId);
    if(skipAutomation||!currentReceptionSession(contact.id,numeroId,session.id,verifyReceptionBinding(contact.id)))return {contactId:contact.id,paused:true};
    const options={numeroId,imageDataUrl,reception:{id:session.id,verifyBinding:verifyReceptionBinding,sourceRow}};
    const wait=Math.max(0,Number(getAutoReplyConfig().aiDebounceSec)||0)*1000;
    if(wait>0){scheduleAiReply(contact.id,body,send,wait,options);return {contactId:contact.id,aiScheduled:true};}
    const reply=await replyWithReception(contact.id,send,options);
    return {contactId:contact.id,ai:reply?.sent===true,paused:Boolean(reply?.paused)};
  }
  for (const fn of aoChegar) {
    try {
      fn(contact.id);
    } catch (err) {
      console.error('[inbound] aviso de mensagem nova:', err?.message || err);
    }
  }

  // Pause before any interpreter, canned reply, or LLM can answer an out-of-scope message.
  const scopeReview = await reviewInbound(contact.id, body, inboundId, imageDataUrl);
  if (scopeReview?.scopeReview) return { contactId: contact.id, paused: true, scopeReview: true };
  if (scopeReview?.alreadyPaused) return { contactId: contact.id, paused: true };
  if (pauseClaraCancellationForReview(contact.id, inboundId, body, homologation)) return { contactId: contact.id, paused: true, cancellationReview: true };
  if(homologation&&observeSimulatedArtworkFeedback(contact.id,inboundId,body))return {contactId:contact.id,paused:true};
  if(homologation&&(pendingCommercialReview(contact.id)||artworkWaitingOrders(contact.id,true).length)){
    if(skipAutomation||isAutomationPaused(contact)||!getAutoReplyConfig().aiFallback||getSetting('ai_config',{}).autoReply===false)return {contactId:contact.id,paused:true};
    const reply=await replyWithAi(contact.id,body,send,{simulated:true,homologation:true});
    return {contactId:contact.id,ai:Boolean(reply?.replyText),aiReply:reply,paused:Boolean(reply?.paused)};
  }

  if (!homologation && automationOrigin && !sourceAllowed(contact.id,automationOrigin)) return pauseClaraReview(contact.id,'Origem de transferencia exige revisao humana.');
  if (!homologation && mixedPilotOrigins(contact.id)) return pauseClaraReview(contact.id,'Mensagens em numeros diferentes exigem revisao da equipe.');
  const pilotManaged=()=>!homologation && !automationOrigin && claraPilotMode(numeroId || contact.wa_numero_id)!==null;
  const pilotOff=()=>pilotManaged() && (!respostaAutomatica || !numberAutomationAllowed(contact.id,numeroId));
  if (pilotOff()) return {contactId:contact.id,skipped:true,manual:true};

  // O cliente respondeu algo que o sistema perguntou (aprovação, aceite, nota): registra antes de qualquer automação.
  // Vale mesmo com um atendente na conversa: é a decisão do cliente, não uma conversa.
  for (const {fn,pilotReview} of interpretes) {
    if (pilotOff() || (!homologation && automationOrigin && !sourceAllowed(contact.id,automationOrigin))) return {contactId:contact.id,skipped:true,manual:true};
    const reviewOnly=pilotManaged();
    if(reviewOnly && !pilotReview) continue;
    let r = null;
    try {
      r = await fn({ contactId: contact.id, texto: body, reviewOnly });
    } catch (err) {
      console.error('[inbound] resposta do cliente:', err?.message || err);
    }
    if (!r) continue;
    if (reviewOnly) return pauseClaraReview(contact.id,'Decisao comercial exige revisao da equipe.',{pilotCommercialReview:true,relatedMessageId:inboundId});
    if (r.resposta && respostaAutomatica && !skipAutomation && (homologation || numberAutomationAllowed(contact.id,numeroId))) {
      const mid = uid('msg');
      db.prepare("INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'ai', 'ZapFlow', ?, ?, ?)").run(
        mid, contact.id, r.resposta, JSON.stringify({ automatica: true, resposta: r.tipo, ...(homologation ? {simulated:true} : {}) }), new Date().toISOString()
      );
      if (!homologation) recordSendResult(mid, await sendSafely(send, r.resposta, contact, { messageId: mid, numeroId, automationOrigin }));
    }
    return { contactId: contact.id, respostaAoSistema: r.tipo };
  }

  // Número com a resposta automática desligada: só atendente responde.
  if (!respostaAutomatica || (!homologation && !numberAutomationAllowed(contact.id,numeroId))) return { contactId: contact.id, skipped: true, manual: true };

  // Mídia sem texto (áudio sem transcrição, foto sem legenda): fica salva para o atendente, sem resposta automática.
  if (skipAutomation) return { contactId: contact.id, skipped: true };

  // Conversa com um atendente: a mensagem fica salva, mas nada responde por cima dele.
  if (isAutomationPaused(contact)) return { contactId: contact.id, paused: true };

  const cfg = getAutoReplyConfig();
  const aiCfg = getSetting('ai_config', {});
  let rule = pickRuleReply({ text: body, name: contact.name, isNew, lastAutoAt: lastAuto.get(`${unidadeAtualId()}:${contact.id}`) });
  if (rule?.kind === 'boas-vindas' && cfg.aiFallback && aiCfg.autoReply !== false && (aiCfg.provider === 'ollama' || aiCfg.apiKey)) rule=null;
  if (rule) {
    if (rule.kind === 'fora-do-horario') lastAuto.set(`${unidadeAtualId()}:${contact.id}`, Date.now());
    const ruleMsgId = uid('msg');
    db.prepare(
      "INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'ai', 'Resposta automática', ?, ?, ?)"
    ).run(ruleMsgId, contact.id, rule.text, JSON.stringify({ automatica: true, regra: rule.kind, ...(homologation ? {simulated:true} : {}) }), new Date().toISOString());
    if (!homologation) recordSendResult(ruleMsgId, await sendSafely(send, rule.text, contact, { messageId: ruleMsgId, numeroId, automationOrigin }));
    // Boas-vindas não bloqueia a IA; palavra-chave e fora do horário sim.
    if (rule.kind !== 'boas-vindas') return { contactId: contact.id, rule };
  }

  if (cfg.aiFallback && aiCfg.autoReply !== false) {
    const waitMs = Math.max(0, Number(cfg.aiDebounceSec) || 0) * 1000;
    if (waitMs > 0) {
      scheduleAiReply(contact.id, body, send, waitMs, { imageDataUrl,numeroId,automationOrigin,homologation,simulated:homologation });
      return { contactId: contact.id, rule, aiScheduled: true };
    }
    const reply = await replyWithAi(contact.id, body, send, { imageDataUrl,numeroId,automationOrigin,homologation,simulated:homologation });
    return { contactId: contact.id, rule, ai: Boolean(reply?.replyText), ...(homologation ? {aiReply:reply} : {}), ...(reply?.reviewRequired || reply?.handoffToHuman && homologation ? {paused:true,reviewRequired:Boolean(reply?.reviewRequired)} : {}) };
  }
  return { contactId: contact.id, rule };
}
