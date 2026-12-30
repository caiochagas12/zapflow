import { db, uid } from './db.mjs';
import { pode } from './permissoes.mjs';
import { clienteNoAlcanceDoModulo } from './alcance.mjs';
import { applyOrderStockLifecycle } from './catalog-v3.mjs';
import { calculateOrderLineExchange, listOrderLineExchanges, syncLegacyOrderAggregate } from './order-lines.mjs';
import { syncOrderToFinance } from './finance-v3.mjs';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { statusCode: status }); };
const orderFor = (id) => db.prepare('SELECT * FROM orders WHERE id=?').get(id);
const visible = (req, order) => !order?.contact_id || clienteNoAlcanceDoModulo(req, 'funil', db.prepare('SELECT * FROM contacts WHERE id=?').get(order.contact_id));
const snapshot = (line) => line ? JSON.stringify({ ...line, unit_cost_cents: null, cost_status: 'unknown', composition_json: '[]' }) : 'null';
const inactive = (order) => ['cancelado', 'cancelled', 'canceled', 'entregue', 'delivered'].includes(String(order.status || '').toLowerCase()) || ['cancelado', 'cancelled', 'canceled', 'entregue', 'delivered'].includes(String(order.op_stage || '').toLowerCase());

export function registerOrderExchangeRoutes(app) {
  const guard = (req, order) => {
    if (req.authType === 'session' && !pode(req.permissoes, 'funil', req.method === 'GET' ? 'ver' : 'editar')) fail('Sem permissão para alterar itens do pedido.', 403);
    if (!order) fail('Pedido não encontrado.', 404);
    if (!visible(req, order)) fail('Pedido fora do seu alcance.', 403);
  };
  app.get('/api/orders/:id/exchanges', (req, res) => { try { const order = orderFor(req.params.id); guard(req, order); res.json({ ok: true, exchanges: listOrderLineExchanges(order.id) }); } catch (e) { res.status(e.statusCode || 400).json({ ok: false, error: e.message }); } });
  app.post('/api/orders/:id/exchanges', (req, res) => {
    try {
      const order = orderFor(req.params.id); guard(req, order);
      const body = req.body || {}; const action = body.action || 'replace';
      if (!['remove', 'add', 'replace'].includes(action)) fail('Ação de item inválida.');
      if (inactive(order)) fail('Não é possível alterar itens de pedido cancelado ou entregue.', 409);
      const version = Number(body.expectedVersion ?? body.aggregate_version);
      if (!Number.isSafeInteger(version) || version !== Number(order.aggregate_version || 1)) fail('O pedido foi alterado. Atualize antes de continuar.', 409);
      const original = action === 'add' ? null : db.prepare('SELECT * FROM order_lines WHERE id=? AND order_id=?').get(String(body.originalLineId || ''), order.id);
      if (action !== 'add' && !original) fail('Linha original não encontrada.', 404);
      if (original && Number(original.completed_qty || 0) > 0) fail('Este item já tem unidades produzidas.', 409);
      if (original && Number(original.cancelled_qty || 0) > 0) fail('Este item já tem unidades canceladas.', 409);
      if (original && db.prepare('SELECT 1 FROM order_line_exchanges WHERE order_id=? AND original_line_id=?').get(order.id, original.id)) fail('Esta linha já foi alterada.', 409);
      if (action === 'remove' && db.prepare('SELECT COUNT(*) count FROM order_lines WHERE order_id=? AND cancelled_qty < ordered_qty').get(order.id).count <= 1) fail('O pedido precisa manter ao menos um item ativo.', 409);
      let replacement = null;
      if (action !== 'remove') {
        const qty = Number(body.quantity), price = Number(body.unitPriceCents);
        if (!(qty > 0) || !Number.isFinite(qty) || !Number.isSafeInteger(price) || price < 0 || !Number.isSafeInteger(Math.round(qty * price))) fail('Informe quantidade e preço unitário em centavos válidos.');
        const productId = body.productId ? String(body.productId) : null;
        const product = productId ? db.prepare('SELECT * FROM products WHERE id=?').get(productId) : null;
        if (productId && !product) fail('Produto de catálogo não encontrado.', 404);
        let variants = [];
        try { variants = JSON.parse(product?.variants_json || '[]'); } catch {}
        if (body.variantId && !variants.some((variant) => String(variant.id) === String(body.variantId))) fail('A variante selecionada não pertence ao produto.');
        replacement = { id: uid('oline'), order_id: order.id, product_id: productId, variant_id: body.variantId || null, item_name: String(body.itemName || product?.name || '').trim(), ordered_qty: qty, completed_qty: 0, cancelled_qty: 0, unit: String(body.unit || product?.unit || 'un'), unit_price_cents: price, line_total_cents: Math.round(qty * price), unit_cost_cents: product?.cost == null || product.cost_known === 0 ? null : Math.round(Number(product.cost) * 100), cost_status: product?.cost == null || product.cost_known === 0 ? 'unknown' : 'confirmed', composition_json: '[]', stock_state: 'none' };
        if (!replacement.item_name) fail('Informe o nome do produto avulso.');
      }
      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = orderFor(order.id);
        if (Number(current.aggregate_version || 1) !== version) fail('O pedido foi alterado. Atualize antes de continuar.', 409);
        const totalBefore = Math.round(Number(current.total_amount) * 100);
        const entry = db.prepare("SELECT COALESCE(paid_cents,0)-COALESCE(refunded_cents,0) paid FROM fin_entries WHERE origin_type='order' AND origin_ref_id=?").get(order.id);
        const paid = Math.max(0, Number(entry?.paid || 0));
        const subtotal = Number(current.subtotal_cents ?? totalBefore + Number(current.discount_cents || 0) - Number(current.freight_cents || 0));
        const totals = calculateOrderLineExchange(subtotal, Number(original?.line_total_cents || 0), Number(replacement?.line_total_cents || 0), paid);
        const adjustedTotalCents = totals.newTotalCents - Number(current.discount_cents || 0) + Number(current.freight_cents || 0);
        if (adjustedTotalCents < 0) fail('Desconto excede o subtotal após a alteração.');
        if (original) {
          if (original.stock_state !== 'canceled' && original.stock_state !== 'none') applyOrderStockLifecycle({ ...current, ...original, id: current.id, order_id: current.id, quantity: original.ordered_qty, total_amount: original.line_total_cents / 100 }, 'canceled', { actor: String(req.authUser?.id || 'owner'), skipTransaction: true, lineId: original.id });
          db.prepare('UPDATE order_lines SET cancelled_qty=ordered_qty, line_total_cents=0, stock_state=?, updated_at=? WHERE id=?').run(original.stock_state === 'none' ? 'none' : 'canceled', now, original.id);
        }
        if (replacement) {
          db.prepare(`INSERT INTO order_lines (id,order_id,product_id,variant_id,item_name,ordered_qty,unit,unit_price_cents,line_total_cents,unit_cost_cents,cost_status,composition_json,stock_state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(replacement.id, order.id, replacement.product_id, replacement.variant_id, replacement.item_name, replacement.ordered_qty, replacement.unit, replacement.unit_price_cents, replacement.line_total_cents, replacement.unit_cost_cents, replacement.cost_status, '[]', 'none', now, now);
          if (replacement.product_id) {
            const stock = applyOrderStockLifecycle({ ...current, ...replacement, id: current.id, order_id: current.id, quantity: replacement.ordered_qty, total_amount: replacement.line_total_cents / 100 }, 'created', { actor: String(req.authUser?.id || 'owner'), skipTransaction: true, lineId: replacement.id });
            db.prepare('UPDATE order_lines SET stock_state=?, unit_cost_cents=COALESCE(?,unit_cost_cents) WHERE id=?').run(stock.stockState || 'none', stock.unitCost == null ? null : Math.round(Number(stock.unitCost) * 100), replacement.id);
          }
        }
        db.prepare('INSERT INTO order_line_exchanges (id,order_id,original_line_id,replacement_line_id,original_snapshot_json,replacement_snapshot_json,old_total_cents,new_total_cents,actor,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(uid('olex'), order.id, original?.id || uid('olex_missing'), replacement?.id || uid('olex_missing'), snapshot(original), snapshot(replacement), totalBefore, adjustedTotalCents, String(req.authUser?.id || 'owner'), now);
        const refundedCents = Math.max(0, Math.round(Number(current.refunded_amount || 0) * 100));
        const paymentStatus = refundedCents >= adjustedTotalCents && adjustedTotalCents > 0 ? 'refunded' : paid >= adjustedTotalCents ? 'paid' : paid > 0 ? 'partial' : 'pending';
        const paidAt = paymentStatus === 'paid' ? (current.paid_at || now) : '';
        db.prepare('UPDATE orders SET subtotal_cents=(SELECT COALESCE(SUM(line_total_cents),0) FROM order_lines WHERE order_id=? AND cancelled_qty=0), total_amount=?, payment_status=?, paid_at=? WHERE id=?').run(order.id, adjustedTotalCents / 100, paymentStatus, paidAt, order.id);
        syncLegacyOrderAggregate(order.id);
        syncOrderToFinance(orderFor(order.id), { orderExchange: true });
        db.exec('COMMIT');
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
      const saved = orderFor(order.id);
      const paid = Math.max(0, Number(db.prepare("SELECT COALESCE(paid_cents,0)-COALESCE(refunded_cents,0) paid FROM fin_entries WHERE origin_type='order' AND origin_ref_id=?").get(order.id)?.paid || 0));
      res.status(201).json({ ok: true, order: saved, exchange: listOrderLineExchanges(order.id).at(-1), amountDueCents: Math.max(0, Math.round(Number(saved.total_amount) * 100) - paid), creditCents: Math.max(0, paid - Math.round(Number(saved.total_amount) * 100)) });
    } catch (e) { res.status(e.statusCode || 400).json({ ok: false, code: e.statusCode === 409 ? 'ORDER_VERSION_CONFLICT' : undefined, error: e.message }); }
  });
}
