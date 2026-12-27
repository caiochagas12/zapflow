import { aoAbrirUnidade, db, getSettingDaUnidade, uid, localDate } from './db.mjs';
import { ehDono } from './rede.mjs';
import { claraHomologationAllowed } from './clara-order-runtime.mjs';
import { registerEntryPayment } from './finance-v3.mjs';
import { criarAviso } from './avisos.mjs';
import { asaasSandboxConfig, verifySandboxCustomer, createSandboxPayment, findSandboxPayment, getSandboxPayment, getSandboxPixQr, confirmSandboxPayment, checkedSandboxPayment } from './asaas-sandbox.mjs';

aoAbrirUnidade(() => {
  db.exec("CREATE TABLE IF NOT EXISTS clara_pix_intents (" +
    "order_id TEXT PRIMARY KEY, entry_id TEXT NOT NULL, reference TEXT NOT NULL UNIQUE, " +
    "amount_cents INTEGER NOT NULL CHECK(amount_cents > 0), total_cents INTEGER NOT NULL, " +
    "deadline_hours INTEGER NOT NULL CHECK(deadline_hours > 0), status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed')), " +
    "created_at TEXT NOT NULL, confirmed_at TEXT, payment_reference TEXT UNIQUE, confirmed_by TEXT)");
  const existing = new Set(db.prepare('PRAGMA table_info(clara_pix_intents)').all().map(c => c.name));
  for (const [name,type] of Object.entries({
    provider: "TEXT NOT NULL DEFAULT 'simulated'", provider_customer: 'TEXT', provider_payment_id: 'TEXT',
    provider_status: 'TEXT', provider_create_attempted_at: 'TEXT', provider_confirm_attempted_at: 'TEXT', last_checked_at: 'TEXT'
  })) if (!existing.has(name)) db.exec('ALTER TABLE clara_pix_intents ADD COLUMN ' + name + ' ' + type);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS clara_pix_provider_payment ON clara_pix_intents(provider,provider_payment_id) WHERE provider_payment_id IS NOT NULL');
});

export function claraPixEnabled() {
  return claraHomologationAllowed() && getSettingDaUnidade('clara_pix_homologation_enabled', false) === true;
}

export function claraPixRequestAllowed(req) {
  return req.authType === 'session' && ehDono(req.authUser) && req.contextoUnidade?.origem === 'explicita' && claraPixEnabled();
}

const providerMode = () => getSettingDaUnidade('clara_pix_homologation_provider','simulated') === 'asaas_sandbox' ? 'asaas_sandbox' : 'simulated';
const fail = (message, statusCode = 409) => { throw Object.assign(new Error(message), { statusCode }); };
const money = cents => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const nowISO = () => new Date().toISOString();
function intentFor(orderId) {
  return db.prepare('SELECT * FROM clara_pix_intents WHERE order_id=?').get(orderId);
}
function view(intent) {
  if (!intent) return null;
  const result = { provider: intent.provider, reference: intent.reference, status: intent.status, amountCents: intent.amount_cents, confirmedAt: intent.confirmed_at, deadlineHours: intent.deadline_hours };
  if (intent.provider === 'asaas_sandbox') Object.assign(result, {
    providerStatus: intent.provider_status || 'NOT_CREATED', providerPaymentId: intent.provider_payment_id,
    createAttempted: Boolean(intent.provider_create_attempted_at), confirmAttempted: Boolean(intent.provider_confirm_attempted_at),
    configured: providerMode() === 'asaas_sandbox' && Boolean(asaasSandboxConfig())
  });
  return result;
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

function assertIntentOriginal(intent) {
  const data = originalOrder(intent.order_id);
  if (data.entry.id !== intent.entry_id || data.total !== intent.total_cents || data.deposit !== intent.amount_cents) fail('Condições do pedido divergentes; revisão humana necessária.');
  if (db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND created_at>=? AND json_extract(meta_json,'$.claraCancellationReview')=1").get(data.order.contact_id, intent.created_at)) fail('Cancelamento em revisão humana.');
  return data;
}

export function createClaraPixIntent(orderId, deadlineHours, now) {
  if (!claraPixEnabled()) return null;
  const existing = intentFor(orderId);
  if (existing) return view(existing);
  const { entry, total, deposit } = originalOrder(orderId);
  if (!Number.isSafeInteger(deadlineHours) || deadlineHours <= 0) fail('Prazo não confirmado.');
  const provider = providerMode();
  const reference = uid(provider === 'asaas_sandbox' ? 'pixasaas' : 'pixsim');
  db.prepare('INSERT INTO clara_pix_intents(order_id,entry_id,reference,amount_cents,total_cents,deadline_hours,created_at,provider) VALUES (?,?,?,?,?,?,?,?)')
    .run(orderId, entry.id, reference, deposit, total, deadlineHours, now, provider);
  return view(intentFor(orderId));
}

export function readClaraPixIntent(orderId) {
  return claraPixEnabled() ? view(intentFor(orderId)) : null;
}

export function claraPixRequestText(orderId) {
  const intent = readClaraPixIntent(orderId);
  if (!intent) return '';
  if (intent.provider === 'asaas_sandbox') return '[TESTE] Sinal Pix de ' + money(intent.amountCents) + ' aguardando geração da cobrança no Asaas Sandbox. Referência ' + intent.reference + '. Não transfira dinheiro real.';
  return '[TESTE] Cobrança Pix simulada do sinal: ' + money(intent.amountCents) + '. Referência ' + intent.reference + '. Não transfira dinheiro real.';
}

function settleIntent(event, actor) {
  if (!claraPixEnabled() || providerMode() !== event.provider) fail('Pix de homologação desativado ou modo divergente.', 403);
  db.exec('BEGIN IMMEDIATE');
  try {
    const intent = db.prepare('SELECT * FROM clara_pix_intents WHERE reference=?').get(event.reference);
    if (!intent) fail('Cobrança não encontrada.', 404);
    if (intent.provider !== event.provider) fail('Provedor de pagamento divergente.');
    if (!Number.isSafeInteger(event.amountCents) || event.amountCents !== intent.amount_cents) fail('Valor divergente da cobrança.');
    if (intent.status === 'confirmed') {
      if (intent.payment_reference !== event.paymentReference) fail('Referência de pagamento divergente.');
      db.exec('COMMIT');
      return view(intent);
    }
    const { order, entry, total, deposit } = assertIntentOriginal(intent);
    const now = nowISO();
    const source = event.provider === 'asaas_sandbox' ? 'Asaas Sandbox' : 'Pix simulado';
    registerEntryPayment(entry.id, { amount_cents: deposit, method: 'pix', paid_at: now, note: '[TESTE] ' + source + ': ' + event.paymentReference, actor: 'clara-pix-' + event.provider + ':' + actor });
    db.prepare("UPDATE clara_pix_intents SET status='confirmed',confirmed_at=?,payment_reference=?,confirmed_by=? WHERE order_id=?")
      .run(now, event.paymentReference, actor, order.id);
    const notice = criarAviso({ chave: 'clara-pix-sinal:' + order.id, tipo: 'sinal_recebido', titulo: '[TESTE] Sinal recebido',
      texto: 'Pedido #' + order.id + ': sinal de 50% confirmado. Pagamento liberado para produção; respeite a aprovação da arte. Prazo mínimo: ' + intent.deadline_hours + 'h a partir do sinal.',
      clienteId: order.contact_id, responsavelId: order.responsible_id, somenteInterno: true });
    if (!notice) fail('Aviso de recebimento divergente.');
    db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'ai','Clara',?,?,?)")
      .run(uid('msg'), order.contact_id, '[TESTE] Sinal Pix de ' + money(deposit) + ' confirmado ' + (event.provider === 'asaas_sandbox' ? 'no Asaas Sandbox' : 'na simulação') + '. Restam ' + money(total - deposit) + '. O prazo mínimo de ' + intent.deadline_hours + 'h começa no recebimento do sinal.',
        JSON.stringify({ simulated: true, claraHomologationReply: true, claraPixConfirmation: true, orderId: order.id, reference: intent.reference, provider: event.provider }), now);
    db.prepare('UPDATE contacts SET last_message_at=? WHERE id=?').run(now, order.contact_id);
    const result = view(intentFor(order.id));
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function applyVerifiedClaraPixConfirmation(event, actor) {
  if (!claraPixEnabled()) fail('Pix de homologação desativado.', 403);
  if (event?.provider !== 'simulated' || event.status !== 'confirmed' || event.currency !== 'BRL' ||
      typeof event.reference !== 'string' || event.paymentReference !== 'simulated:' + event.reference) fail('Confirmação simulada inválida.');
  const intent = db.prepare('SELECT provider FROM clara_pix_intents WHERE reference=?').get(event.reference);
  if (intent && intent.provider !== 'simulated') fail('Cobrança não pertence ao simulador local.');
  return settleIntent(event, actor);
}

export function confirmClaraPixSimulation(orderId, actor) {
  if (!claraPixEnabled()) fail('Pix de homologação desativado.', 403);
  const intent = intentFor(orderId);
  if (!intent) fail('Cobrança não encontrada.', 404);
  if (intent.provider !== 'simulated') fail('Cobrança não pertence ao simulador local.');
  return applyVerifiedClaraPixConfirmation({ provider: 'simulated', reference: intent.reference,
    paymentReference: 'simulated:' + intent.reference, currency: 'BRL', status: 'confirmed', amountCents: intent.amount_cents }, actor);
}

function requireSandbox(orderId) {
  const config = asaasSandboxConfig();
  if (!claraPixEnabled() || providerMode() !== 'asaas_sandbox' || !config) fail('Asaas Sandbox não configurado ou desativado.', 403);
  const intent = intentFor(orderId);
  if (!intent) fail('Cobrança não encontrada.', 404);
  if (intent.provider !== 'asaas_sandbox') fail('Cobrança não pertence ao Asaas Sandbox.');
  if (intent.provider_customer && intent.provider_customer !== config.customerId) fail('Cliente Sandbox divergente.');
  return { intent, config };
}

function markAsaasReview(orderId) {
  if (!claraPixEnabled() || providerMode() !== 'asaas_sandbox') return;
  const intent = intentFor(orderId);
  if (!intent || intent.provider !== 'asaas_sandbox' || intent.status !== 'pending') return;
  db.prepare("UPDATE clara_pix_intents SET provider_status='REVIEW',last_checked_at=? WHERE order_id=? AND status='pending'").run(nowISO(),orderId);
  const order = db.prepare('SELECT contact_id,responsible_id FROM orders WHERE id=?').get(orderId);
  if (order) criarAviso({ chave: 'clara-asaas-review:' + orderId, tipo: 'sinal_revisao', titulo: '[TESTE] Pix Sandbox requer revisão', texto: 'Pedido #' + orderId + ': cobrança ou pagamento precisa de conferência humana. Nenhuma nova baixa automática foi registrada.', clienteId: order.contact_id, responsavelId: order.responsible_id, somenteInterno: true });
}

const sandboxPending = new Set(['PENDING','OVERDUE','CONFIRMED']);

function acceptSandboxPayment(orderId, payment, actor) {
  const { intent, config } = requireSandbox(orderId);
  if (intent.status === 'confirmed') return view(intent);
  const checked = checkedSandboxPayment(payment, intent, config);
  db.prepare('UPDATE clara_pix_intents SET provider_payment_id=?,provider_status=?,last_checked_at=? WHERE order_id=? AND status=?')
    .run(checked.id, sandboxPending.has(checked.status) || checked.status === 'RECEIVED' ? checked.status : 'REVIEW', nowISO(), orderId, 'pending');
  if (checked.status === 'RECEIVED') return settleIntent({ provider: 'asaas_sandbox', reference: intent.reference, paymentReference: 'asaas_sandbox:' + checked.id, amountCents: intent.amount_cents }, actor);
  if (!sandboxPending.has(checked.status)) fail('Status do Asaas Sandbox exige revisão humana.');
  return view(intentFor(orderId));
}

export async function syncClaraAsaasSandbox(orderId, actor, { allowCreate = true } = {}) {
  let { intent, config } = requireSandbox(orderId);
  if (intent.status === 'confirmed') return view(intent);
  if (intent.provider_status === 'REVIEW') fail('Cobrança em revisão humana.');
  try {
    let payment;
    if (intent.provider_payment_id) {
      payment = await getSandboxPayment(config, intent.provider_payment_id);
    } else if (intent.provider_create_attempted_at) {
      payment = await findSandboxPayment(config, intent);
      if (!payment) fail('Criação anterior inconclusiva; cobrança ainda não localizada. Consulte novamente sem criar outra.');
    } else {
      if (!allowCreate) return view(intent);
      assertIntentOriginal(intent);
      await verifySandboxCustomer(config);
      ({ intent, config } = requireSandbox(orderId));
      if (intent.status === 'confirmed') return view(intent);
      assertIntentOriginal(intent);
      const claimed = db.prepare("UPDATE clara_pix_intents SET provider_customer=?,provider_create_attempted_at=?,provider_status='CREATING' WHERE order_id=? AND status='pending' AND provider_create_attempted_at IS NULL")
        .run(config.customerId, nowISO(), orderId).changes;
      if (!claimed) fail('Criação em andamento ou já iniciada. Consulte a cobrança.');
      payment = await createSandboxPayment(config, intent, localDate());
    }
    return acceptSandboxPayment(orderId, payment, actor);
  } catch (error) {
    const current = intentFor(orderId);
    if (current?.provider === 'asaas_sandbox' && current.status === 'pending' && claraPixEnabled() && providerMode() === 'asaas_sandbox') {
      if (current.provider_payment_id && !error.temporary) markAsaasReview(orderId);
      else if (current.provider_create_attempted_at) db.prepare("UPDATE clara_pix_intents SET provider_status=?,last_checked_at=? WHERE order_id=? AND status='pending'")
        .run(current.provider_payment_id ? 'UNAVAILABLE' : 'RECOVERY',nowISO(),orderId);
    }
    throw error;
  }
}

export async function readClaraAsaasSandboxQr(orderId,actor) {
  const before = requireSandbox(orderId);
  if (before.intent.status !== 'pending' || before.intent.provider_status !== 'PENDING' ||
      !before.intent.provider_payment_id || before.intent.provider_confirm_attempted_at) fail('Gere uma cobrança pendente no Asaas Sandbox antes de consultar o QR.');
  assertIntentOriginal(before.intent);
  const fresh = await syncClaraAsaasSandbox(orderId,actor,{allowCreate:false});
  if (fresh.status !== 'pending' || fresh.providerStatus !== 'PENDING') fail('Cobrança Sandbox não está pendente para QR.');
  const current = requireSandbox(orderId);
  assertIntentOriginal(current.intent);
  if(current.intent.provider_confirm_attempted_at || current.intent.provider_payment_id !== before.intent.provider_payment_id) fail('Cobrança Sandbox alterada; consulte novamente.');
  const pixQr = await getSandboxPixQr(current.config,current.intent.provider_payment_id);
  const after = requireSandbox(orderId);
  if(after.intent.status !== 'pending' || after.intent.provider_status !== 'PENDING' || after.intent.provider_confirm_attempted_at ||
      after.intent.provider_payment_id !== current.intent.provider_payment_id || after.config.customerId !== current.config.customerId) fail('Cobrança Sandbox alterada; consulte novamente.');
  assertIntentOriginal(after.intent);
  return {claraPix:view(after.intent),pixQr};
}

export async function confirmClaraAsaasSandboxTest(orderId, actor) {
  const { intent } = requireSandbox(orderId);
  if (intent.status === 'confirmed') return view(intent);
  if (!intent.provider_payment_id || intent.provider_status === 'REVIEW') fail('Gere e confira a cobrança Sandbox antes de confirmar.');
  const fresh = await syncClaraAsaasSandbox(orderId, actor, { allowCreate: false });
  if (fresh.status === 'confirmed') return fresh;
  if (fresh.providerStatus !== 'PENDING') fail('A cobrança não está pendente para confirmação de teste.');
  const { intent: current, config } = requireSandbox(orderId);
  assertIntentOriginal(current);
  if (!db.prepare("UPDATE clara_pix_intents SET provider_confirm_attempted_at=? WHERE order_id=? AND provider_confirm_attempted_at IS NULL AND status='pending'").run(nowISO(),orderId).changes) fail('Confirmação de teste já iniciada; apenas consulte o pagamento.');
  await confirmSandboxPayment(config, current.provider_payment_id);
  return syncClaraAsaasSandbox(orderId, actor, { allowCreate: false });
}

export async function pollClaraAsaasSandbox() {
  if (!claraPixEnabled() || providerMode() !== 'asaas_sandbox' || !asaasSandboxConfig()) return;
  const rows = db.prepare("SELECT order_id FROM clara_pix_intents WHERE provider='asaas_sandbox' AND status='pending' AND provider_payment_id IS NOT NULL AND provider_status IN ('PENDING','OVERDUE','CONFIRMED','RECEIVED','UNAVAILABLE') ORDER BY COALESCE(last_checked_at,created_at) LIMIT 3").all();
  for (const {order_id} of rows) {
    if (!claraPixEnabled() || providerMode() !== 'asaas_sandbox') return;
    db.prepare('UPDATE clara_pix_intents SET last_checked_at=? WHERE order_id=?').run(nowISO(),order_id);
    try { await syncClaraAsaasSandbox(order_id,'sandbox-poll',{allowCreate:false}); } catch {}
  }
}

