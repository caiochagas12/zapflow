import { db } from './db.mjs';
import { clienteNoAlcanceDoModulo } from './alcance.mjs';
import { veTodasAsConversas } from './atendimento.mjs';
import { setorLiberaPara } from './setores.mjs';
import { pode } from './permissoes.mjs';
import { notasComoMensagens } from './notas-internas.mjs';

db.exec(`
  CREATE TABLE IF NOT EXISTS inbox_organization (
    contact_id TEXT PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
    last_read_id TEXT,
    manual_unread INTEGER NOT NULL DEFAULT 0,
    resolved INTEGER NOT NULL DEFAULT 0,
    resolved_at_id TEXT,
    starred INTEGER NOT NULL DEFAULT 0,
    tags_json TEXT NOT NULL DEFAULT '[]'
  );
  CREATE TABLE IF NOT EXISTS inbox_quick_replies (
    user_id TEXT PRIMARY KEY,
    items_json TEXT NOT NULL DEFAULT '[]',
    revision INTEGER NOT NULL DEFAULT 0
  );
`);

const sessionOnly = (req, res, next) => req.authType === 'session' && req.authUser
  ? next() : res.status(403).json({ error: 'Disponivel apenas para a equipe logada.' });
const personalSessionOnly = (req, res, next) => req.verComoPor
  ? res.status(403).json({ error: 'Respostas pessoais indisponiveis no modo ver como.' }) : sessionOnly(req,res,next);
const contactsWithState = `
  SELECT c.id, c.atendente_id, c.vendedor_id, c.setor_id,
    (SELECT m.id FROM messages m WHERE m.contact_id=c.id AND m.sender='client'
      ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS latest_inbound_id,
    s.last_read_id, s.manual_unread, s.resolved, s.resolved_at_id, s.starred, s.tags_json
  FROM contacts c LEFT JOIN inbox_organization s ON s.contact_id=c.id
`;
const allowed = (req, contact) => veTodasAsConversas(req) ||
  (clienteNoAlcanceDoModulo(req, 'conversas', contact) &&
    (contact.atendente_id ? contact.atendente_id === req.authUser.id : setorLiberaPara(contact.setor_id, req.authUser.id)));

function view(contact) {
  const latestInboundId = contact.latest_inbound_id ?? null;
  const resolved = Boolean(contact.resolved) && (contact.resolved_at_id ?? null) === latestInboundId;
  return {
    contactId: contact.id,
    latestInboundId,
    unread: !resolved && (Boolean(contact.manual_unread) || (latestInboundId !== null && contact.last_read_id !== latestInboundId)),
    resolved,
    starred: Boolean(contact.starred),
    tags: JSON.parse(contact.tags_json ?? '[]'),
  };
}

function contactOrError(req, res) {
  const contact = db.prepare(contactsWithState + ' WHERE c.id=?').get(req.params.id);
  if (!contact) { res.status(404).json({ error: 'Conversa nao encontrada.' }); return null; }
  if (!allowed(req, contact)) { res.status(403).json({ error: 'Conversa fora do alcance.' }); return null; }
  return contact;
}

const badInput = (res) => res.status(400).json({ error: 'Dados invalidos.' });
const validObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
function tagsFrom(value) {
  if (!Array.isArray(value) || value.length > 12 || value.some(t => typeof t !== 'string' || !t.trim() || t.trim().length > 40)) return null;
  const tags = value.map(t => t.trim());
  return new Set(tags.map(t => t.toLocaleLowerCase('pt-BR'))).size === tags.length ? tags : null;
}
function quickReplies(userId) {
  const row = db.prepare('SELECT items_json, revision FROM inbox_quick_replies WHERE user_id=?').get(userId);
  return { items: JSON.parse(row?.items_json ?? '[]'), revision: row?.revision ?? 0 };
}

export function registerInboxOrganizationRoutes(app) {
  app.get('/api/conversas/organizacao', sessionOnly, (req, res) => {
    res.json({ conversations: db.prepare(contactsWithState).all().filter(c => allowed(req, c)).map(view) });
  });
  app.patch('/api/conversas/:id/organizacao', sessionOnly, (req, res) => {
    const c = contactOrError(req, res);
    if (!c) return;
    const body = req.body;
    const fields = ['read', 'resolved', 'starred', 'tags', 'latestInboundId'];
    if (!validObject(body) || !Object.keys(body).length || Object.keys(body).some(k => !fields.includes(k)) ||
        !['read','resolved','starred','tags'].some(k => Object.hasOwn(body,k)) ||
        ['read','resolved','starred'].some(k => Object.hasOwn(body,k) && typeof body[k] !== 'boolean') ||
        (body.read === false && body.resolved === true)) return badInput(res);
    const tags = Object.hasOwn(body, 'tags') ? tagsFrom(body.tags) : view(c).tags;
    if (!tags) return badInput(res);
    const latest = c.latest_inbound_id ?? null;
    if ((body.read === true || body.resolved === true) && (!Object.hasOwn(body, 'latestInboundId') || body.latestInboundId !== latest)) {
      return res.status(409).json({ error: 'Ha nova mensagem. Atualize a conversa.', conversation: view(c) });
    }
    let readId = c.last_read_id ?? null;
    let manualUnread = Number(c.manual_unread || 0);
    let resolved = Number(view(c).resolved);
    let resolvedAtId = resolved ? c.resolved_at_id : null;
    if (body.read === true || body.resolved === true) { readId = latest; manualUnread = 0; }
    if (body.read === false) { readId = null; manualUnread = 1; resolved = 0; resolvedAtId = null; }
    if (body.resolved !== undefined) { resolved = Number(body.resolved); resolvedAtId = resolved ? latest : null; }
    const starred = Number(body.starred ?? Boolean(c.starred));
    db.prepare(`
      INSERT INTO inbox_organization(contact_id,last_read_id,manual_unread,resolved,resolved_at_id,starred,tags_json)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(contact_id) DO UPDATE SET last_read_id=excluded.last_read_id,
        manual_unread=excluded.manual_unread,resolved=excluded.resolved,resolved_at_id=excluded.resolved_at_id,
        starred=excluded.starred,tags_json=excluded.tags_json
    `).run(c.id, readId, manualUnread, resolved, resolvedAtId, starred, JSON.stringify(tags));
    res.json({ conversation: view(db.prepare(contactsWithState + ' WHERE c.id=?').get(c.id)) });
  });
  app.get('/api/conversas/respostas-rapidas', personalSessionOnly, (req, res) => res.json(quickReplies(req.authUser.id)));
  app.put('/api/conversas/respostas-rapidas', personalSessionOnly, (req, res) => {
    const body = req.body;
    if (!validObject(body) || Object.keys(body).some(k => !['items','revision'].includes(k)) ||
        !Number.isSafeInteger(body.revision) || body.revision < 0 || !Array.isArray(body.items) || body.items.length > 30) return badInput(res);
    if (body.items.some(v => !validObject(v) || Object.keys(v).some(k => !['label','text'].includes(k)) ||
        typeof v.label !== 'string' || !v.label.trim() || v.label.trim().length > 80 ||
        typeof v.text !== 'string' || !v.text.trim() || v.text.trim().length > 1500)) return badInput(res);
    const items = body.items.map(v => ({ label: v.label.trim(), text: v.text.trim() }));
    if (new Set(items.map(v => v.label.toLocaleLowerCase('pt-BR'))).size !== items.length) return badInput(res);
    const userId = req.authUser.id;
    const current = quickReplies(userId);
    if (current.revision !== body.revision) return res.status(409).json({ error: 'Respostas atualizadas. Recarregue.', ...current });
    db.prepare(`
      INSERT INTO inbox_quick_replies(user_id,items_json,revision) VALUES(?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET items_json=excluded.items_json,revision=excluded.revision
    `).run(userId, JSON.stringify(items), current.revision + 1);
    res.json(quickReplies(userId));
  });
  app.get('/api/conversas/:id/perfil', sessionOnly, (req, res) => {
    const c = contactOrError(req, res);
    if (!c) return;
    const ordersAvailable = pode(req.permissoes, 'funil', 'ver') && clienteNoAlcanceDoModulo(req, 'funil', c);
    const recentOrders = ordersAvailable ? db.prepare(`
      SELECT id, item_name AS itemName, created_at AS createdAt FROM orders
      WHERE contact_id=? ORDER BY created_at DESC,id DESC LIMIT 5
    `).all(c.id) : [];
    res.json({ notes: notasComoMensagens(c.id), ordersAvailable, recentOrders });
  });
}
