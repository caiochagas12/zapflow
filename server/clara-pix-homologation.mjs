import { aoAbrirUnidade, db, getSettingDaUnidade, uid } from './db.mjs';
import { ehDono } from './rede.mjs';
import { claraHomologationAllowed } from './clara-order-runtime.mjs';
import { registerEntryPayment } from './finance-v3.mjs';
import { criarAviso } from './avisos.mjs';

aoAbrirUnidade(() => db.exec(
  "CREATE TABLE IF NOT EXISTS clara_pix_intents (" +
  "order_id TEXT PRIMARY KEY, entry_id TEXT NOT NULL, reference TEXT NOT NULL UNIQUE, " +
  "amount_cents INTEGER NOT NULL CHECK(amount_cents > 0), total_cents INTEGER NOT NULL, " +
  "deadline_hours INTEGER NOT NULL CHECK(deadline_hours > 0), status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed')), " +
  "created_at TEXT NOT NULL, confirmed_at TEXT, payment_reference TEXT UNIQUE, confirmed_by TEXT)"
));

export function claraPixEnabled() {
  return claraHomologationAllowed() && getSettingDaUnidade('clara_pix_homologation_enabled', false) === true;
}

export function claraPixRequestAllowed(req) {
  return req.authType === 'session' && ehDono(req.authUser) && req.contextoUnidade?.origem === 'explicita' && claraPixEnabled();
}

const fail = (message, statusCode = 409) => { throw Object.assign(new Error(message), { statusCode }); };
const money = cents => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
function intentFor(orderId) {
  return db.prepare('SELECT * FROM clara_pix_intents WHERE order_id=?').get(orderId);
}
function view(intent) {
  return intent ? { provider: 'simulated', reference: intent.reference, status: intent.status, amountCents: intent.amount_cents, confirmedAt: intent.confirmed_at, deadlineHours: intent.deadline_hours } : null;
}

function originalOrder(orderId) {
  const order = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
  if (!order || order.customer_origin !== 'Homologação Clara' || !order.client_request_id?.startsWith('clara_') || !['recebido','preparo','aprovacao','fila_producao'].includes(order.op_stage)) fail('Pedido de homologação indisponível ou já alterado.');
  const entry = db.prepare("SELECT * FROM fin_entries WHERE origin_type='order' AND origin_ref_id=? AND order_id=?").get(orderId, orderId);
  const total = Math.round(Number(order.total_amount) * 100);
  const deposit = Number(order.deposit_required_cents);
  if (!entry || entry.status !== 'pending' || entry.currency !== 'BRL' || entry.paid_cents !== 0 || entry.refunded_cents !== 0 ||
      entry.amount_cents - entry.discount_cents !== total || !Number.isSafeInteger(total) ||
      !Number.isSafeInteger(deposit) || deposit <= 0 || deposit !== Math.ceil(total / 2) ||
      JSON.parse(order.payment_terms_json || '{}').kind !== 'upfront_50') fail('Valores ou estado financeiro divergentes; revisão humana necessária.');
  return { order, entry, total, deposit };
}

export function createClaraPixIntent(orderId, deadlineHours, now) {
  if (!claraPixEnabled()) return null;
  const existing = intentFor(orderId);
  if (existing) return view(existing);
  const { entry, total, deposit } = originalOrder(orderId);
  if (!Number.isSafeInteger(deadlineHours) || deadlineHours <= 0) fail('Prazo não confirmado.');
  const reference = uid('pixsim');
  db.prepare('INSERT INTO clara_pix_intents(order_id,entry_id,reference,amount_cents,total_cents,deadline_hours,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(orderId, entry.id, reference, deposit, total, deadlineHours, now);
  return view(intentFor(orderId));
}

export function readClaraPixIntent(orderId) {
  return claraPixEnabled() ? view(intentFor(orderId)) : null;
}

export function claraPixRequestText(orderId) {
  const intent = readClaraPixIntent(orderId);
  return intent ? "[TESTE] Cobrança Pix simulada do sinal: " + money(intent.amountCents) + ". Referência " + intent.reference + ". Não transfira dinheiro real." : '';
}

export function applyVerifiedClaraPixConfirmation(event, actor) {
  if (!claraPixEnabled()) fail('Pix de homologação desativado.', 403);
  if (event?.provider !== 'simulated' || event.status !== 'confirmed' || event.currency !== 'BRL' ||
      typeof event.reference !== 'string' || event.paymentReference !== 'simulated:' + event.reference) fail('Confirmação simulada inválida.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const intent = db.prepare('SELECT * FROM clara_pix_intents WHERE reference=?').get(event.reference);
    if (!intent) fail('Cobrança não encontrada.', 404);
    if (!Number.isSafeInteger(event.amountCents) || event.amountCents !== intent.amount_cents) fail('Valor divergente da cobrança.');
    if (intent.status === 'confirmed') {
      if (intent.payment_reference !== event.paymentReference) fail('Referência de pagamento divergente.');
      db.exec('COMMIT');
      return view(intent);
    }
    const { order, entry, total, deposit } = originalOrder(intent.order_id);
    if (entry.id !== intent.entry_id || total !== intent.total_cents || deposit !== intent.amount_cents) fail('Condições do pedido divergentes; revisão humana necessária.');
    if (db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND created_at>=? AND json_extract(meta_json,'$.claraCancellationReview')=1").get(order.contact_id, intent.created_at)) fail('Cancelamento em revisão humana.');
    const now = new Date().toISOString();
    registerEntryPayment(entry.id, { amount_cents: deposit, method: 'pix', paid_at: now, note: '[TESTE] Pix simulado: ' + event.paymentReference, actor: 'clara-pix-simulated:' + actor });
    db.prepare("UPDATE clara_pix_intents SET status='confirmed',confirmed_at=?,payment_reference=?,confirmed_by=? WHERE order_id=?")
      .run(now, event.paymentReference, actor, order.id);
    const notice = criarAviso({ chave: 'clara-pix-sinal:' + order.id, tipo: 'sinal_recebido', titulo: '[TESTE] Sinal recebido',
      texto: 'Pedido #' + order.id + ': sinal de 50% confirmado. Pagamento liberado para produção; respeite a aprovação da arte. Prazo mínimo: ' + intent.deadline_hours + 'h a partir do sinal.',
      clienteId: order.contact_id, responsavelId: order.responsible_id, somenteInterno: true });
    if (!notice) fail('Aviso de recebimento divergente.');
    db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'ai','Clara',?,?,?)")
      .run(uid('msg'), order.contact_id, '[TESTE] Sinal Pix de ' + money(deposit) + ' confirmado na simulação. Restam ' + money(total - deposit) + '. O prazo mínimo de ' + intent.deadline_hours + 'h começa no recebimento do sinal.',
        JSON.stringify({ simulated: true, claraHomologationReply: true, claraPixConfirmation: true, orderId: order.id, reference: intent.reference }), now);
    db.prepare('UPDATE contacts SET last_message_at=? WHERE id=?').run(now, order.contact_id);
    const result = view(intentFor(order.id));
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function confirmClaraPixSimulation(orderId, actor) {
  if (!claraPixEnabled()) fail('Pix de homologação desativado.', 403);
  const intent = intentFor(orderId);
  if (!intent) fail('Cobrança não encontrada.', 404);
  return applyVerifiedClaraPixConfirmation({ provider: 'simulated', reference: intent.reference,
    paymentReference: 'simulated:' + intent.reference, currency: 'BRL', status: 'confirmed', amountCents: intent.amount_cents }, actor);
}

