const BASE = 'https://api-sandbox.asaas.com/v3';
const validId = (id, prefix) => typeof id === 'string' && id.startsWith(prefix) && /^[\w-]+$/.test(id) && id.length < 100;
const fail = (message, statusCode = 409, temporary = false) => { throw Object.assign(new Error(message), { statusCode, temporary }); };
const validConfig = (config) => typeof config?.token === 'string' && config.token.startsWith('$aact_hmlg_') && config.token.length > '$aact_hmlg_'.length && !/\s/.test(config.token) && validId(config.customerId,'cus_');

export function asaasSandboxConfig() {
  const token = process.env.ZAPFLOW_CLARA_ASAAS_SANDBOX_TOKEN;
  const customerId = process.env.ZAPFLOW_CLARA_ASAAS_SANDBOX_CUSTOMER_ID;
  if (!validConfig({token,customerId})) return null;
  return { token, customerId };
}

async function request(config, suffix, method = 'GET', body) {
  if (!validConfig(config)) fail('Apenas credenciais de Sandbox são aceitas.', 403);
  try {
    const response = await fetch(BASE + suffix, {
      method,
      headers: { 'access_token': config.token, 'User-Agent': 'ZapFlow-Clara-Sandbox/1.0', Accept: 'application/json', 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) fail('Resposta indisponível do Asaas Sandbox (HTTP ' + response.status + '). Consulte a cobrança antes de repetir.', 409, true);
    return await response.json();
  } catch (error) {
    if (error.statusCode) throw error;
    fail('Conexão ou resposta do Asaas Sandbox inconclusiva. Consulte a cobrança; não repita a criação.', 409, true);
  }
}

export async function verifySandboxCustomer(config) {
  const customer = await request(config, '/customers/' + encodeURIComponent(config.customerId));
  if (!customer || customer.id !== config.customerId || customer.externalReference !== 'zapflow-clara-test' ||
      customer.notificationDisabled !== true || customer.email || customer.phone || customer.mobilePhone || customer.additionalEmails) {
    fail('Use um cliente fictício do Sandbox com referência zapflow-clara-test, sem email/telefone e notificações desativadas.');
  }
}

export async function createSandboxPayment(config, intent, dueDate) {
  return request(config, '/payments', 'POST', {
    customer: config.customerId,
    billingType: 'PIX',
    value: intent.amount_cents / 100,
    dueDate,
    description: 'ZapFlow Clara — sinal fictício de homologação',
    externalReference: intent.reference,
  });
}

export async function findSandboxPayment(config, intent) {
  const query = new URLSearchParams({ customer: config.customerId, externalReference: intent.reference, limit: '2' });
  const result = await request(config, '/payments?' + query.toString());
  if (!Array.isArray(result?.data) || result.hasMore !== false || result.data.length > 1 || (result.totalCount != null && result.totalCount !== result.data.length)) fail('Busca de cobrança inconclusiva; revisão humana necessária.');
  return result.data[0] || null;
}

export async function getSandboxPayment(config, paymentId) {
  if (!validId(paymentId, 'pay_')) fail('Identificador de cobrança inválido.');
  return request(config, '/payments/' + encodeURIComponent(paymentId));
}

export async function confirmSandboxPayment(config, paymentId) {
  if (!validId(paymentId, 'pay_')) fail('Identificador de cobrança inválido.');
  await request(config, '/sandbox/payment/' + encodeURIComponent(paymentId) + '/confirm', 'POST');
}

export function checkedSandboxPayment(payment, intent, config) {
  const exactCents = value => typeof value === 'number' && Number.isFinite(value) &&
    Number.isSafeInteger(Math.round(value * 100)) && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001 ? Math.round(value * 100) : null;
  if (!payment || !validId(payment.id, 'pay_') || (intent.provider_payment_id && payment.id !== intent.provider_payment_id) ||
      payment.customer !== config.customerId || payment.externalReference !== intent.reference || payment.billingType !== 'PIX' ||
      exactCents(payment.value) !== intent.amount_cents || (payment.originalValue != null && exactCents(payment.originalValue) !== intent.amount_cents) ||
      (payment.currency != null && payment.currency !== 'BRL') || payment.deleted !== false ||
      (payment.discount?.value != null && payment.discount.value !== 0) || typeof payment.status !== 'string') {
    fail('Pagamento retornado pelo Sandbox diverge da cobrança local; revisão humana necessária.');
  }
  return { id: payment.id, status: payment.status };
}

