import { db } from './db.mjs';
import { pode } from './permissoes.mjs';
import { clienteNoAlcanceDoModulo } from './alcance.mjs';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { statusCode: status }); };
const tableExists = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
const count = (sql, ...params) => Number(db.prepare(sql).get(...params)?.n || 0);

export function registerOrderLifecycleRoutes(app) {
  app.delete('/api/orders/:id/permanent', (req, res) => {
    try {
      if (req.authType === 'session' && !pode(req.permissoes, 'funil', 'apagar')) fail('Sem autorização para excluir pedidos.', 403);
      if (req.body?.confirmation !== 'EXCLUIR PEDIDO' || String(req.body?.reason || '').trim().length < 8) fail('Confirme EXCLUIR PEDIDO e informe um motivo com ao menos 8 caracteres.');
      const order = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
      if (!order) fail('Pedido não encontrado.', 404);
      if (order.contact_id) {
        const contact = db.prepare('SELECT * FROM contacts WHERE id=?').get(order.contact_id);
        if (!clienteNoAlcanceDoModulo(req, 'funil', contact)) fail('Pedido fora do seu alcance.', 403);
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = db.prepare('SELECT * FROM orders WHERE id=?').get(order.id);
        if (!current) fail('Pedido não encontrado.', 404);
        const lines = db.prepare('SELECT * FROM order_lines WHERE order_id=?').all(order.id);
        if (current.op_stage !== 'recebido' || current.stock_state && current.stock_state !== 'none') fail('Só é possível excluir pedido incorreto sem movimentação operacional. Cancele para preservar o histórico.');
        if (lines.some((line) => Number(line.completed_qty) || Number(line.cancelled_qty) || (line.stock_state && line.stock_state !== 'none') || (line.production_stage && line.production_stage !== 'recebido'))) fail('O pedido já teve produção, estoque ou movimentações. Cancele para preservar o histórico.');
        if (tableExists('kanban_history') && count("SELECT COUNT(*) n FROM kanban_history WHERE entity_id=? AND board='operational' AND NOT (from_stage IS NULL AND to_stage='recebido' AND from_position IS NULL)", order.id)) fail('O pedido já possui histórico de movimentações. Cancele para preservar o histórico.');
        if (tableExists('stock_movements') && count("SELECT COUNT(*) n FROM stock_movements WHERE reference_type='order' AND reference_id=?", order.id)) fail('O pedido possui movimentações de estoque e não pode ser excluído.');
        if (tableExists('fin_entries')) {
          const entries = db.prepare("SELECT * FROM fin_entries WHERE origin_type='order' AND (order_id=? OR origin_ref_id=?)").all(order.id, order.id);
          if (entries.some((entry) => Number(entry.paid_cents || 0) !== 0 || Number(entry.refunded_cents || 0) !== 0 || !['pending', 'overdue', 'canceled'].includes(entry.status))) fail('O pedido possui movimentação financeira e não pode ser excluído.');
          if (entries.some((entry) => entry.status === 'canceled')) fail('O recebível já foi cancelado e faz parte do histórico. Cancele o pedido para preservar os registros.');
          if (tableExists('fin_entry_payments') && entries.some((entry) => count('SELECT COUNT(*) n FROM fin_entry_payments WHERE entry_id=?', entry.id))) fail('O pedido possui lançamentos de pagamento e não pode ser excluído.');
          db.prepare("DELETE FROM fin_entries WHERE origin_type='order' AND (order_id=? OR origin_ref_id=?) AND status IN ('pending','overdue') AND paid_cents=0 AND refunded_cents=0").run(order.id, order.id);
        }
        const allowed = new Set(['orders', 'order_lines', 'order_item_snapshots', 'order_line_migration_issues', 'fin_entries']);
        const lineIds = new Set(lines.map((line) => line.id));
        for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) {
          if (allowed.has(name)) continue;
          const columns = db.prepare(`PRAGMA table_info("${name.replaceAll('"', '""')}")`).all().map((column) => column.name);
          if (columns.includes('order_id') && count(`SELECT COUNT(*) n FROM "${name.replaceAll('"', '""')}" WHERE order_id=?`, order.id)) fail('O pedido possui outros vínculos e não pode ser excluído.');
          if (columns.includes('linked_order_id') && count(`SELECT COUNT(*) n FROM "${name.replaceAll('"', '""')}" WHERE linked_order_id=?`, order.id)) fail('O pedido está vinculado a outro documento e não pode ser excluído.');
          if (columns.includes('order_line_id') && lineIds.size) {
            const names = [...lineIds];
            if (count(`SELECT COUNT(*) n FROM "${name.replaceAll('"', '""')}" WHERE order_line_id IN (${names.map(() => '?').join(',')})`, ...names)) fail('O pedido possui registros de produção ou arte e não pode ser excluído.');
          }
        }
        db.prepare('DELETE FROM order_lines WHERE order_id=?').run(order.id);
        db.prepare('DELETE FROM order_item_snapshots WHERE order_id=?').run(order.id);
        db.prepare('DELETE FROM order_line_migration_issues WHERE order_id=?').run(order.id);
        if (tableExists('kanban_history')) db.prepare("DELETE FROM kanban_history WHERE entity_id=? AND board='operational' AND from_stage IS NULL AND to_stage='recebido' AND from_position IS NULL").run(order.id);
        db.prepare('DELETE FROM orders WHERE id=?').run(order.id);
        db.exec('COMMIT');
      } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
      res.json({ ok: true, deletedId: order.id });
    } catch (error) { res.status(error.statusCode || 400).json({ ok: false, error: error.message }); }
  });
}
