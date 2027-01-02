import { db, aoAbrirUnidade, uid } from './db.mjs';
import { registerEntryRefund } from './finance-v3.mjs';
import { claraCardState, claraSignalConfirmed, claraPixRequestAllowed, readClaraPixIntent, confirmClaraPixSimulation, syncClaraAsaasSandbox, readClaraAsaasSandboxQr, confirmClaraAsaasSandboxTest } from './clara-pix-homologation.mjs';
import { registerOperatorPayment } from './clara-reviewed-payment.mjs';
import { reviewedClaraPixSignalState } from './clara-production-notice.mjs';
const toCents = (value) => Math.round(Number(value || 0) * 100);

const TERMS = new Set(['upfront_50', 'upfront_100', 'delivery_100', 'custom']);

export function initOrderFinancialWorkflowSchema() {
  for (const sql of [
    "ALTER TABLE orders ADD COLUMN payment_terms_json TEXT NOT NULL DEFAULT '{}'",
    'ALTER TABLE orders ADD COLUMN deposit_required_cents INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE orders ADD COLUMN payment_policy_enforced INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE orders ADD COLUMN client_request_id TEXT',
    'ALTER TABLE orders ADD COLUMN client_request_hash TEXT',
    'ALTER TABLE orders ADD COLUMN subtotal_cents INTEGER',
    'ALTER TABLE orders ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE orders ADD COLUMN freight_cents INTEGER NOT NULL DEFAULT 0',
  ]) { try { db.exec(sql); } catch {} }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_client_request_id ON orders(client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS order_production_exceptions (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, actor TEXT NOT NULL, reason TEXT NOT NULL,
      created_at TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS order_direct_costs (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, title TEXT NOT NULL, amount_cents INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN ('unknown','estimated','confirmed')),
      origin_ref_id TEXT, actor TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE(order_id, origin_ref_id)
    );
    CREATE INDEX IF NOT EXISTS idx_order_direct_costs_order ON order_direct_costs(order_id);
  `);
}
aoAbrirUnidade(initOrderFinancialWorkflowSchema);

export function normalizeOrderTerms({ totalCents, kind = 'upfront_50', customDepositCents = 0 } = {}) {
  if (!TERMS.has(kind)) throw Object.assign(new Error('Condição de pagamento inválida.'), { statusCode: 400 });
  if (!Number.isSafeInteger(totalCents) || totalCents < 0) throw Object.assign(new Error('Total do pedido inválido.'), { statusCode: 400 });
  if (kind === 'custom' && (!Number.isSafeInteger(customDepositCents) || customDepositCents < 0 || customDepositCents > totalCents)) throw Object.assign(new Error('Entrada personalizada deve estar entre zero e o total do pedido, em centavos.'), { statusCode: 400 });
  const normalized = kind;
  const deposit = normalized === 'upfront_100' ? totalCents : normalized === 'custom' ? customDepositCents : normalized === 'delivery_100' ? 0 : Math.ceil(totalCents / 2);
  return { kind: normalized, customDepositCents: normalized === 'custom' ? deposit : null, depositRequiredCents: deposit };
}

export function setOrderPaymentTerms(orderId, { kind, customDepositCents } = {}) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) throw Object.assign(new Error('Pedido não encontrado.'), { statusCode: 404 });
  const terms = normalizeOrderTerms({ totalCents: toCents(order.total_amount), kind, customDepositCents });
  db.prepare('UPDATE orders SET payment_terms_json = ?, deposit_required_cents = ?, payment_policy_enforced = 1, updated_at = ? WHERE id = ?').run(JSON.stringify(terms), terms.depositRequiredCents, new Date().toISOString(), orderId);
  return orderFinancialSummary(orderId);
}

export function initializeOrderPaymentTerms(orderId, kind = 'upfront_50', customDepositCents = 0) {
  return setOrderPaymentTerms(orderId, { kind, customDepositCents });
}

export function refreshOrderPaymentTerms(orderId) {
  const order = db.prepare('SELECT payment_policy_enforced, payment_terms_json FROM orders WHERE id=?').get(orderId);
  if (!order?.payment_policy_enforced) return;
  const terms = JSON.parse(order.payment_terms_json || '{}');
  initializeOrderPaymentTerms(orderId, terms.kind, terms.customDepositCents ?? 0);
}

function orderEntry(orderId) { return db.prepare("SELECT * FROM fin_entries WHERE origin_type = 'order' AND origin_ref_id = ?").get(orderId); }

export function orderFinancialSummary(orderId) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) return null;
  let terms = {}; try { terms = JSON.parse(order.payment_terms_json || '{}') || {}; } catch {}
  const entry = orderEntry(orderId);
  const productionException = db.prepare('SELECT id, actor, reason, created_at FROM order_production_exceptions WHERE order_id = ? AND active = 1 ORDER BY created_at DESC LIMIT 1').get(orderId) || null;
  const receivedCents = entry ? Math.max(0, Number(entry.paid_cents || 0) - Number(entry.refunded_cents || 0)) : 0;
  const exceptionHistory = db.prepare('SELECT id, actor, reason, created_at FROM order_production_exceptions WHERE order_id=? ORDER BY created_at DESC').all(orderId);
  const directCosts = db.prepare('SELECT * FROM order_direct_costs WHERE order_id = ? ORDER BY created_at').all(orderId);
  const costsKnown = directCosts.every((x) => x.status === 'confirmed') && db.prepare("SELECT COUNT(*) as n FROM order_lines WHERE order_id = ? AND cost_status = 'unknown'").get(orderId).n === 0;
  const catalogCostCents = db.prepare('SELECT COALESCE(SUM(unit_cost_cents * ordered_qty), 0) as c FROM order_lines WHERE order_id = ?').get(orderId)?.c || 0;
  const directCostCents = directCosts.reduce((sum, x) => sum + (x.status === 'confirmed' ? Number(x.amount_cents) : 0), 0);
  const totalCostCents = Number(catalogCostCents) + directCostCents;
  const revenueCents = Math.max(0, toCents(order.total_amount) - Number(entry?.discount_cents || 0) - Number(entry?.refunded_cents || 0));
  return {
    orderId, terms: { kind: terms.kind || 'upfront_50', depositRequiredCents: Number(order.deposit_required_cents || terms.depositRequiredCents || 0) },
    ...claraCardState(orderId), receivedCents, outstandingCents: Math.max(0, revenueCents - receivedCents), depositOutstandingCents: Math.max(0, Number(order.deposit_required_cents || 0) - receivedCents),
    paymentHistory: entry ? db.prepare('SELECT * FROM fin_entry_payments WHERE entry_id = ? ORDER BY created_at').all(entry.id) : [], productionException, exceptionHistory,
    directCosts, lines: db.prepare('SELECT id, item_name, ordered_qty, product_id, unit_cost_cents, cost_status FROM order_lines WHERE order_id=? ORDER BY created_at').all(orderId), revenueCents, directCostCents: costsKnown ? totalCostCents : null,
    grossProfitCents: costsKnown ? revenueCents - totalCostCents : null,
    grossMarginPct: costsKnown && revenueCents > 0 ? Number((((revenueCents - totalCostCents) / revenueCents) * 100).toFixed(2)) : null,
    costsComplete: costsKnown,
  };
}

export function setOrderLineUnitCost(orderId, lineId, { unitCostCents, actor = 'owner' } = {}) {
  const cents = unitCostCents;
  if (!Number.isSafeInteger(cents) || cents < 0) throw Object.assign(new Error('Custo unitário inválido.'), { statusCode: 400 });
  const line = db.prepare('SELECT id, product_id FROM order_lines WHERE id=? AND order_id=?').get(lineId, orderId);
  if (!line) throw Object.assign(new Error('Item do pedido não encontrado.'), { statusCode: 404 });
  if (line.product_id) throw Object.assign(new Error('Custo manual só pode ser registrado em item avulso.'), { statusCode: 400 });
  db.prepare("UPDATE order_lines SET unit_cost_cents=?, cost_status='confirmed', updated_at=? WHERE id=? AND order_id=?").run(cents, new Date().toISOString(), lineId, orderId);
  return orderFinancialSummary(orderId);
}

export function assertProductionAuthorized(orderId, toStage) {
  if (['recebido', 'preparo', 'aprovacao', 'fila_producao', 'cancelado'].includes(toStage)) return;
  const order = db.prepare('SELECT payment_policy_enforced, payment_terms_json FROM orders WHERE id = ?').get(orderId);
  let terms = {}; try { terms = JSON.parse(order?.payment_terms_json || '{}') || {}; } catch {}
  const reviewedPix=reviewedClaraPixSignalState(orderId);
  if (reviewedPix===false) throw Object.assign(new Error('Produção bloqueada: confirme o sinal Pix com o operador e resolva revisões pendentes.'),{statusCode:409,code:'DEPOSIT_REQUIRED'});
  const card = claraCardState(orderId);
  if (card.cardReview) throw Object.assign(new Error('Produção bloqueada: cartão em revisão humana.'), {statusCode:409,code:'CARD_REVIEW'});
  const claraSignal = claraSignalConfirmed(orderId, card);
  if (claraSignal === false) throw Object.assign(new Error('Produção bloqueada: o sinal automático exige confirmação do pagamento ou revisão humana.'), { statusCode: 409, code: 'DEPOSIT_REQUIRED' });
  if (claraSignal === true) return orderFinancialSummary(orderId);
  if (terms.kind === 'delivery_100') return orderFinancialSummary(orderId);
  const governed = Number(order?.payment_policy_enforced || 0) === 1 || TERMS.has(terms.kind);
  if (!governed) return orderFinancialSummary(orderId);
  const summary = orderFinancialSummary(orderId);
  if (!summary || summary.cardCaptured || summary.depositOutstandingCents <= 0) return summary;
  const exception = db.prepare("SELECT * FROM order_production_exceptions WHERE order_id = ? AND active = 1 ORDER BY created_at DESC LIMIT 1").get(orderId);
  if (!exception) throw Object.assign(new Error('Produção bloqueada: o sinal acordado ainda não foi recebido.'), { statusCode: 409, code: 'DEPOSIT_REQUIRED' });
  return { ...summary, exception };
}

export function authorizeProductionException(orderId, { actor = 'owner', actorRole = actor, reason = '' } = {}) {
  if (!['owner', 'gestor', 'admin'].includes(String(actorRole).toLowerCase())) throw Object.assign(new Error('Apenas gestor ou dono pode autorizar a produção.'), { statusCode: 403 });
  const text = String(reason || '').trim(); if (!text) throw Object.assign(new Error('Motivo da exceção é obrigatório.'), { statusCode: 400 });
  if (!db.prepare('SELECT 1 FROM orders WHERE id=?').get(orderId)) throw Object.assign(new Error('Pedido não encontrado.'), { statusCode: 404 });
  if (reviewedClaraPixSignalState(orderId)===false) throw Object.assign(new Error('Produção bloqueada: sinal Pix da Clara exige conciliação pelo operador.'),{statusCode:409,code:'DEPOSIT_REQUIRED'});
  if (claraSignalConfirmed(orderId) === false) throw Object.assign(new Error('Produção bloqueada: o sinal automático exige confirmação do pagamento ou revisão humana.'), { statusCode: 409, code: 'DEPOSIT_REQUIRED' });
  const id = uid('opex');
  db.prepare('INSERT INTO order_production_exceptions (id, order_id, actor, reason, created_at, active) VALUES (?, ?, ?, ?, ?, 1)').run(id, orderId, actor, text, new Date().toISOString());
  return orderFinancialSummary(orderId);
}

export function addOrderDirectCost(orderId, { title, amountCents, amount, status = 'confirmed', originRefId = null, actor = 'owner' } = {}) {
  const cleanTitle = String(title || '').trim(); const cents = amountCents !== undefined ? Math.round(Number(amountCents)) : amount === undefined && status === 'unknown' ? 0 : toCents(amount);
  if (!cleanTitle || !(cents >= 0) || (status !== 'unknown' && !(cents > 0)) || !['unknown', 'estimated', 'confirmed'].includes(status)) throw Object.assign(new Error('Custo direto inválido.'), { statusCode: 400 });
  if (!db.prepare('SELECT 1 FROM orders WHERE id=?').get(orderId)) throw Object.assign(new Error('Pedido não encontrado.'), { statusCode: 404 });
  const id = uid('odc'); const now = new Date().toISOString();
  try { db.prepare('INSERT INTO order_direct_costs (id, order_id, title, amount_cents, status, origin_ref_id, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, orderId, cleanTitle, cents, status, originRefId, actor, now); }
  catch (err) { if (originRefId && db.prepare('SELECT * FROM order_direct_costs WHERE order_id = ? AND origin_ref_id = ?').get(orderId, originRefId)) return orderFinancialSummary(orderId); throw err; }
  return orderFinancialSummary(orderId);
}

export function registerOrderFinancialRoutes(app) {
  app.use(['/api/orders/:id/financial', '/api/orders/:id/direct-costs', '/api/orders/:id/production-exception'], (req, res, next) => {
    if (!canSeeOrderFinance(req)) return res.status(403).json({ ok: false, error: 'Acesso financeiro necessário.' });
    next();
  });
  app.get('/api/orders/:id/financial', (req, res) => { const out = orderFinancialSummary(req.params.id); if (!out) return res.status(404).json({ ok: false, error: 'Pedido não encontrado.' }); const claraPix = claraPixRequestAllowed(req) ? readClaraPixIntent(req.params.id) : null; res.json({ ok: true, ...out, ...(claraPix ? { claraPix } : {}), canRecordCost: req.authType !== 'session' || pode(req.permissoes, 'financeiro', 'criar'), canAuthorizeException: ['owner', 'gestor', 'admin'].includes(String(req.authUser?.role || req.authUser?.cargo || (req.authType === 'session' ? 'user' : 'owner')).toLowerCase()) }); });
  app.post('/api/orders/:id/clara-pix-simulate', (req, res) => {
    if (!claraPixRequestAllowed(req) || !canSeeOrderFinance(req)) return res.status(403).json({ ok: false, error: 'Simulação Pix não autorizada.' });
    try {
      const claraPix = confirmClaraPixSimulation(req.params.id, req.authUser.id);
      res.json({ ok: true, ...orderFinancialSummary(req.params.id), claraPix });
    } catch (err) { res.status(err.statusCode || 409).json({ ok: false, error: err.statusCode ? err.message : 'Não foi possível confirmar a simulação; nenhum pagamento foi registrado.' }); }
  });
  app.post('/api/orders/:id/clara-asaas-sync', async (req, res) => {
    res.set('Cache-Control','no-store');
    if (!claraPixRequestAllowed(req) || !canSeeOrderFinance(req)) return res.status(403).json({ ok: false, error: 'Asaas Sandbox não autorizado.' });
    try { const claraPix = await syncClaraAsaasSandbox(req.params.id, req.authUser.id); res.json({ ok: true, ...orderFinancialSummary(req.params.id), claraPix }); }
    catch (err) { res.status(err.statusCode || 409).json({ ok: false, error: err.statusCode ? err.message : 'Consulta Sandbox inconclusiva; revise a cobrança.' }); }
  });
  app.post('/api/orders/:id/clara-asaas-qr', async (req, res) => {
    res.set('Cache-Control','no-store');
    if (!claraPixRequestAllowed(req) || !canSeeOrderFinance(req)) return res.status(403).json({ ok:false, error:'Asaas Sandbox não autorizado.' });
    try {
      const {claraPix,pixQr}=await readClaraAsaasSandboxQr(req.params.id,req.authUser.id);
      res.json({ok:true,...orderFinancialSummary(req.params.id),claraPix,pixQr});
    } catch(err) { res.status(err.statusCode||409).json({ok:false,error:err.statusCode?err.message:'QR Sandbox indisponível; consulte a cobrança.'}); }
  });
  app.post('/api/orders/:id/clara-asaas-confirm-test', async (req, res) => {
    if (!claraPixRequestAllowed(req) || !canSeeOrderFinance(req)) return res.status(403).json({ ok: false, error: 'Asaas Sandbox não autorizado.' });
    try { const claraPix = await confirmClaraAsaasSandboxTest(req.params.id, req.authUser.id); res.json({ ok: true, ...orderFinancialSummary(req.params.id), claraPix }); }
    catch (err) { res.status(err.statusCode || 409).json({ ok: false, error: err.statusCode ? err.message : 'Confirmação Sandbox inconclusiva; consulte a cobrança.' }); }
  });
  app.patch('/api/orders/:id/payment-terms', (req, res) => { try { res.json({ ok: true, ...setOrderPaymentTerms(req.params.id, { kind: req.body?.kind, customDepositCents: req.body?.customDepositCents }) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
  app.post('/api/orders/:id/production-exception', (req, res) => { try { const actor = String(req.authUser?.role || req.authUser?.cargo || (req.authType === 'session' ? 'user' : 'owner')); res.status(201).json({ ok: true, ...authorizeProductionException(req.params.id, { actor: String(req.authUser?.id || actor), actorRole: actor, reason: req.body?.reason }) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
  app.post('/api/orders/:id/direct-costs', (req, res) => { try { res.status(201).json({ ok: true, ...addOrderDirectCost(req.params.id, { ...req.body, amountCents: req.body?.amountCents ?? req.body?.amount_cents, actor: String(req.authUser?.id || 'owner') }) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
  app.patch('/api/orders/:id/lines/:lineId/unit-cost', (req, res) => { if (!canSeeOrderFinance(req)) return res.status(403).json({ ok: false, error: 'Acesso financeiro necessário.' }); if (req.authType === 'session' && !pode(req.permissoes, 'financeiro', 'criar')) return res.status(403).json({ ok: false, error: 'Permissão para registrar custos necessária.' }); try { res.json({ ok: true, ...setOrderLineUnitCost(req.params.id, req.params.lineId, { unitCostCents: req.body?.unitCostCents ?? req.body?.unit_cost_cents, actor: String(req.authUser?.id || 'owner') }) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
  app.post('/api/orders/:id/payment', (req, res) => { try { const entry = orderEntry(req.params.id); if (!entry) return res.status(404).json({ ok: false, error: 'Recebível não encontrado.' }); res.json({ ok: true, ...registerOperatorPayment(entry.id, { ...(req.body || {}), actor: String(req.authUser?.id || 'owner') }, req.authType==='session' ? req.authUser?.id : null, req.authType==='session' ? req.authUser?.sessionId : null) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
  app.post('/api/orders/:id/refund', (req, res) => { try { const entry = orderEntry(req.params.id); if (!entry) return res.status(404).json({ ok: false, error: 'Recebível não encontrado.' }); res.json({ ok: true, ...registerEntryRefund(entry.id, { ...(req.body || {}), actor: String(req.authUser?.id || 'owner') }) }); } catch (err) { res.status(err.statusCode || 400).json({ ok: false, error: err.message }); } });
}
import { pode } from './permissoes.mjs';

export function canSeeOrderFinance(req) {
  return req.authType !== 'session' || (req.permissoes?.verValores !== false && pode(req.permissoes, 'financeiro', 'ver'));
}

export function maskProductionCosts(req, summary) {
  if (canSeeOrderFinance(req)) return summary;
  return { ...summary, lines: summary.lines.map((line) => ({ ...line, unit_cost_cents: null, cost_status: 'unknown' })) };
}

export function orderWithFinancialAccess(req, order, production) {
  if (canSeeOrderFinance(req)) return { ...order, production, financial: orderFinancialSummary(order.id) };
  return {
    ...order,
    unit_cost: null,
    total_cost: null,
    items: order.items.map((line) => ({ ...line, unit_cost_cents: null, cost_status: 'unknown' })),
    production: maskProductionCosts(req, production),
    financial: null,
  };
}
