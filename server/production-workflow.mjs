import { db, getSetting, setSetting, uid, aoAbrirUnidade } from './db.mjs';
import { assertProductionAuthorized, maskProductionCosts } from './order-financial-workflow.mjs';
import { assertProductionAssetsReady } from './order-assets.mjs';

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
    "ALTER TABLE orders ADD COLUMN production_mode TEXT NOT NULL DEFAULT 'order'",
    'ALTER TABLE orders ADD COLUMN production_reopened INTEGER NOT NULL DEFAULT 0',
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
  if (Math.abs(to - from) > 1 && !legacyUntracked && !(override && ['owner', 'gestor', 'admin'].includes(String(actor).toLowerCase()))) {
    throw Object.assign(new Error('Pular etapas exige autorização.'), { statusCode: 409, code: !override && ['owner', 'gestor', 'admin'].includes(String(actor).toLowerCase()) ? 'PRODUCTION_OVERRIDE_REQUIRED' : undefined });
  }
}

export function recordProductionEvent({ orderId, lineId = null, fromStage, toStage, actor = 'owner', reason = '' }) {
  if (fromStage === toStage) return;
  const order = db.prepare('SELECT customer_name, item_name FROM orders WHERE id=?').get(orderId);
  const line = lineId ? db.prepare('SELECT item_name FROM order_lines WHERE id=? AND order_id=?').get(lineId, orderId) : null;
  const entityName = `${order?.customer_name || 'Pedido'} · ${line?.item_name || order?.item_name || orderId}`;
  db.prepare(`INSERT INTO kanban_history
    (id, board, entity_id, entity_name, from_stage, to_stage, actor, note, meta_json, created_at)
    VALUES (?, 'operational', ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(uid('kbhp'), orderId, entityName, fromStage || null, toStage, actor, reason || `Etapa produtiva: ${toStage}`, JSON.stringify({ production: true, lineId }), new Date().toISOString());
}

function lineSummary(orderId) {
  const lines = db.prepare('SELECT * FROM order_lines WHERE order_id = ? AND NOT EXISTS (SELECT 1 FROM order_line_exchanges WHERE order_line_exchanges.order_id = order_lines.order_id AND original_line_id = order_lines.id) ORDER BY created_at, rowid').all(orderId);
  return lines.map((line) => ({
    ...line,
    remaining_qty: Math.max(0, Number(line.ordered_qty) - Number(line.completed_qty || 0) - Number(line.cancelled_qty || 0)),
    checklist: db.prepare('SELECT * FROM production_checklists WHERE order_line_id = ? ORDER BY created_at').all(line.id).map((c) => ({ ...c, items: JSON.parse(c.items_json || '[]') })),
  }));
}

export function productionSummary(orderId) {
  const order = db.prepare('SELECT op_stage, production_mode, aggregate_version, production_reopened FROM orders WHERE id=?').get(orderId);
  const lines = lineSummary(orderId);
  const blockers = db.prepare("SELECT * FROM production_blockers WHERE order_id = ? AND status = 'open' ORDER BY created_at").all(orderId);
  const total = lines.reduce((n, l) => n + Number(l.ordered_qty || 0), 0);
  const done = lines.reduce((n, l) => n + Number(l.completed_qty || 0) + Number(l.cancelled_qty || 0), 0);
  const complete = total > 0 && done >= total && lines.some((line) => Number(line.completed_qty || 0) > 0);
  return {
    mode: order?.production_mode || 'order',
    order_stage: complete && !order?.production_reopened && order?.op_stage !== 'cancelado' ? 'concluido' : order?.op_stage || 'recebido',
    aggregate_version: Number(order?.aggregate_version || 1),
    lines: lines.map((line) => ({
      ...line,
      production_stage: !order?.production_reopened && line.remaining_qty === 0 && Number(line.completed_qty || 0) > 0
        ? 'concluido'
        : order?.production_reopened && order?.production_mode !== 'item' ? order.op_stage || 'recebido' : line.production_stage || order?.op_stage || 'recebido',
    })),
    blockers,
    total_qty: total,
    finished_qty: done,
    remaining_qty: Math.max(0, total - done),
    complete,
    overdue: false,
  };
}

export function setProductionMode({ orderId, mode, expectedVersion }) {
  if (!['order', 'item'].includes(mode)) throw Object.assign(new Error('Modo de produção inválido.'), { statusCode: 400 });
  const order = db.prepare('SELECT op_stage, aggregate_version, production_mode FROM orders WHERE id=?').get(orderId);
  if (!order) throw Object.assign(new Error('Pedido não encontrado.'), { statusCode: 404 });
  if (expectedVersion === undefined || Number(expectedVersion) !== Number(order.aggregate_version || 1)) throw Object.assign(new Error('O pedido foi alterado por outra pessoa. Atualize antes de salvar.'), { statusCode: 409, code: 'ORDER_VERSION_CONFLICT' });
  if (order.production_mode === mode) return productionSummary(orderId);
  if (mode === 'order' && db.prepare('SELECT 1 FROM order_lines WHERE order_id=? AND production_stage IS NOT NULL AND production_stage!=? LIMIT 1').get(orderId, order.op_stage || 'recebido')) {
    throw Object.assign(new Error('Conclua ou alinhe as etapas dos itens antes de voltar ao controle por pedido.'), { statusCode: 409 });
  }
  db.exec('BEGIN');
  try {
    const updated = db.prepare('UPDATE orders SET production_mode=?, aggregate_version=aggregate_version+1, updated_at=? WHERE id=? AND aggregate_version=?')
      .run(mode, new Date().toISOString(), orderId, Number(expectedVersion));
    if (!updated.changes) throw Object.assign(new Error('O pedido foi alterado por outra pessoa. Atualize antes de salvar.'), { statusCode: 409, code: 'ORDER_VERSION_CONFLICT' });
    db.prepare('UPDATE order_lines SET production_stage=? WHERE order_id=?').run(mode === 'item' ? order.op_stage || 'recebido' : null, orderId);
    db.exec('COMMIT');
  } catch (err) { try { db.exec('ROLLBACK'); } catch {} throw err; }
  return productionSummary(orderId);
}

export function moveProductionLine({ orderId, lineId, toStage, expectedVersion, override = false, overrideReason = '', actor = 'owner' }) {
  const order = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
  if (!order) throw Object.assign(new Error('Pedido não encontrado.'), { statusCode: 404 });
  if (order.op_stage === 'cancelado') throw Object.assign(new Error('Reabra o pedido antes de mover itens de produção.'), { statusCode: 409 });
  if (expectedVersion === undefined || Number(expectedVersion) !== Number(order.aggregate_version || 1)) throw Object.assign(new Error('O pedido foi alterado por outra pessoa. Atualize antes de mover.'), { statusCode: 409, code: 'ORDER_VERSION_CONFLICT', currentVersion: Number(order.aggregate_version || 1) });
  if (order.production_mode !== 'item') throw Object.assign(new Error('Ative as etapas por item antes de mover uma linha.'), { statusCode: 409 });
  const line = lineSummary(orderId).find((entry) => entry.id === lineId);
  if (!line) throw Object.assign(new Error('Item produtivo não encontrado neste pedido.'), { statusCode: 404 });
  const fromStage = line.production_stage || order.op_stage || 'recebido';
  validateProductionTransition({ orderId, fromStage, toStage, override, overrideReason, actor });
  assertProductionAuthorized(orderId, toStage);
  assertProductionAssetsReady(orderId, toStage, lineId);
  const blockers = db.prepare("SELECT 1 FROM production_blockers WHERE order_id=? AND status='open' LIMIT 1").get(orderId);
  if (blockers) throw Object.assign(new Error('Resolva os bloqueios antes de avançar os itens.'), { statusCode: 409 });
  if (['entrega', 'concluido'].includes(toStage) && line.remaining_qty > 0) throw Object.assign(new Error('O item ainda possui quantidades pendentes.'), { statusCode: 409 });
  db.exec('BEGIN');
  try {
    const updated = db.prepare('UPDATE orders SET aggregate_version=aggregate_version+1, updated_at=? WHERE id=? AND aggregate_version=?')
      .run(new Date().toISOString(), orderId, Number(expectedVersion));
    if (!updated.changes) throw Object.assign(new Error('O pedido foi alterado por outra pessoa. Atualize antes de mover.'), { statusCode: 409, code: 'ORDER_VERSION_CONFLICT' });
    const changed = db.prepare('UPDATE order_lines SET production_stage=?, updated_at=? WHERE id=? AND order_id=? AND COALESCE(production_stage, ?)=?')
      .run(toStage, new Date().toISOString(), lineId, orderId, order.op_stage || 'recebido', fromStage);
    if (!changed.changes) throw Object.assign(new Error('A etapa do item mudou. Atualize antes de mover.'), { statusCode: 409, code: 'ORDER_VERSION_CONFLICT' });
    recordProductionEvent({ orderId, lineId, fromStage, toStage, actor, reason: overrideReason });
    const aligned = db.prepare('SELECT COUNT(*) AS count, COUNT(DISTINCT production_stage) AS stages, MIN(production_stage) AS stage FROM order_lines WHERE order_id=? AND (?=0 OR (cancelled_qty<ordered_qty AND NOT EXISTS (SELECT 1 FROM order_line_exchanges WHERE order_line_exchanges.order_id=order_lines.order_id AND original_line_id=order_lines.id)))').get(orderId, order.production_reopened || 0);
    if (aligned.count && aligned.stages === 1 && aligned.stage !== order.op_stage) {
      db.prepare("UPDATE orders SET op_stage=?, production_reopened=CASE WHEN ?='concluido' THEN 0 ELSE production_reopened END WHERE id=?").run(aligned.stage, aligned.stage, orderId);
      recordProductionEvent({ orderId, fromStage: order.op_stage, toStage: aligned.stage, actor, reason: 'Todos os itens alinhados na mesma etapa.' });
    }
    db.exec('COMMIT');
  } catch (err) { try { db.exec('ROLLBACK'); } catch {} throw err; }
  return productionSummary(orderId);
}

export function moveProductionStageGroup({ orderId, fromStage, toStage, expectedVersion, override = false, actor = 'owner' }) {
  if (toStage === 'cancelado') throw Object.assign(new Error('Cancelamento em lote não é permitido.'), { statusCode: 400 });
  const order = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
  if (!order) throw Object.assign(new Error('Pedido não encontrado.'), { statusCode: 404 });
  if (order.op_stage === 'cancelado') throw Object.assign(new Error('Reabra o pedido antes de mover itens de produção.'), { statusCode: 409 });
  if (expectedVersion === undefined || Number(expectedVersion) !== Number(order.aggregate_version || 1)) throw Object.assign(new Error('O pedido foi alterado por outra pessoa. Atualize antes de mover.'), { statusCode: 409, code: 'ORDER_VERSION_CONFLICT', currentVersion: Number(order.aggregate_version || 1) });
  if (order.production_mode !== 'item') throw Object.assign(new Error('Ative as etapas por item antes de mover uma linha.'), { statusCode: 409 });
  const lines = lineSummary(orderId).filter((line) => (line.production_stage || order.op_stage || 'recebido') === fromStage);
  if (!lines.length) throw Object.assign(new Error('Não há itens nesta etapa.'), { statusCode: 409 });
  if (override && !['owner', 'gestor', 'admin'].includes(String(actor).toLowerCase())) throw Object.assign(new Error('Sem autorização para pular etapas.'), { statusCode: 403 });
  for (const line of lines) {
    validateProductionTransition({ orderId, fromStage, toStage, override, actor });
    assertProductionAssetsReady(orderId, toStage, line.id);
    if (['entrega', 'concluido'].includes(toStage) && line.remaining_qty > 0) throw Object.assign(new Error('O item ainda possui quantidades pendentes.'), { statusCode: 409 });
  }
  assertProductionAuthorized(orderId, toStage);
  if (db.prepare("SELECT 1 FROM production_blockers WHERE order_id=? AND status='open' LIMIT 1").get(orderId)) throw Object.assign(new Error('Resolva os bloqueios antes de avançar os itens.'), { statusCode: 409 });
  db.exec('BEGIN');
  try {
    let version = Number(expectedVersion);
    for (const line of lines) {
      const updated = db.prepare('UPDATE orders SET aggregate_version=aggregate_version+1, updated_at=? WHERE id=? AND aggregate_version=?').run(new Date().toISOString(), orderId, version);
      if (!updated.changes) throw Object.assign(new Error('O pedido foi alterado por outra pessoa. Atualize antes de mover.'), { statusCode: 409, code: 'ORDER_VERSION_CONFLICT', currentVersion: Number(db.prepare('SELECT aggregate_version FROM orders WHERE id=?').get(orderId)?.aggregate_version || version) });
      version += 1;
      const changed = db.prepare('UPDATE order_lines SET production_stage=?, updated_at=? WHERE id=? AND order_id=? AND COALESCE(production_stage, ?)=?').run(toStage, new Date().toISOString(), line.id, orderId, order.op_stage || 'recebido', fromStage);
      if (!changed.changes) throw Object.assign(new Error('A etapa do item mudou. Atualize antes de mover.'), { statusCode: 409, code: 'ORDER_VERSION_CONFLICT' });
      recordProductionEvent({ orderId, lineId: line.id, fromStage, toStage, actor });
    }
    const aligned = db.prepare('SELECT COUNT(*) AS count, COUNT(DISTINCT production_stage) AS stages, MIN(production_stage) AS stage FROM order_lines WHERE order_id=? AND (?=0 OR (cancelled_qty<ordered_qty AND NOT EXISTS (SELECT 1 FROM order_line_exchanges WHERE order_line_exchanges.order_id=order_lines.order_id AND original_line_id=order_lines.id)))').get(orderId, order.production_reopened || 0);
    if (aligned.count && aligned.stages === 1 && aligned.stage !== order.op_stage) {
      db.prepare("UPDATE orders SET op_stage=?, production_reopened=CASE WHEN ?='concluido' THEN 0 ELSE production_reopened END WHERE id=?").run(aligned.stage, aligned.stage, orderId);
      recordProductionEvent({ orderId, fromStage: order.op_stage, toStage: aligned.stage, actor, reason: 'Todos os itens alinhados na mesma etapa.' });
    }
    db.exec('COMMIT');
  } catch (err) { try { db.exec('ROLLBACK'); } catch {} throw err; }
  return productionSummary(orderId);
}

export function validateProductionCompletion(orderId, toStage) {
  if (!['entrega', 'concluido'].includes(toStage)) return;
  const summary = productionSummary(orderId);
  // Compatibilidade: pedidos legados de uma linha sem qualquer registro produtivo
  // continuam aceitando o fluxo antigo; pedidos multi-item ou já acompanhados usam as travas.
  const tracked = summary.mode === 'item' || summary.lines.length > 1 || summary.lines.some((line) => Number(line.completed_qty || 0) > 0 || Number(line.cancelled_qty || 0) > 0 || line.checklist.length > 0);
  if (summary.blockers.length) throw Object.assign(new Error('Resolva os bloqueios antes de concluir o pedido.'), { statusCode: 409 });
  if (!tracked) return;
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

export function updateProductionProgress({ orderId, lineId, completedQty, cancelledQty, expectedVersion }) {
  const order = db.prepare('SELECT aggregate_version FROM orders WHERE id=?').get(orderId);
  if (!order) throw Object.assign(new Error('Pedido não encontrado.'), { statusCode: 404 });
  if (expectedVersion !== undefined && Number(expectedVersion) !== Number(order.aggregate_version || 1)) throw Object.assign(new Error('O pedido foi alterado por outra pessoa. Atualize antes de salvar.'), { statusCode: 409, code: 'ORDER_VERSION_CONFLICT', currentVersion: Number(order.aggregate_version || 1) });
  const line = db.prepare('SELECT * FROM order_lines WHERE id = ? AND order_id = ?').get(lineId, orderId);
  if (!line) throw Object.assign(new Error('Item produtivo não encontrado.'), { statusCode: 404 });
  const completed = Number(completedQty ?? line.completed_qty ?? 0);
  if (completed > Number(line.completed_qty || 0)) {
    assertProductionAuthorized(orderId, 'em_producao');
    assertProductionAssetsReady(orderId, 'em_producao', lineId);
  }
  const cancelled = Number(cancelledQty ?? line.cancelled_qty ?? 0);
  if (!Number.isFinite(completed) || !Number.isFinite(cancelled) || completed < 0 || cancelled < 0 || completed + cancelled > Number(line.ordered_qty)) {
    throw Object.assign(new Error('Quantidades concluída e cancelada excedem o solicitado.'), { statusCode: 400 });
  }
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE order_lines SET completed_qty = ?, cancelled_qty = ?, updated_at = ? WHERE id = ?').run(completed, cancelled, new Date().toISOString(), lineId);
    const updated = db.prepare('UPDATE orders SET aggregate_version=aggregate_version+1, updated_at=? WHERE id=? AND aggregate_version=?').run(new Date().toISOString(), orderId, Number(order.aggregate_version || 1));
    if (!updated.changes) throw Object.assign(new Error('O pedido foi alterado por outra pessoa. Atualize antes de salvar.'), { statusCode: 409, code: 'ORDER_VERSION_CONFLICT', currentVersion: Number(order.aggregate_version || 1) });
    db.exec('COMMIT');
  } catch (err) { try { db.exec('ROLLBACK'); } catch {} throw err; }
  return productionSummary(orderId);
}

export function registerProductionRoutes(app) {
  app.get('/api/production/stages', (_req, res) => res.json({ ok: true, stages: getProductionStages(), active: activeProductionStages() }));
  app.get('/api/production/orders/:id', (req, res) => res.json({ ok: true, orderId: req.params.id, ...maskProductionCosts(req, productionSummary(req.params.id)) }));
  app.patch('/api/production/orders/:id/mode', (req, res) => {
    try { res.json({ ok: true, ...maskProductionCosts(req, setProductionMode({ orderId: req.params.id, mode: String(req.body?.mode || ''), expectedVersion: req.body?.expectedVersion })) }); }
    catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message, code: err.code, currentVersion: err.currentVersion }); }
  });
  app.patch('/api/production/orders/:id/lines/:lineId/stage', (req, res) => {
    try {
      const actor = String(req.authUser?.role || req.authUser?.cargo || (req.authType === 'session' ? 'user' : 'owner'));
      res.json({ ok: true, ...maskProductionCosts(req, moveProductionLine({ orderId: req.params.id, lineId: req.params.lineId, toStage: String(req.body?.toStage || ''), expectedVersion: req.body?.expectedVersion, override: Boolean(req.body?.override), overrideReason: String(req.body?.overrideReason || ''), actor })) });
    } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message, code: err.code, currentVersion: err.currentVersion }); }
  });
  app.patch('/api/production/orders/:id/stage-group', (req, res) => {
    try {
      const actor = String(req.authUser?.role || req.authUser?.cargo || (req.authType === 'session' ? 'user' : 'owner'));
      res.json({ ok: true, ...maskProductionCosts(req, moveProductionStageGroup({ orderId: req.params.id, fromStage: String(req.body?.fromStage || ''), toStage: String(req.body?.toStage || ''), expectedVersion: req.body?.expectedVersion, override: Boolean(req.body?.override), actor })) });
    } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message, code: err.code, currentVersion: err.currentVersion }); }
  });
  app.post('/api/production/orders/:id/progress', (req, res) => {
    try { res.json({ ok: true, ...maskProductionCosts(req, updateProductionProgress({ orderId: req.params.id, lineId: req.body?.lineId, completedQty: req.body?.completedQty, cancelledQty: req.body?.cancelledQty, expectedVersion: req.body?.expectedVersion })) }); }
    catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message, code: err.code, currentVersion: err.currentVersion }); }
  });
  app.post('/api/production/orders/:id/blockers', (req, res) => {
    if (!db.prepare('SELECT 1 FROM orders WHERE id = ?').get(req.params.id)) return res.status(404).json({ ok: false, error: 'Pedido não encontrado.' });
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return res.status(400).json({ ok: false, error: 'Motivo do bloqueio é obrigatório.' });
    const row = { id: uid('pblk'), order_id: req.params.id, reason, status: 'open', actor: String(req.body?.actor || 'owner'), created_at: new Date().toISOString() };
    db.prepare('INSERT INTO production_blockers (id, order_id, reason, status, actor, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(row.id, row.order_id, row.reason, row.status, row.actor, row.created_at);
    res.status(201).json({ ok: true, blocker: row });
  });
  app.patch('/api/production/orders/:id/checklists/:checklistId', (req, res) => {
    const checklist = db.prepare('SELECT * FROM production_checklists WHERE id = ? AND order_id = ?').get(req.params.checklistId, req.params.id);
    if (!checklist) return res.status(404).json({ ok: false, error: 'Checklist não encontrado.' });
    const items = JSON.parse(checklist.items_json);
    const { index, done } = req.body || {};
    if (!Number.isInteger(index) || !items[index] || typeof done !== 'boolean') return res.status(400).json({ ok: false, error: 'Tarefa inválida.' });
    items[index].done = done;
    db.prepare('UPDATE production_checklists SET items_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(items), new Date().toISOString(), checklist.id);
    res.json({ ok: true, ...maskProductionCosts(req, productionSummary(req.params.id)) });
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
