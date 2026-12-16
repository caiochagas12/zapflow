import { db, aoAbrirUnidade, uid } from './db.mjs';
import { applyOrderStockLifecycle } from './catalog-v3.mjs';
import { syncOrderToFinance } from './finance-v3.mjs';
import { insertOrderLines, listOrderLines, normalizeOrderItems, ordersWithLines, syncLegacyOrderAggregate } from './order-lines.mjs';
import { instantiateProductionChecklists } from './production-workflow.mjs';
import { initializeOrderPaymentTerms } from './order-financial-workflow.mjs';

export const COMMERCIAL_STAGES = [
  { id: 'novo_orcamento', label: 'Novo orçamento' },
  { id: 'em_elaboracao', label: 'Em elaboração' },
  { id: 'orcamento_enviado', label: 'Orçamento enviado' },
  { id: 'aguardando_pagamento', label: 'Aguardando pagamento' },
  { id: 'venda_confirmada', label: 'Venda confirmada' },
];

const STAGE_IDS = new Set(COMMERCIAL_STAGES.map((s) => s.id));
STAGE_IDS.add('perdido');
const cents = (value) => Math.round(Number(value || 0) * 100);

export function isLostProposal(p) {
  return p.commercial_stage === 'perdido' || p.status === 'rejected';
}

export function initCommercialWorkflowSchema() {
  for (const sql of [
    "ALTER TABLE proposals ADD COLUMN commercial_stage TEXT NOT NULL DEFAULT 'em_elaboracao'",
    "ALTER TABLE proposals ADD COLUMN lost_reason TEXT NOT NULL DEFAULT ''",
    'ALTER TABLE proposals ADD COLUMN order_id TEXT',
    'ALTER TABLE proposals ADD COLUMN converted_at TEXT',
    'ALTER TABLE orders ADD COLUMN source_proposal_id TEXT',
    'ALTER TABLE orders ADD COLUMN source_contract_id TEXT',
  ]) {
    try { db.exec(sql); } catch {}
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_source_proposal ON orders(source_proposal_id) WHERE source_proposal_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS commercial_history (
      id TEXT PRIMARY KEY,
      proposal_id TEXT NOT NULL,
      from_stage TEXT,
      to_stage TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      actor TEXT NOT NULL DEFAULT 'owner',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_commercial_history_proposal ON commercial_history(proposal_id, created_at DESC);
  `);
  // Preserva propostas já existentes: status legado continua válido e ganha uma etapa comercial sem apagar histórico.
  db.prepare("UPDATE proposals SET commercial_stage = CASE WHEN status = 'accepted' THEN 'venda_confirmada' WHEN status = 'rejected' THEN 'perdido' WHEN status = 'sent' THEN 'orcamento_enviado' ELSE 'em_elaboracao' END WHERE commercial_stage IS NULL OR commercial_stage = ''").run();
}

aoAbrirUnidade(initCommercialWorkflowSchema);

export function commercialStageLabel(id) {
  if (id === 'perdido') return 'Perdido';
  return COMMERCIAL_STAGES.find((stage) => stage.id === id)?.label || id;
}

function proposal(id) {
  const row = db.prepare('SELECT * FROM proposals WHERE id = ?').get(String(id || ''));
  if (!row) throw Object.assign(new Error('Proposta não encontrada.'), { statusCode: 404 });
  return row;
}

export function changeCommercialStage(id, stage, { reason = '', actor = 'owner' } = {}) {
  if (!STAGE_IDS.has(stage)) throw Object.assign(new Error('Etapa comercial inválida.'), { statusCode: 400 });
  const lostReason = String(reason || '').trim().slice(0, 1000);
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = proposal(id);
    const wasLost = isLostProposal(current);
    const confirmed = current.status === 'accepted' || current.order_id || current.contrato_id;
    if (confirmed && stage !== 'venda_confirmada') throw Object.assign(new Error('Uma venda aceita ou convertida não pode mudar de etapa.'), { statusCode: 409 });
    if (wasLost && stage !== 'perdido' && stage !== 'em_elaboracao' && !confirmed) throw Object.assign(new Error('Reabra o orçamento em elaboração antes de movê-lo.'), { statusCode: 409 });
    const from = wasLost ? 'perdido' : current.commercial_stage;
    if (from === stage && (!lostReason || lostReason === current.lost_reason)) {
      db.exec('COMMIT');
      return current;
    }
    const reason = stage === 'perdido' ? lostReason || current.lost_reason || '' : '';
    const status = stage === 'perdido' ? 'rejected' : wasLost && !confirmed ? 'draft' : current.status;
    db.prepare('UPDATE proposals SET commercial_stage = ?, lost_reason = ?, status = ? WHERE id = ?').run(stage, reason, status, current.id);
    db.prepare('INSERT INTO commercial_history (id, proposal_id, from_stage, to_stage, reason, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(uid('comhist'), current.id, from || null, stage, reason, actor, now);
    const updated = proposal(id);
    db.exec('COMMIT');
    return updated;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

function normalizedItems(items) {
  if (!Array.isArray(items) || !items.length) throw Object.assign(new Error('A proposta precisa ter ao menos um item.'), { statusCode: 400 });
  const enriched = items.map((item) => {
    const product = item.product_id ? db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id) : null;
    if (item.product_id && !product) throw Object.assign(new Error('Produto da proposta não existe mais no catálogo.'), { statusCode: 409 });
    return {
      ...item,
      item_name: item.item_name || item.nome || product?.name || 'Item comercial',
      product_price: product?.price,
      unit: item.unit || item.unidade || product?.unit || 'un',
      quantity: item.quantity ?? item.quantidade ?? 1,
      total_amount: item.total_amount !== undefined ? item.total_amount : (item.total_cents !== undefined ? Number(item.total_cents) / 100 : undefined),
      unit_price_cents: item.unit_price_cents ?? item.preco_unit_cents,
    };
  });
  return normalizeOrderItems({ items: enriched });
}

export function createCommercialOrder({ contactId, customerName, items, sourceProposalId = null, sourceContractId = null, skipFinance = false, actor = 'owner', withinTransaction = false }) {
  const normalized = normalizedItems(items);
  const first = normalized.lines[0];
  const id = uid('ord');
  const now = new Date().toISOString();
  if (!withinTransaction) db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`INSERT INTO orders
      (id, contact_id, customer_name, product_id, variant_id, item_name, quantity, total_amount, op_stage, notes, stock_state, source_proposal_id, source_contract_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'recebido', '', 'none', ?, ?, ?)`).run(
      id, contactId || null, customerName || 'Cliente avulso', first.product_id || null, first.variant_id || null,
      first.item_name || 'Pedido', first.quantity, normalized.totalCents / 100, sourceProposalId, sourceContractId, now
    );
    insertOrderLines(id, normalized.lines, now);
    instantiateProductionChecklists(id, listOrderLines(id));
    initializeOrderPaymentTerms(id, 'upfront_50');
    const inserted = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    for (const line of listOrderLines(id)) {
      const result = applyOrderStockLifecycle({ ...inserted, product_id: line.product_id, variant_id: line.variant_id, item_name: line.item_name, quantity: line.ordered_qty, total_amount: line.line_total_cents / 100, stock_state: line.stock_state }, 'created', { actor, skipTransaction: true, lineId: line.id });
      db.prepare('UPDATE order_lines SET stock_state=?, unit_cost_cents=COALESCE(?, unit_cost_cents), cost_status=CASE WHEN ? IS NULL THEN cost_status ELSE \'confirmed\' END, updated_at=? WHERE id=?').run(
        result.stockState || 'none', result.unitCost == null ? null : Math.round(Number(result.unitCost) * 100), result.unitCost == null ? null : result.unitCost, now, line.id
      );
    }
    syncLegacyOrderAggregate(id);
    const saved = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    db.exec('UPDATE orders SET stock_state = CASE WHEN EXISTS (SELECT 1 FROM order_lines WHERE order_id = ? AND stock_state = \'deducted\') THEN \'deducted\' WHEN EXISTS (SELECT 1 FROM order_lines WHERE order_id = ? AND stock_state = \'reserved\') THEN \'reserved\' ELSE \'none\' END WHERE id = ?');
    if (!skipFinance) syncOrderToFinance(saved);
    if (!withinTransaction) db.exec('COMMIT');
  } catch (error) {
    if (!withinTransaction) { try { db.exec('ROLLBACK'); } catch {} }
    throw error;
  }
  return ordersWithLines([db.prepare('SELECT * FROM orders WHERE id = ?').get(id)])[0];
}

export function convertProposalToOrder(proposalId, { actor = 'owner' } = {}) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const fresh = proposal(proposalId);
    if (isLostProposal(fresh)) throw Object.assign(new Error('Proposta perdida não pode virar pedido.'), { statusCode: 409 });
    if (fresh.order_id) {
      db.exec('ROLLBACK');
      return { ok: true, deduplicated: true, order: ordersWithLines([db.prepare('SELECT * FROM orders WHERE id = ?').get(fresh.order_id)])[0], proposal: fresh };
    }
    const rows = db.prepare('SELECT * FROM proposta_itens WHERE proposal_id = ? ORDER BY ordem, rowid').all(fresh.id);
    const items = rows.length ? rows : [{ product_id: fresh.product_id, nome: fresh.title, quantidade: 1, preco_unit_cents: cents(fresh.amount), desconto_cents: 0, total_cents: cents(fresh.amount) }];
    const order = createCommercialOrder({ contactId: fresh.contact_id, customerName: db.prepare('SELECT name FROM contacts WHERE id = ?').get(fresh.contact_id)?.name, items, sourceProposalId: fresh.id, sourceContractId: fresh.contrato_id || null, skipFinance: Boolean(fresh.contrato_id), actor, withinTransaction: true });
    db.prepare("UPDATE proposals SET order_id = ?, converted_at = ?, commercial_stage = 'venda_confirmada', status = 'accepted' WHERE id = ?").run(order.id, new Date().toISOString(), fresh.id);
    db.prepare('INSERT INTO commercial_history (id, proposal_id, from_stage, to_stage, reason, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(uid('comhist'), fresh.id, fresh.commercial_stage || null, 'venda_confirmada', 'Pedido criado', actor, new Date().toISOString());
    db.exec('COMMIT');
    return { ok: true, order, proposal: db.prepare('SELECT * FROM proposals WHERE id = ?').get(fresh.id) };
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

export function commercialHistory(proposalId) {
  proposal(proposalId);
  return db.prepare('SELECT * FROM commercial_history WHERE proposal_id = ? ORDER BY created_at DESC').all(proposalId);
}

export function registerCommercialWorkflowRoutes(app, { autorDaRequisicao } = {}) {
  const actor = (req) => {
    const a = autorDaRequisicao?.(req) || {};
    return a.autorNome || 'owner';
  };
  app.get('/api/commercial/stages', (_req, res) => res.json({ ok: true, stages: COMMERCIAL_STAGES }));
  app.patch('/api/commercial/proposals/:id/stage', (req, res) => {
    try {
      const updated = changeCommercialStage(req.params.id, String(req.body?.stage || ''), { reason: req.body?.reason, actor: actor(req) });
      res.json({ ok: true, proposal: updated });
    } catch (error) { res.status(error.statusCode || 500).json({ ok: false, error: error.statusCode ? error.message : 'Falha ao mover orçamento.' }); }
  });
  app.get('/api/commercial/proposals/:id/history', (req, res) => {
    try { res.json({ ok: true, history: commercialHistory(req.params.id) }); }
    catch (error) { res.status(error.statusCode || 500).json({ ok: false, error: error.statusCode ? error.message : 'Falha ao ler histórico.' }); }
  });
  app.post('/api/proposals/:id/convert-order', (req, res) => {
    try {
      const out = convertProposalToOrder(req.params.id, { actor: actor(req) });
      res.status(out.deduplicated ? 200 : 201).json(out);
    }
    catch (error) { res.status(error.statusCode || 500).json({ ok: false, error: error.statusCode ? error.message : 'Falha ao converter orçamento.' }); }
  });
}
