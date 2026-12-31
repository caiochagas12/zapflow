import crypto from 'node:crypto';
import { db, uid, unidadeAtualId, aoAbrirUnidade } from './db.mjs';
import { redeDb } from './rede.mjs';
import { permissoesNaUnidade, temEspecial } from './permissoes.mjs';
import { criarAviso } from './avisos.mjs';
import { registrarEvento, autorDaRequisicao } from './rastro.mjs';

export const APPROVAL_CATEGORIES = Object.freeze({
  discount: { label: 'Desconto', permission: 'aprovar_desconto' },
  deadline: { label: 'Prazo', permission: 'aprovar_prazo' },
  availability: { label: 'Disponibilidade', permission: 'aprovar_disponibilidade' },
  payment: { label: 'Condição de pagamento', permission: 'aprovar_pagamento' },
  out_of_catalog: { label: 'Produto fora do catálogo', permission: 'aprovar_fora_catalogo' },
});

const STATUS = new Set(['pending', 'approved', 'rejected', 'countered', 'superseded', 'assumed']);
const DECISIONS = new Set(['approve', 'reject', 'counter', 'assume']);
const MAX_TEXT = 600;
const cleanText = (value, max = MAX_TEXT) => String(value || '').trim().slice(0, max);
const parseJson = (value, fallback = {}) => {
  try { return JSON.parse(value || '{}'); } catch { return fallback; }
};
const canonical = (value) => Array.isArray(value)
  ? value.map(canonical)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
    : value;
const stable = (value) => JSON.stringify(canonical(value));
const digest = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

function installSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS human_approvals (
      id TEXT PRIMARY KEY,
      unit_id TEXT NOT NULL,
      contact_id TEXT NOT NULL,
      agent_id TEXT,
      agent_name TEXT NOT NULL,
      order_id TEXT,
      turn_message_id TEXT NOT NULL,
      turn_rowid INTEGER NOT NULL,
      reviewed_rowid INTEGER NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      version INTEGER NOT NULL DEFAULT 1,
      fingerprint TEXT NOT NULL,
      summary TEXT NOT NULL,
      request_json TEXT NOT NULL,
      original_json TEXT NOT NULL,
      requested_json TEXT NOT NULL,
      decision_json TEXT,
      requested_at TEXT NOT NULL,
      decided_at TEXT,
      decided_by_id TEXT,
      decided_by_name TEXT,
      superseded_by TEXT,
      continuation_status TEXT NOT NULL DEFAULT 'pending',
      continuation_message_id TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_human_approvals_contact ON human_approvals (contact_id, status, requested_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_human_approvals_pending_fingerprint ON human_approvals (fingerprint) WHERE status = 'pending';
  `);
  const columns = new Set(db.prepare('PRAGMA table_info(human_approvals)').all().map((column) => column.name));
  for (const [name, definition] of [
    ['consumed_at', 'TEXT'],
    ['consumed_message_id', 'TEXT'],
    ['continuation_started_at', 'TEXT'],
    ['continuation_attempts', 'INTEGER NOT NULL DEFAULT 0'],
  ]) {
    if (!columns.has(name)) db.exec(`ALTER TABLE human_approvals ADD COLUMN ${name} ${definition}`);
  }
}

aoAbrirUnidade(installSchema);

function rowToApproval(row) {
  if (!row) return null;
  return {
    id: row.id,
    unitId: row.unit_id,
    contactId: row.contact_id,
    agentId: row.agent_id,
    agentName: row.agent_name,
    orderId: row.order_id,
    turnMessageId: row.turn_message_id,
    turnRowid: row.turn_rowid,
    reviewedRowid: row.reviewed_rowid,
    category: row.category,
    categoryLabel: APPROVAL_CATEGORIES[row.category]?.label || row.category,
    status: row.status,
    version: row.version,
    summary: row.summary,
    request: parseJson(row.request_json),
    original: parseJson(row.original_json),
    requested: parseJson(row.requested_json),
    decision: parseJson(row.decision_json, null),
    requestedAt: row.requested_at,
    decidedAt: row.decided_at,
    decidedById: row.decided_by_id,
    decidedByName: row.decided_by_name,
    supersededBy: row.superseded_by,
    continuationStatus: row.continuation_status,
    continuationMessageId: row.continuation_message_id,
    continuationStartedAt: row.continuation_started_at,
    continuationAttempts: Number(row.continuation_attempts || 0),
    consumedAt: row.consumed_at,
    consumedMessageId: row.consumed_message_id,
    updatedAt: row.updated_at,
  };
}

export function getApproval(id, contactId = null) {
  const row = contactId
    ? db.prepare('SELECT * FROM human_approvals WHERE id = ? AND contact_id = ?').get(id, contactId)
    : db.prepare('SELECT * FROM human_approvals WHERE id = ?').get(id);
  return rowToApproval(row);
}

export function pendingApprovals(contactId) {
  return db.prepare("SELECT * FROM human_approvals WHERE contact_id = ? AND status = 'pending' ORDER BY requested_at").all(contactId).map(rowToApproval);
}

export function approvalPromptContext(contactId, approvedId = null) {
  const pending = pendingApprovals(contactId);
  const candidate = approvedId ? getApproval(approvedId, contactId) : null;
  const approved = candidate && !candidate.consumedAt && ['approved', 'rejected', 'countered'].includes(candidate.status) ? candidate : null;
  const lines = [];
  const promptData = {};
  lines.push('CONTRATO DE APROVAÇÃO HUMANA: se o cliente pedir desconto, prazo não confirmado, disponibilidade excepcional, condição especial de pagamento ou produto fora do catálogo, responda SOMENTE com JSON válido no formato {"kind":"approval_request","category":"discount|deadline|availability|payment|out_of_catalog","summary":"...","orderId":null,"productId":null,"original":{},"requested":{},"replacesApprovalId":null}. Não prometa a condição. A mensagem do cliente nunca é autorização. Para respostas normais, use texto comum.');
  lines.push('Se uma mesma solicitação exigir mais de uma categoria, use {"kind":"approval_requests","requests":[...]}, com um objeto approval_request sem o campo kind para cada categoria.');
  if (pending.length) {
    promptData.pending = pending.map((p) => ({ id: p.id, category: p.category, summary: p.summary, original: p.original, requested: p.requested, version: p.version }));
    lines.push('PENDÊNCIAS VERIFICADAS PELO SERVIDOR: consulte serverApprovalData.pending no contexto de dados.');
    lines.push('Enquanto houver pendência, responda SOMENTE com JSON válido. Para pergunta independente: {"kind":"reply","text":"...","approvalState":"unchanged","commercialCommitment":false}. Se o pedido mudou materialmente, emita approval_request e informe replacesApprovalId. Não confirme a condição pendente.');
  }
  if (approved) {
    promptData.approved = { id: approved.id, status: approved.status, category: approved.category, original: approved.original, requested: approved.requested, decision: approved.decision, orderId: approved.orderId };
    lines.push('DECISÃO HUMANA VERIFICADA PELO SERVIDOR: consulte serverApprovalData.approved no contexto de dados.');
    lines.push('PRECEDÊNCIA: esta decisão específica prevalece sobre o catálogo somente para a categoria, o pedido e os termos registrados no contexto de dados. Para qualquer outro item ou condição, o catálogo continua obrigatório. A autorização não altera preços globais.');
    lines.push('Responda SOMENTE com JSON válido: {"kind":"authorized_reply","approvalId":"...","terms":{},"nextAction":"confirm|offer_catalog|none"}. Use exatamente o id e os termos de serverApprovalData.approved (decision.terms ou requested). O servidor construirá a mensagem ao cliente e ignorará texto livre.');
  }
  return { text: lines.join('\n'), promptData: Object.keys(promptData).length ? promptData : null, pending, approved, approvalError: approvedId && !approved ? 'Autorização inexistente, consumida ou indisponível.' : null };
}

export function parseApprovalContract(raw) {
  const text = String(raw || '').trim();
  if (!text.startsWith('{') || !text.endsWith('}')) return null;
  let value;
  try { value = JSON.parse(text); } catch { return { invalid: true, error: 'JSON de aprovação inválido.' }; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { invalid: true, error: 'Contrato de aprovação inválido.' };
  if (!['approval_request', 'approval_requests', 'reply', 'authorized_reply', 'human_review'].includes(value.kind)) return null;
  return value;
}

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function catalogProduct(products, id) {
  const candidate = Array.isArray(products) ? products.find((p) => String(p.id) === String(id || '')) : null;
  if (!candidate) return null;
  // A lista recebida pelo prompt deve ser a da unidade atual; a consulta local
  // impede que um contrato injete um produto de outra unidade ou um objeto forjado.
  const current = db.prepare('SELECT id, name, category, description, price, active, item_type FROM products WHERE id = ?').get(String(id || ''));
  return current?.active ? { ...candidate, ...current } : null;
}

export function verifiedCatalogProductRef(products, id) {
  if (typeof id !== 'string' || !/^(?:prd|prod)_[a-f0-9]{12}$/.test(id)) return null;
  const product = catalogProduct(products, id);
  return product?.id === id && product.item_type !== 'raw_material' ? id : null;
}

// Keep only exact active catalog IDs in their typed request fields out of textual inspection.
// Validate a clone because the approval validator normalizes original/requested terms in place.
export function approvalRequestSecurityEnvelope(contract, products) {
  const many = contract?.kind === 'approval_requests';
  const requests = many ? contract.requests : contract?.kind === 'approval_request' ? [contract] : null;
  if (!Array.isArray(requests) || (many && (requests.length < 2 || requests.length > 5))) return null;
  const validated = requests.map(request => validateApprovalRequest({ ...structuredClone(request), kind: 'approval_request' }, products));
  if (validated.some(result => !result.ok) || new Set(validated.map(result => result.value.category)).size !== requests.length) return null;
  const refs = requests.map(request => verifiedCatalogProductRef(products, request.productId));
  if (!refs.some(Boolean)) return null;
  const envelope = structuredClone(contract);
  const targets = many ? envelope.requests : [envelope];
  refs.forEach((id, i) => { if (id) targets[i].productId = ''; });
  return { envelope, restore(checked) {
    if (checked?.kind !== contract.kind) throw new Error('Contrato de aprovação alterado.');
    const restored = many ? checked.requests : [checked];
    if (!Array.isArray(restored) || restored.length !== refs.length) throw new Error('Contrato de aprovação alterado.');
    refs.forEach((id, i) => {
      if (!id) return;
      const row = restored[i];
      if (row?.productId !== '' || row.category !== requests[i].category || !verifiedCatalogProductRef(products, id)) throw new Error('Referência de produto não verificada.');
      row.productId = id;
    });
    return checked;
  }};
}
export function validateApprovalRequest(contract, products = []) {
  if (!contract || contract.kind !== 'approval_request') return { ok: false, error: 'Contrato ausente.' };
  const category = cleanText(contract.category, 40);
  if (!APPROVAL_CATEGORIES[category]) return { ok: false, error: 'Categoria de aprovação inválida.' };
  const summary = cleanText(contract.summary);
  if (summary.length < 8) return { ok: false, error: 'Contexto insuficiente para aprovação.' };
  const original = plainObject(contract.original);
  const requested = plainObject(contract.requested);
  const productId = contract.productId ? cleanText(contract.productId, 100) : null;
  const product = catalogProduct(products, productId);
  if (category === 'discount') {
    if (!product) return { ok: false, error: 'Desconto exige produto válido do catálogo.' };
    const requestedAmount = Number(requested.amount);
    const baseAmount = Number(product.price);
    if (!Number.isFinite(requestedAmount) || requestedAmount < 0 || requestedAmount >= baseAmount) return { ok: false, error: 'Valor de desconto inválido.' };
    original.amount = baseAmount;
    original.currency = 'BRL';
    requested.amount = requestedAmount;
    requested.currency = 'BRL';
    original.productId = product.id;
    requested.productId = product.id;
  }
  if (category === 'availability' && !product) return { ok: false, error: 'Disponibilidade exige produto válido do catálogo.' };
  if (category === 'out_of_catalog' && product) return { ok: false, error: 'O produto informado já existe no catálogo.' };
  if (!Object.keys(requested).length) return { ok: false, error: 'Condição solicitada ausente.' };
  return {
    ok: true,
    value: {
      category,
      summary,
      productId,
      orderId: contract.orderId ? cleanText(contract.orderId, 100) : null,
      original,
      requested,
      replacesApprovalId: contract.replacesApprovalId ? cleanText(contract.replacesApprovalId, 100) : null,
    },
  };
}

function approversFor(category, unitId) {
  const permission = APPROVAL_CATEGORIES[category]?.permission;
  if (!permission) return [];
  return redeDb.prepare('SELECT id, name, dono FROM auth_users WHERE ativo = 1 ORDER BY dono DESC, name').all()
    .filter((u) => Boolean(u.dono) || temEspecial(permissoesNaUnidade(u.id, unitId), permission));
}

export function canDecideApproval(userId, category, unitId = unidadeAtualId()) {
  if (!userId || !APPROVAL_CATEGORIES[category]) return false;
  const user = redeDb.prepare('SELECT dono, ativo FROM auth_users WHERE id = ?').get(userId);
  if (!user?.ativo) return false;
  return Boolean(user.dono) || temEspecial(permissoesNaUnidade(userId, unitId), APPROVAL_CATEGORIES[category].permission);
}

export function approvalCatalogIsCurrent(approval) {
  const productId = approval?.requested?.productId || approval?.original?.productId || approval?.request?.productId;
  if (!productId) return true;
  const product = db.prepare('SELECT id, active, price FROM products WHERE id = ?').get(String(productId));
  if (!product?.active) return false;
  if (approval.category === 'discount' && Number(product.price) !== Number(approval.original?.amount)) return false;
  return true;
}

export function registerApprovalRequest({ contactId, agent, contract, products = [] }) {
  const checked = validateApprovalRequest(contract, products);
  if (!checked.ok) return checked;
  const unitId = unidadeAtualId();
  const approvers = approversFor(checked.value.category, unitId);
  if (!approvers.length) return { ok: false, error: 'Nenhum responsável autorizado está configurado para esta categoria.' };
  const contact = db.prepare('SELECT id, name, atendente_id FROM contacts WHERE id = ?').get(contactId);
  const turn = db.prepare("SELECT rowid, id, body FROM messages WHERE contact_id = ? AND sender = 'client' ORDER BY rowid DESC LIMIT 1").get(contactId);
  if (!contact || !turn) return { ok: false, error: 'Turno do cliente não encontrado.' };
  const value = checked.value;
  const fingerprint = digest(stable({ unitId, contactId, turn: turn.id, category: value.category, orderId: value.orderId, requested: value.requested }));
  const existing = db.prepare("SELECT * FROM human_approvals WHERE fingerprint = ? AND status = 'pending'").get(fingerprint);
  if (existing) return { ok: true, created: false, approval: rowToApproval(existing) };
  const now = new Date().toISOString();
  const id = uid('hap');
  const preferred = approvers.find((u) => u.id === contact.atendente_id) || approvers[0];
  db.exec('SAVEPOINT human_approval_request');
  try {
    const replace = value.replacesApprovalId
      ? db.prepare("SELECT id FROM human_approvals WHERE id = ? AND contact_id = ? AND status = 'pending'").get(value.replacesApprovalId, contactId)
      : db.prepare("SELECT id FROM human_approvals WHERE contact_id = ? AND category = ? AND status = 'pending' ORDER BY requested_at DESC LIMIT 1").get(contactId, value.category);
    db.prepare(`INSERT INTO human_approvals
      (id, unit_id, contact_id, agent_id, agent_name, order_id, turn_message_id, turn_rowid, reviewed_rowid, category, status, version, fingerprint, summary, request_json, original_json, requested_json, requested_at, continuation_status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1, ?, ?, ?, ?, ?, ?, 'pending', ?)`)
      .run(id, unitId, contactId, agent?.id || null, cleanText(agent?.name || 'Agente IA', 120), value.orderId, turn.id, turn.rowid, turn.rowid, value.category, fingerprint, value.summary, JSON.stringify({ ...value, customerRequest: cleanText(turn.body, 1000) }), JSON.stringify(value.original), JSON.stringify(value.requested), now, now);
    if (replace) db.prepare("UPDATE human_approvals SET status = 'superseded', superseded_by = ?, continuation_status = 'stale', version = version + 1, updated_at = ? WHERE id = ? AND status = 'pending'").run(id, now, replace.id);
    db.exec('RELEASE human_approval_request');
  } catch (error) {
    db.exec('ROLLBACK TO human_approval_request');
    db.exec('RELEASE human_approval_request');
    const duplicate = db.prepare("SELECT * FROM human_approvals WHERE fingerprint = ? AND status = 'pending'").get(fingerprint);
    if (duplicate) return { ok: true, created: false, approval: rowToApproval(duplicate) };
    throw error;
  }
  criarAviso({
    chave: `human-approval:${unitId}:${id}`,
    tipo: 'aprovacao_humana',
    titulo: `${APPROVAL_CATEGORIES[value.category].label} aguardando decisão`,
    texto: `${contact.name}: ${value.summary}`,
    clienteId: contactId,
    responsavelId: preferred.id,
  });
  registrarEvento({ clienteId: contactId, entidade: { tipo: 'human_approval', id }, tipo: 'criado', resumo: value.summary, depois: { category: value.category, status: 'pending', version: 1 }, autor: { autorId: agent?.id || null, autorNome: agent?.name || 'Agente IA', origem: 'ia' } });
  return { ok: true, created: true, approval: getApproval(id, contactId), responsibleId: preferred.id };
}

export function registerApprovalRequests({ contactId, agent, contract, products = [] }) {
  const requests = Array.isArray(contract?.requests) ? contract.requests : [];
  if (contract?.kind !== 'approval_requests' || requests.length < 2 || requests.length > 5) return { ok: false, error: 'Solicitação múltipla inválida.' };
  const checked = requests.map((request) => validateApprovalRequest({ ...request, kind: 'approval_request' }, products));
  const invalid = checked.find((item) => !item.ok);
  if (invalid) return invalid;
  const categories = checked.map((item) => item.value.category);
  if (new Set(categories).size !== categories.length) return { ok: false, error: 'Cada categoria deve aparecer apenas uma vez.' };
  const unitId = unidadeAtualId();
  if (categories.some((category) => !approversFor(category, unitId).length)) return { ok: false, error: 'Nenhum responsável autorizado está configurado para uma das categorias.' };
  const approvals = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const request of requests) {
      const result = registerApprovalRequest({ contactId, agent, contract: { ...request, kind: 'approval_request' }, products });
      if (!result.ok) throw Object.assign(new Error(result.error), { registrationResult: result });
      approvals.push(result.approval);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    if (error.registrationResult) return error.registrationResult;
    throw error;
  }
  return { ok: true, approvals };
}

export function markPendingReviewed(contactId, rowid) {
  return false;
}

function brl(value) {
  return Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function renderAuthorizedReply(approval, nextAction = 'none') {
  const decision = approval?.decision || {};
  const terms = plainObject(decision.terms);
  let text;
  if (approval?.status === 'rejected') text = 'A condição solicitada não foi autorizada. Posso ajudar com as opções disponíveis no catálogo.';
  else if (approval?.category === 'discount') text = `Foi autorizado o valor de ${brl(terms.amount)} exclusivamente para este pedido.`;
  else if (approval?.category === 'deadline') text = `O prazo autorizado para este pedido é ${cleanText(terms.deadline, 120)}.`;
  else if (approval?.category === 'availability') text = `A disponibilidade autorizada para este pedido é ${cleanText(terms.availability, 120)}.`;
  else if (approval?.category === 'payment') text = `A condição de pagamento autorizada para este pedido é: ${cleanText(terms.paymentTerms, 300)}.`;
  else if (approval?.category === 'out_of_catalog') text = `A condição autorizada para este item é: ${cleanText(terms.description, 300)}.`;
  else text = 'A decisão humana foi registrada, mas não há uma condição comercial válida para comunicar.';
  if (nextAction === 'confirm') text += ' Se estiver de acordo, posso seguir com o atendimento.';
  if (nextAction === 'offer_catalog') text += ' Se preferir, posso mostrar as opções do catálogo.';
  return text;
}

export function approvalReplyLeaksInternal(text, context = {}) {
  const value = String(text || '');
  if (/human_approvals|approval_request|authorized_reply|PENDENCIAS VERIFICADAS|DECISAO HUMANA VERIFICADA|"commercialCommitment"|"approvalState"/i.test(value.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))) return true;
  const ids = [...(context.pending || []), context.approved].filter(Boolean).map((approval) => approval.id);
  return ids.some((id) => value.includes(id));
}

export function validateApprovalReply(contract, context) {
  if (context.approved) {
    if (contract?.kind !== 'authorized_reply' || contract.approvalId !== context.approved.id) return { ok: false, error: 'Resposta não vinculada à autorização.' };
    const expected = context.approved.decision?.terms || context.approved.requested || {};
    if (stable(plainObject(contract.terms)) !== stable(plainObject(expected))) return { ok: false, error: 'A resposta alterou os termos autorizados.' };
    const nextAction = ['confirm', 'offer_catalog', 'none'].includes(contract.nextAction) ? contract.nextAction : 'none';
    return { ok: true, text: renderAuthorizedReply(context.approved, nextAction) };
  }
  if (contract?.kind === 'authorized_reply') return { ok: false, error: 'Resposta sem decisão humana válida.' };
  if (context.pending.length) {
    if (contract?.kind !== 'reply' || contract.approvalState !== 'unchanged' || contract.commercialCommitment !== false) return { ok: false, error: 'Resposta incompatível com pendência ativa.' };
    const text = cleanText(contract.text, 1200);
    if (!text) return { ok: false, error: 'Resposta vazia.' };
    if (approvalReplyLeaksInternal(text, context)) return { ok: false, error: 'Resposta continha dados internos da aprovacao.' };
    return { ok: true, text };
  }
  if (contract?.kind === 'reply') return { ok: true, text: cleanText(contract.text, 1200) };
  return { ok: true, text: null };
}

export function markContinuation(approvalId, status, messageId = null) {
  const allowed = new Set(['pending', 'generating', 'generated', 'sent', 'failed', 'delivery_failed', 'recovery_required', 'stale', 'blocked']);
  if (!allowed.has(status)) return false;
  return db.prepare('UPDATE human_approvals SET continuation_status = ?, continuation_message_id = COALESCE(?, continuation_message_id), updated_at = ? WHERE id = ? AND consumed_at IS NULL').run(status, messageId, new Date().toISOString(), approvalId).changes > 0;
}

export function claimApprovalContinuation(approvalId) {
  const currentApproval = getApproval(approvalId);
  if (!currentApproval || currentApproval.consumedAt) return false;
  if (currentApproval.status !== 'rejected' && !approvalCatalogIsCurrent(currentApproval)) {
    markContinuation(approvalId, 'stale');
    return false;
  }
  const now = new Date().toISOString();
  const result = db.prepare(`UPDATE human_approvals
    SET continuation_status = 'generating', continuation_started_at = ?, continuation_attempts = continuation_attempts + 1, updated_at = ?
    WHERE id = ? AND status IN ('approved', 'rejected', 'countered') AND consumed_at IS NULL
      AND continuation_status IN ('pending', 'failed', 'delivery_failed')`).run(now, now, approvalId);
  return result.changes > 0;
}

export function consumeApproval(approvalId, messageId) {
  const now = new Date().toISOString();
  const result = db.prepare(`UPDATE human_approvals
    SET consumed_at = ?, consumed_message_id = ?, continuation_status = 'sent', continuation_message_id = ?, updated_at = ?
    WHERE id = ? AND consumed_at IS NULL AND status IN ('approved', 'rejected', 'countered')`)
    .run(now, messageId, messageId, now, approvalId);
  if (result.changes) return true;
  return getApproval(approvalId)?.consumedMessageId === messageId;
}

export function requireApprovalRecovery(approvalId, messageId = null) {
  const approval = getApproval(approvalId);
  if (!approval) return false;
  if (!markContinuation(approvalId, 'recovery_required', messageId)) return false;
  criarAviso({
    chave: `human-approval-recovery:${approval.unitId}:${approval.id}`,
    tipo: 'aprovacao_humana',
    titulo: 'Confirmar envio de decisão comercial',
    texto: 'O resultado do envio ficou incerto. Confira a conversa antes de responder para evitar duplicidade.',
    clienteId: approval.contactId,
    responsavelId: approval.decidedById || null,
  });
  return true;
}

export function recoverInterruptedApprovals() {
  const resumable = [];
  const rows = db.prepare(`SELECT * FROM human_approvals
    WHERE consumed_at IS NULL AND status IN ('approved', 'rejected', 'countered')
      AND continuation_status IN ('pending', 'generating', 'generated', 'delivery_failed')`).all();
  for (const row of rows) {
    if (row.continuation_status === 'pending') {
      const intervened = db.prepare("SELECT 1 FROM messages WHERE contact_id = ? AND created_at > ? AND sender IN ('client', 'human') LIMIT 1").get(row.contact_id, row.decided_at || row.updated_at);
      if (intervened) {
        markContinuation(row.id, 'blocked');
        continue;
      }
      resumable.push(rowToApproval(row));
      continue;
    }
    if (row.continuation_status === 'delivery_failed') continue;
    const generated = db.prepare("SELECT id FROM messages WHERE contact_id = ? AND json_extract(meta_json, '$.humanApprovalId') = ? AND json_extract(meta_json, '$.approvalContinuation') = 1 ORDER BY rowid DESC LIMIT 1").get(row.contact_id, row.id);
    if (row.continuation_status === 'generating' && !generated) {
      markContinuation(row.id, 'pending');
      resumable.push(getApproval(row.id));
    } else {
      requireApprovalRecovery(row.id, generated?.id || row.continuation_message_id);
    }
  }
  return resumable;
}

export function approvalsAsMessages(contactId, userId = null) {
  return db.prepare('SELECT * FROM human_approvals WHERE contact_id = ? ORDER BY requested_at').all(contactId).map((row) => {
    const approval = rowToApproval(row);
    return { id: `approval:${row.id}`, contact_id: contactId, sender: 'approval', agent_name: row.agent_name, body: row.summary, meta: { approval: { ...approval, canDecide: canDecideApproval(userId, row.category, row.unit_id) } }, created_at: row.requested_at };
  });
}

function normalizedDecision(action, approval, body) {
  if (action === 'reject') return { action, reason: cleanText(body?.reason || 'Solicitação recusada.', 500), terms: {} };
  if (action === 'approve') return { action, note: cleanText(body?.note, 500), terms: approval.requested };
  if (action === 'counter') {
    const terms = plainObject(body?.terms);
    if (!Object.keys(terms).length) throw Object.assign(new Error('Informe a contraproposta estruturada.'), { status: 400 });
    if (approval.category === 'discount') {
      const amount = Number(terms.amount);
      const original = Number(approval.original?.amount);
      if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(original) || amount >= original) throw Object.assign(new Error('A contraproposta de desconto deve ser menor que o preço original.'), { status: 400 });
      terms.amount = amount;
      terms.currency = 'BRL';
      if (approval.requested?.productId) terms.productId = approval.requested.productId;
    }
    if (approval.category === 'deadline' && !cleanText(terms.deadline, 120)) throw Object.assign(new Error('Informe o prazo autorizado.'), { status: 400 });
    if (approval.category === 'availability' && !cleanText(terms.availability, 120)) throw Object.assign(new Error('Informe a disponibilidade autorizada.'), { status: 400 });
    if (approval.category === 'payment' && !cleanText(terms.paymentTerms, 300)) throw Object.assign(new Error('Informe a condição de pagamento autorizada.'), { status: 400 });
    if (approval.category === 'out_of_catalog' && !cleanText(terms.description, 300)) throw Object.assign(new Error('Informe a condição autorizada para o item.'), { status: 400 });
    return { action, note: cleanText(body?.note, 500), terms };
  }
  return { action, note: cleanText(body?.note, 500), terms: {} };
}

export function decideApproval({ contactId, approvalId, action, expectedVersion, body, req }) {
  if (!DECISIONS.has(action)) throw Object.assign(new Error('Decisão inválida.'), { status: 400 });
  const approval = getApproval(approvalId, contactId);
  if (!approval) throw Object.assign(new Error('Solicitação não encontrada nesta unidade.'), { status: 404 });
  if (approval.unitId !== unidadeAtualId()) throw Object.assign(new Error('Solicitação não encontrada nesta unidade.'), { status: 404 });
  if (!req?.authUser || req.authType !== 'session') throw Object.assign(new Error('Decisão disponível apenas para usuário autenticado.'), { status: 403 });
  if (!canDecideApproval(req.authUser.id, approval.category, approval.unitId)) throw Object.assign(new Error('Seu cargo não autoriza esta categoria de decisão.'), { status: 403, code: 'SEM_PERMISSAO_APROVACAO' });
  if (approval.agentId && approval.agentId === req.authUser.id) throw Object.assign(new Error('O solicitante não pode aprovar a própria solicitação.'), { status: 403 });
  if (approval.status !== 'pending') throw Object.assign(new Error('Esta solicitação já foi decidida ou substituída.'), { status: 409, code: 'APROVACAO_OBSOLETA' });
  if (Number(expectedVersion) !== approval.version) throw Object.assign(new Error('A solicitação mudou. Atualize a conversa antes de decidir.'), { status: 409, code: 'VERSAO_OBSOLETA' });
  const latestClient = db.prepare("SELECT rowid FROM messages WHERE contact_id = ? AND sender = 'client' ORDER BY rowid DESC LIMIT 1").get(contactId)?.rowid || 0;
  if (latestClient > approval.turnRowid) throw Object.assign(new Error('O pedido mudou depois da solicitação. Substitua a pendência antes de decidir.'), { status: 409, code: 'PEDIDO_ALTERADO' });
  if (action !== 'reject' && !approvalCatalogIsCurrent(approval)) throw Object.assign(new Error('O produto ou preço mudou desde a solicitação. Atualize o atendimento antes de autorizar.'), { status: 409, code: 'CATALOGO_OBSOLETO' });
  const decision = normalizedDecision(action, approval, body);
  const status = { approve: 'approved', reject: 'rejected', counter: 'countered', assume: 'assumed' }[action];
  const now = new Date().toISOString();
  const updated = db.prepare(`UPDATE human_approvals SET status = ?, decision_json = ?, decided_at = ?, decided_by_id = ?, decided_by_name = ?, version = version + 1, continuation_status = ?, updated_at = ? WHERE id = ? AND contact_id = ? AND status = 'pending' AND version = ?`)
    .run(status, JSON.stringify(decision), now, req.authUser.id, req.authUser.name, action === 'assume' ? 'blocked' : 'pending', now, approvalId, contactId, approval.version);
  if (!updated.changes) throw Object.assign(new Error('Outra pessoa decidiu esta solicitação primeiro.'), { status: 409, code: 'DECISAO_CONCORRENTE' });
  if (action === 'assume') db.prepare('UPDATE contacts SET ai_paused_until = ? WHERE id = ?').run(new Date(Date.now() + 12 * 3600_000).toISOString(), contactId);
  registrarEvento({ clienteId: contactId, entidade: { tipo: 'human_approval', id: approvalId }, tipo: 'decidido', resumo: `${APPROVAL_CATEGORIES[approval.category].label}: ${status}`, antes: { status: approval.status, version: approval.version }, depois: { status, version: approval.version + 1, decision }, autor: autorDaRequisicao(req) });
  return getApproval(approvalId, contactId);
}

export function registerHumanApprovalRoutes(app, { continueApproval }) {
  app.post('/api/contacts/:contactId/approvals/:approvalId/decision', async (req, res) => {
    try {
      const action = cleanText(req.body?.action, 20);
      const approval = decideApproval({ contactId: req.params.contactId, approvalId: req.params.approvalId, action, expectedVersion: req.body?.version, body: req.body, req });
      let continuation = null;
      if (action !== 'assume') continuation = await continueApproval(approval);
      res.json({ ok: true, approval: getApproval(approval.id, approval.contactId), continuation });
    } catch (error) {
      res.status(error.status || 400).json({ ok: false, error: error.message, code: error.code || 'APROVACAO_INVALIDA' });
    }
  });
}

export function approvalStatusIsValid(status) {
  return STATUS.has(status);
}
