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

function validSandboxDocument(value) {
  if (typeof value !== 'string' || !/^[\d./-]+$/.test(value)) return false;
  const digits = value.replace(/\D/g,'');
  if (!/^(\d{11}|\d{14})$/.test(digits) || /^(\d)\1+$/.test(digits)) return false;
  const n = [...digits].map(Number);
  const base = n.slice(0,-2);
  const check = (values,weights) => {
    const r = values.reduce((sum,d,i)=>sum+d*weights[i],0)%11;
    return r < 2 ? 0 : 11-r;
  };
  const w = digits.length===11 ? [10,9,8,7,6,5,4,3,2] : [5,4,3,2,9,8,7,6,5,4,3,2];
  const first = check(base,w);
  const second = check([...base,first], [digits.length===11 ? 11 : 6,...w]);
  return n.at(-2)===first && n.at(-1)===second;
}

export async function verifySandboxCustomer(config) {
  const customer = await request(config, '/customers/' + encodeURIComponent(config.customerId));
  if (!customer || customer.id !== config.customerId || customer.externalReference !== 'zapflow-clara-test' ||
      customer.notificationDisabled !== true || customer.email || customer.phone || customer.mobilePhone || customer.additionalEmails) {
    fail('Use um cliente fictício do Sandbox com referência zapflow-clara-test, sem email/telefone e notificações desativadas.');
  }
  if (!validSandboxDocument(customer.cpfCnpj)) fail('Complete o CPF ou CNPJ de teste no cliente fictício do Asaas Sandbox antes de gerar a cobrança.');
}

export async function createSandboxPayment(config, intent, dueDate) {
  return request(config, '/payments', 'POST', {
    customer: config.customerId,
    billingType: intent.billing_type,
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

export async function getSandboxPixQr(config,paymentId) {
  if (!validId(paymentId,'pay_')) fail('Identificador de cobrança inválido.');
  const qr = await request(config, '/payments/' + encodeURIComponent(paymentId) + '/pixQrCode');
  const {encodedImage,payload,expirationDate} = qr || {};
  if (typeof encodedImage !== 'string' || encodedImage.length > 700000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encodedImage) ||
      typeof payload !== 'string' || payload.length > 2048 || !/^000201[\x20-\x7e]+6304[0-9a-fA-F]{4}$/.test(payload) ||
      typeof expirationDate !== 'string' || !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})?$/.test(expirationDate)) fail('QR Pix Sandbox inválido; consulte a cobrança.');
  const png = Buffer.from(encodedImage,'base64');
  if (png.toString('base64') !== encodedImage || png.length < 24 ||
      !png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || png.toString('ascii',12,16)!=='IHDR' ||
      png.readUInt32BE(16)<1 || png.readUInt32BE(16)>2048 || png.readUInt32BE(20)<1 || png.readUInt32BE(20)>2048) fail('Imagem QR Pix Sandbox inválida.');
  let crc=0xffff;
  for (const c of payload.slice(0,-4)) {
    crc^=c.charCodeAt(0)<<8;
    for(let i=0;i<8;i++) crc=((crc&0x8000)?(crc<<1)^0x1021:crc<<1)&0xffff;
  }
  if(crc!==Number.parseInt(payload.slice(-4),16)) fail('Código Pix Sandbox inválido.');
  const iso=expirationDate.replace(' ','T');
  const expiry=new Date(/[+-]\d{2}:\d{2}$|Z$/.test(iso)?iso:iso+'-03:00');
  if(!Number.isFinite(expiry.getTime())||expiry.getTime()<=Date.now()) fail('QR Pix Sandbox expirado; consulte a cobrança.');
  return {encodedImage,payload,expiresAt:expiry.toISOString()};
}

export async function confirmSandboxPayment(config, paymentId) {
  if (!validId(paymentId, 'pay_')) fail('Identificador de cobrança inválido.');
  await request(config, '/sandbox/payment/' + encodeURIComponent(paymentId) + '/confirm', 'POST');
}

export function checkedSandboxPayment(payment, intent, config) {
  const exactCents = value => typeof value === 'number' && Number.isFinite(value) &&
    Number.isSafeInteger(Math.round(value * 100)) && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001 ? Math.round(value * 100) : null;
  if (!payment || !validId(payment.id, 'pay_') || (intent.provider_payment_id && payment.id !== intent.provider_payment_id) ||
      payment.customer !== config.customerId || payment.externalReference !== intent.reference || payment.billingType !== intent.billing_type ||
      exactCents(payment.value) !== intent.amount_cents || (payment.originalValue != null && exactCents(payment.originalValue) !== intent.amount_cents) ||
      (payment.currency != null && payment.currency !== 'BRL') || payment.deleted !== false ||
      (payment.discount?.value != null && payment.discount.value !== 0) || typeof payment.status !== 'string') {
    fail('Pagamento retornado pelo Sandbox diverge da cobrança local; revisão humana necessária.');
  }
  if (intent.billing_type === 'CREDIT_CARD' && payment.installment != null) fail('Parcelamento não autorizado no Sandbox.');
  const checkoutUrl = intent.billing_type === 'CREDIT_CARD' && payment.status === 'PENDING' ? sandboxCheckoutUrl(payment.invoiceUrl) : null;
  let netCents = null;
  if (intent.billing_type === 'CREDIT_CARD' && payment.status === 'RECEIVED') {
    netCents = exactCents(payment.netValue);
    if (netCents === null || netCents <= 0 || netCents > intent.amount_cents || payment.anticipated === true ||
        (payment.split != null && (!Array.isArray(payment.split) || payment.split.length > 0))) fail('Valor líquido ou repasse do cartão divergente; revisão humana necessária.');
  }
  return { id: payment.id, status: payment.status, checkoutUrl, netCents };
}


function sandboxCheckoutUrl(value) {
  if (typeof value !== 'string' || value.length > 512 || !/^https:\/\/sandbox\.asaas\.com\/i\/[A-Za-z0-9_-]+$/.test(value)) fail('Link de pagamento Sandbox inválido; revisão humana necessária.');
  return value;
}
