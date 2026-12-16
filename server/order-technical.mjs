import { randomUUID } from 'node:crypto';
import { db } from './db.mjs';
import { aoAbrirUnidade } from './db.mjs';
import { pode } from './permissoes.mjs';
import { decodeSpecification, withSpecification } from './order-technical-data.mjs';

function orderTechnicalHistory(orderId) {
  const technical = db.prepare('SELECT h.id, h.order_line_id, l.item_name, h.before_text AS before, h.after_text AS after, h.created_at FROM order_technical_history h JOIN order_lines l ON l.id=h.order_line_id WHERE h.order_id=? ORDER BY h.created_at DESC LIMIT 50').all(orderId)
    .map((entry) => ({ ...entry, field: 'Especificação técnica' }));
  const logistics = db.prepare("SELECT id, 'Entrega' AS field, from_state AS before, to_state AS after, created_at FROM order_logistics_history WHERE order_id=? ORDER BY created_at DESC LIMIT 50").all(orderId);
  const stages = db.prepare("SELECT id, entity_name AS item_name, 'Etapa' AS field, from_stage AS before, to_stage AS after, created_at FROM kanban_history WHERE board='operational' AND entity_id=? ORDER BY created_at DESC LIMIT 50").all(orderId);
  return [...technical, ...logistics, ...stages].sort((a,b) => b.created_at.localeCompare(a.created_at)).slice(0, 50);
}

export function registerOrderTechnicalRoutes(app) {
  aoAbrirUnidade(() => db.exec(`CREATE TABLE IF NOT EXISTS order_technical_history (
    id TEXT PRIMARY KEY, order_id TEXT NOT NULL, order_line_id TEXT NOT NULL,
    actor_id TEXT, before_text TEXT NOT NULL DEFAULT '', after_text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  ); CREATE INDEX IF NOT EXISTS idx_order_technical_history ON order_technical_history(order_id, created_at DESC);`));

  app.get('/api/orders/:id/technical', (req, res) => {
    const order = db.prepare('SELECT id FROM orders WHERE id=?').get(req.params.id);
    if (!order) return res.status(404).json({ ok: false, error: 'Pedido não encontrado.' });
    const lines = db.prepare('SELECT id, composition_json FROM order_lines WHERE order_id=? ORDER BY created_at, id').all(order.id);
    const specs = Object.fromEntries(lines.map((line) => {
      let content = {}; try { content = JSON.parse(line.composition_json || '{}'); } catch {}
      return [line.id, typeof content?.specification === 'string' ? content.specification : ''];
    }));
    res.json({ ok: true, specs, canEdit: req.authType !== 'session' || pode(req.permissoes, 'funil', 'editar'), history: orderTechnicalHistory(order.id) });
  });

  app.patch('/api/orders/:id/lines/:lineId/technical', (req, res) => {
    const line = db.prepare('SELECT id, composition_json FROM order_lines WHERE order_id=? AND id=?').get(req.params.id, req.params.lineId);
    if (!line) return res.status(404).json({ ok: false, error: 'Item não encontrado neste pedido.' });
    if (typeof req.body?.specification !== 'string' || req.body.specification.length > 4000) return res.status(400).json({ ok: false, error: 'Especificação inválida (máximo 4000 caracteres).' });
    const value = decodeSpecification(req.body.specification);
    let old = {}; try { old = JSON.parse(line.composition_json || '{}'); } catch {}
    const before = typeof old?.specification === 'string' ? old.specification : '';
    if (before !== value) {
      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE order_lines SET composition_json=?, updated_at=? WHERE id=? AND order_id=?').run(withSpecification(line.composition_json, value), now, line.id, req.params.id);
        db.prepare('INSERT INTO order_technical_history (id, order_id, order_line_id, actor_id, before_text, after_text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(randomUUID(), req.params.id, line.id, req.authUser?.id || null, before, value, now);
        db.exec('COMMIT');
      } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
    }
    res.json({ ok: true, specification: value, history: orderTechnicalHistory(req.params.id) });
  });
}
