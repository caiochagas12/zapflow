import { db, getSetting, setSetting, uid, aoAbrirUnidade } from './db.mjs';

export const PRODUCTION_STAGES = [
  { id: 'recebido', label: 'Recebido', color: '#64748b', enabled: true },
  { id: 'preparo', label: 'Criação', color: '#2563eb', enabled: true },
  { id: 'aprovacao', label: 'Aprovação', color: '#7c3aed', enabled: true },
  { id: 'fila_producao', label: 'Fila de produção', color: '#0891b2', enabled: true },
  { id: 'em_producao', label: 'Em produção', color: '#d97706', enabled: true },
  { id: 'conferencia', label: 'Conferência', color: '#db2777', enabled: true },
  { id: 'entrega', label: 'Pronto', color: '#16a34a', enabled: true },
  { id: 'concluido', label: 'Entregue', color: '#15803d', enabled: true },
];

export function getProductionStages() {
  const configured = getSetting('operational_stages', null);
  if (!Array.isArray(configured) || !configured.length) return PRODUCTION_STAGES;
  return configured.map((stage, index) => ({
    ...PRODUCTION_STAGES.find((base) => base.id === stage.id),
    ...stage,
    enabled: stage.enabled !== false,
    color: stage.color || PRODUCTION_STAGES[index % PRODUCTION_STAGES.length].color,
  }));
}

export function initProductionWorkflowSchema() {
  for (const sql of [
    "ALTER TABLE orders ADD COLUMN production_priority TEXT NOT NULL DEFAULT 'normal'",
    'ALTER TABLE orders ADD COLUMN deadline_at TEXT',
  ]) { try { db.exec(sql); } catch {} }
  db.exec(`
    CREATE TABLE IF NOT EXISTS production_blockers (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
      actor TEXT NOT NULL, created_at TEXT NOT NULL, resolved_at TEXT, resolved_by TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_prod_blockers_order ON production_blockers(order_id, status);
    CREATE TABLE IF NOT EXISTS production_checklist_templates (
      id TEXT PRIMARY KEY, product_id TEXT NOT NULL, name TEXT NOT NULL,
      items_json TEXT NOT NULL DEFAULT '[]', active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS production_checklists (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, order_line_id TEXT NOT NULL,
      template_id TEXT, template_name TEXT NOT NULL, items_json TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_prod_checklists_line ON production_checklists(order_line_id);
  `);
  const configured = getSetting('operational_stages', null);
  if (!Array.isArray(configured) || !configured.length) setSetting('operational_stages', PRODUCTION_STAGES);
  else if (!configured.some((stage) => ['aprovacao', 'fila_producao', 'em_producao', 'conferencia'].includes(stage.id))) {
    const byId = new Map(configured.map((stage) => [stage.id, stage]));
    setSetting('operational_stages', PRODUCTION_STAGES.map((base) => ({ ...base, ...(byId.get(base.id) || {}) })));
  }
}
aoAbrirUnidade(initProductionWorkflowSchema);

export function activeProductionStages() { return getProductionStages().filter((s) => s.enabled !== false); }

export function validateProductionTransition({ orderId = null, fromStage, toStage, override = false, overrideReason = '', actor = 'owner' }) {
  if (toStage === 'cancelado') return;
  const stages = activeProductionStages();
  if (!stages.some((s) => s.id === toStage)) throw Object.assign(new Error(`Etapa produtiva "${toStage}" inválida.`), { statusCode: 400 });
  if (fromStage === toStage) return;
  const from = stages.findIndex((s) => s.id === fromStage);
  const to = stages.findIndex((s) => s.id === toStage);
  if (from < 0 || to < 0) return; // legacy data is preserved and can be moved into the current flow
  const lines = orderId ? lineSummary(orderId) : [];
  const legacyUntracked = lines.length <= 1 && lines.every((line) => Number(line.completed_qty || 0) === 0 && Number(line.cancelled_qty || 0) === 0 && line.checklist.length === 0);
  if (Math.abs(to - from) > 1 && !legacyUntracked && !(override && String(overrideReason).trim() && ['owner', 'gestor', 'admin'].includes(String(actor).toLowerCase()))) {
    throw Object.assign(new Error('Pular etapas exige autorização e motivo registrado.'), { statusCode: 409 });
  }
}

export function recordProductionEvent({ orderId, fromStage, toStage, actor = 'owner', reason = '' }) {
  if (fromStage === toStage) return;
  db.prepare(`INSERT INTO kanban_history
    (id, board, entity_id, entity_name, from_stage, to_stage, actor, note, meta_json, created_at)
    SELECT ?, 'operational', id, customer_name || ' · ' || item_name, ?, ?, ?, ?, ?, ? FROM orders WHERE id = ?`)
    .run(uid('kbhp'), fromStage || null, toStage, actor, reason || `Etapa produtiva: ${toStage}`, JSON.stringify({ production: true }), new Date().toISOString(), orderId);
}

function lineSummary(orderId) {
  const lines = db.prepare('SELECT * FROM order_lines WHERE order_id = ? ORDER BY created_at, id').all(orderId);
  return lines.map((line) => ({
    ...line,
    remaining_qty: Math.max(0, Number(line.ordered_qty) - Number(line.completed_qty || 0) - Number(line.cancelled_qty || 0)),
    checklist: db.prepare('SELECT * FROM production_checklists WHERE order_line_id = ? ORDER BY created_at').all(line.id).map((c) => ({ ...c, items: JSON.parse(c.items_json || '[]') })),
  }));
}

export function productionSummary(orderId) {
  const lines = lineSummary(orderId);
  const blockers = db.prepare("SELECT * FROM production_blockers WHERE order_id = ? AND status = 'open' ORDER BY created_at").all(orderId);
  const total = lines.reduce((n, l) => n + Number(l.ordered_qty || 0), 0);
  const done = lines.reduce((n, l) => n + Number(l.completed_qty || 0) + Number(l.cancelled_qty || 0), 0);
  return { lines, blockers, total_qty: total, finished_qty: done, remaining_qty: Math.max(0, total - done), complete: total > 0 && done >= total, overdue: false };
}

export function validateProductionCompletion(orderId, toStage) {
  if (!['entrega', 'concluido'].includes(toStage)) return;
  const summary = productionSummary(orderId);
  // Compatibilidade: pedidos legados de uma linha sem qualquer registro produtivo
  // continuam aceitando o fluxo antigo; pedidos multi-item ou já acompanhados usam as travas.
  const tracked = summary.lines.length > 1 || summary.lines.some((line) => Number(line.completed_qty || 0) > 0 || Number(line.cancelled_qty || 0) > 0 || line.checklist.length > 0);
  if (!tracked) return;
  if (summary.blockers.length) throw Object.assign(new Error('Resolva os bloqueios antes de concluir o pedido.'), { statusCode: 409 });
  if (!summary.complete) throw Object.assign(new Error('O pedido ainda possui quantidades pendentes.'), { statusCode: 409 });
}

export function instantiateProductionChecklists(orderId, lines) {
  const insert = db.prepare(`INSERT INTO production_checklists (id, order_id, order_line_id, template_id, template_name, items_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const now = new Date().toISOString();
  for (const line of lines) {
    const templates = line.product_id ? db.prepare('SELECT * FROM production_checklist_templates WHERE product_id = ? AND active = 1').all(line.product_id) : [];
    for (const template of templates) insert.run(uid('pchk'), orderId, line.id, template.id, template.name, template.items_json, now, now);
  }
}

export function updateProductionProgress({ orderId, lineId, completedQty, cancelledQty }) {
  const line = db.prepare('SELECT * FROM order_lines WHERE id = ? AND order_id = ?').get(lineId, orderId);
  if (!line) throw Object.assign(new Error('Item produtivo não encontrado.'), { statusCode: 404 });
  const completed = Number(completedQty ?? line.completed_qty ?? 0);
  const cancelled = Number(cancelledQty ?? line.cancelled_qty ?? 0);
  if (!Number.isFinite(completed) || !Number.isFinite(cancelled) || completed < 0 || cancelled < 0 || completed + cancelled > Number(line.ordered_qty)) {
    throw Object.assign(new Error('Quantidades concluída e cancelada excedem o solicitado.'), { statusCode: 400 });
  }
  db.prepare('UPDATE order_lines SET completed_qty = ?, cancelled_qty = ?, updated_at = ? WHERE id = ?').run(completed, cancelled, new Date().toISOString(), lineId);
  return productionSummary(orderId);
}

export function registerProductionRoutes(app) {
  app.get('/api/production/stages', (_req, res) => res.json({ ok: true, stages: getProductionStages(), active: activeProductionStages() }));
  app.get('/api/production/orders/:id', (req, res) => res.json({ ok: true, orderId: req.params.id, ...productionSummary(req.params.id) }));
  app.post('/api/production/orders/:id/progress', (req, res) => {
    try { res.json({ ok: true, ...updateProductionProgress({ orderId: req.params.id, lineId: req.body?.lineId, completedQty: req.body?.completedQty, cancelledQty: req.body?.cancelledQty }) }); }
    catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); }
  });
  app.post('/api/production/orders/:id/blockers', (req, res) => {
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return res.status(400).json({ ok: false, error: 'Motivo do bloqueio é obrigatório.' });
    const row = { id: uid('pblk'), order_id: req.params.id, reason, status: 'open', actor: String(req.body?.actor || 'owner'), created_at: new Date().toISOString() };
    db.prepare('INSERT INTO production_blockers (id, order_id, reason, status, actor, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(row.id, row.order_id, row.reason, row.status, row.actor, row.created_at);
    res.status(201).json({ ok: true, blocker: row });
  });
  app.patch('/api/production/blockers/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM production_blockers WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).json({ ok: false, error: 'Bloqueio não encontrado.' });
    const now = new Date().toISOString();
    db.prepare("UPDATE production_blockers SET status = 'resolved', resolved_at = ?, resolved_by = ? WHERE id = ?").run(now, String(req.body?.actor || 'owner'), row.id);
    res.json({ ok: true, blocker: db.prepare('SELECT * FROM production_blockers WHERE id = ?').get(row.id) });
  });
  app.post('/api/production/checklist-templates', (req, res) => {
    const productId = String(req.body?.productId || '').trim();
    const name = String(req.body?.name || '').trim();
    const items = Array.isArray(req.body?.items) ? req.body.items.map((x) => ({ text: String(x.text || x).trim(), done: false })).filter((x) => x.text) : [];
    if (!productId || !name || !items.length) return res.status(400).json({ ok: false, error: 'Produto, nome e itens são obrigatórios.' });
    const now = new Date().toISOString(); const id = uid('pct');
    db.prepare('INSERT INTO production_checklist_templates (id, product_id, name, items_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, productId, name, JSON.stringify(items), now, now);
    res.status(201).json({ ok: true, template: db.prepare('SELECT * FROM production_checklist_templates WHERE id = ?').get(id) });
  });
}
