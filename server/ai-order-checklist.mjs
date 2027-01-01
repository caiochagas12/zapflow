const normalize = (value) => String(value || '').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^\p{Letter}\p{Number}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

export function pickupAddressInquiry(raw) {
  const text = normalize(raw);
  const match = text.match(/^(?:(retirar na loja|retirada na loja|vou retirar(?: na loja)?|prefiro retirar(?: na loja)?|quero retirar(?: na loja)?|vou buscar(?: na loja)?|retiro na loja) )?(?:(?:qual (?:e )?(?:o )?endereco|me (?:passa|manda|envia) (?:o )?endereco|pode (?:me )?(?:passar|mandar|enviar) (?:o )?endereco)(?: de voces| da loja| para retirada| pra retirada| de retirada)?|onde (?:fica a loja|voces ficam|posso retirar|posso buscar))(?: por favor)?$/);
  return match ? {pickup: Boolean(match[1])} : null;
}

const PRODUCT_WORDS = new Set(['personalizada', 'personalizado', 'personalizadas', 'personalizados', 'customizada', 'customizado', 'unidade', 'unidades', 'com', 'para', 'de', 'da', 'do', 'folha', 'folhas']);
const FIELD_PROMPTS = {
  quantidade: 'Qual quantidade você precisa?',
  arte: 'Pode nos enviar a arte quando desejar.',
  pagamento: 'Qual forma de pagamento você prefere?',
  especificacoes: 'Quais detalhes você quer definir para esse produto?',
};

const pluralFor = token => token.endsWith('s') ? token : token.endsWith('al') ? token.slice(0, -2) + 'ais' : token + 's';

function aliasesFor(product) {
  const tokens = normalize(product?.name).split(' ').filter((token) => token.length > 2 && !PRODUCT_WORDS.has(token));
  return tokens.flatMap((token) => [token, pluralFor(token)]);
}

function productMentions(text, product) {
  const words = normalize(text).split(' ');
  const productWords = normalize(product?.name).split(' ').filter((token) => token.length > 2 && !PRODUCT_WORDS.has(token));
  return productWords.length > 0 && productWords.every((token) => words.includes(token) || words.includes(pluralFor(token)));
}

export function catalogProductsMentioned(text, products = []) {
  const input = String(text || '').replace(/×/g,'x');
  const words = normalize(input).split(' ');
  const dimensions = [...input.toLowerCase().matchAll(/\b\d+\s*x\s*\d+\b|\ba\d\b/g)].map(m=>m[0].replace(/\s/g,''));
  const matchingDimensions = product => {
    const name = String(product.name || '').toLowerCase().replace(/×/g,'x').replace(/\s/g,'');
    return dimensions.every(d=>name.includes(d));
  };
  const exact = products.filter(product => productMentions(input, product) && matchingDimensions(product));
  if (exact.length) return exact;
  const candidates = products.filter(product => {
    const noun = normalize(product.name).split(' ').find(token=>token.length>2 && !PRODUCT_WORDS.has(token) && !/\d/.test(token));
    return noun && (words.includes(noun) || words.includes(pluralFor(noun))) && matchingDimensions(product);
  });
  return candidates.length===1 ? candidates : [];
}

export function unresolvedCatalogRequest(text, products = []) {
  if (catalogProductsMentioned(text,products).length) return false;
  const input=normalize(text).replace(/^(?:(?:oi|ola|bom dia|boa tarde|boa noite) )+/,'');
  const request=input.match(/^(?:eu )?(?:quero|queria|vou querer|preciso(?: de)?|gostaria(?: de)?)\s+(.+)$/)
    || input.match(/^(?:(?:voces|vcs|vc) )?(?:faz(?:em|e)?|tem|vende(?:m)?|produz(?:em|e)?|trabalha(?:m)? com)\s+(.+)$/)
    || input.match(/^(?:quanto (?:custa|custam|fica|ficam|sai|saem)|qual (?:e )?(?:o )?(?:preco|valor))\s+(.+)$/);
  if (!request) return false;
  const subject=request[1].trim();
  if (ellipticalPrice(input)) return false;
  if (/^(?:\d{1,3}(?: folhas?| unidades?)?(?: a\d)?|no pix|por pix)$/.test(subject)) return false;
  return !/^(?:saber|falar|perguntar|ajuda|atendimento|personalizar|personalizados?|personaliza(?:cao|coes)|brindes?|produtos?|servicos?|pagar|pagamento|pix|cartao|enviar|mandar|retirar|retirada|buscar|cancelar|confirmar|entender|(?:a |uma )?arte|(?:um |o )?orcamento|informacoes|informacao|um presente|entrega|prazo|pedido)\b/.test(subject);
}
const QUANTITY_WORDS = {um:1,uma:1,dois:2,duas:2,tres:3,quatro:4,cinco:5,seis:6,sete:7,oito:8,nove:9,dez:10,onze:11,doze:12,treze:13,catorze:14,quatorze:14,quinze:15,dezesseis:16,dezessete:17,dezoito:18,dezenove:19,vinte:20,trinta:30,quarenta:40,cinquenta:50,sessenta:60,setenta:70,oitenta:80,noventa:90,cem:100};
const HUNDREDS = {cento:100,duzentos:200,duzentas:200,trezentos:300,trezentas:300,quatrocentos:400,quatrocentas:400,quinhentos:500,quinhentas:500,seiscentos:600,seiscentas:600,setecentos:700,setecentas:700,oitocentos:800,oitocentas:800,novecentos:900,novecentas:900};
const NUMBER_WORD = '(?:'+[...Object.keys(QUANTITY_WORDS), ...Object.keys(HUNDREDS), 'mil', 'milhao', 'milhoes'].join('|')+')';
const WRITTEN_QUANTITY = NUMBER_WORD+'(?: e '+NUMBER_WORD+')*';

export function parseShortQuantity(value) {
  const text=String(value || '').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[.!?]/g,'').trim();
  if (/^[1-9]\d{0,2}$/.test(text)) return Number(text);
  const number = QUANTITY_WORDS[text];
  return Number.isInteger(number) ? number : null;
}

function parseWrittenQuantity(text) {
  const [first,...rest] = text.split(' e ');
  const simple = QUANTITY_WORDS[first];
  if (!rest.length) return simple ?? (first === 'cento' ? null : HUNDREDS[first] ?? null);
  if (rest.length > 2) return null;
  if (HUNDREDS[first]) {
    const remainder = parseWrittenQuantity(rest.join(' e '));
    return remainder > 0 && remainder < 100 ? HUNDREDS[first] + remainder : null;
  }
  const unit = QUANTITY_WORDS[rest[0]];
  if (rest.length === 1 && simple >= 20 && simple <= 90 && unit >= 1 && unit <= 9) return simple + unit;
  return null;
}

export function quantityForProduct(customerMessages, product, {includeSpelledUnit = false, strictExplicit = false} = {}) {
  const aliases = aliasesFor(product).filter(alias => !/\d/.test(alias)).map((alias) => alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!aliases.length) return null;
  const aliasesPattern = aliases.length ? `(?:${aliases.join('|')})` : '';
  for (const message of [...customerMessages].reverse()) {
    const raw=String(typeof message === 'object' ? message?.body ?? '' : message);
    const body=normalize(raw);
    const unpunctuated=raw.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
    const malformed=new RegExp('(?:^|\\s)(?:[+\\-−]\\s*\\d+|\\d+[.,]\\d+)\\s*(?:(?:unidades?|folhas?)\\s+(?:(?:de|do)\\s+)?|de\\s+)?'+aliasesPattern+'\\b','i');
    if(malformed.test(unpunctuated))return 0;
    const match = body.match(new RegExp(`\\b(${strictExplicit ? '\\d+' : '\\d{1,3}'})\\s*(?:(?:unidades?|folhas?)\\s+(?:(?:de|do)\\s+)?(?:produto\\s+)?(?:folhas?\\s+de\\s+)?|de\\s+)?${aliasesPattern}\\b`, 'i'));
    if (match) return Number(match[1]);
    const written = body.match(new RegExp(`\\b(${WRITTEN_QUANTITY})\\s+(?:(?:unidades?|folhas?)\\s+(?:(?:de|do)\\s+)?(?:produto\\s+)?(?:folhas?\\s+de\\s+)?|de\\s+)?${aliasesPattern}\\b`, 'i'));
    if (written) {
      const quantity = parseWrittenQuantity(written[1]);
      return quantity === 1 && !includeSpelledUnit ? null : quantity ?? (strictExplicit ? 0 : null);
    }
  }
  return null;
}

function rulesChecklist(product, serviceRules) {
  const rules = String(serviceRules || '').normalize('NFD').replace(/\p{Diacritic}/gu, '');
  const words = aliasesFor(product).filter((word) => word.length > 3);
  const heading = words.find((word) => new RegExp(`(?:^|\\b)${word}s?\\s*:\\s*checklist`, 'i').test(rules));
  const section = heading
    ? rules.match(new RegExp(`(?:^|\\b)${heading}s?\\s*:\\s*checklist\\s*:\\s*([^\\n.;]+)`, 'i'))?.[1] || ''
    : '';
  const normalized = normalize(section);
  const fields = ['quantidade', 'arte', 'pagamento', 'especificacoes'].filter((field) => {
    if (field === 'especificacoes') return /especificacao|tamanho|cor|material|modelo/.test(normalized);
    return normalized.includes(field);
  });
  // Entrega/retirada é etapa posterior. O fechamento inicial exige arte, quantidade e pagamento.
  return fields.length ? fields : ['quantidade', 'arte', 'pagamento'];
}

const CARD_FACT = 'cart(?:ao|oes)(?: de (?:credito(?: e debito)?|debito))?';
const CARD_METHOD = '(?:' + CARD_FACT + '|credito|debito)';
const CARD_ASK = '(?:(?:(?:voces?|vc|vcs) )?(?:aceita(?:m)?|recebe(?:m)?|trabalha(?:m)? com|posso pagar (?:com|no)|pode pagar (?:com|no)) (?:pagamento (?:com|no|por) )?(?:o |um )?' + CARD_METHOD + '|' + CARD_METHOD + ' (?:e|sao) aceit[oa]s?)';
const CARD_INQUIRY = new RegExp('\\b' + CARD_ASK + '\\b');
const CARD_ONLY = new RegExp('^(?:(?:e|tambem) )?(?:(?:eu )?(?:queria|gostaria)(?: de)? saber se )?' + CARD_ASK + '(?: tambem)?$');
const CARD_BARE = new RegExp('^' + CARD_METHOD + '$');

function isCardAcceptanceQuestion(value) {
  const text = normalize(value);
  return CARD_INQUIRY.test(text) || (String(value || '').includes('?') && CARD_BARE.test(text));
}

function asksCatalogPrice(text) {
  return /\bquanto\s+(?:fica|ficam|custa|custam|sai|saem|da|dao)\b|\b(?:fica|ficam|custa|custam|sai|saem|da|dao)\s+quanto\b|\b(?:qual|quais)\s+(?:e\s+|fica\s+)?(?:o\s+)?(?:preco|valor|total)\b|\b(?:me\s+passa|me\s+diz|me\s+fala|manda)\s+(?:o\s+)?(?:preco|valor|total)\b/.test(text);
}

export function paymentSelectionFromText(raw) {
  const original = String(typeof raw === 'object' ? raw?.body : raw || '');
  const text = normalize(original);
  const methods = [
    [/\bpix\b/, 'PIX'],
    [/\b(?:cartao|debito|credito)\b/, 'cartão'],
    [/\bdinheiro\b/, 'dinheiro'],
    [/\btransferencia\b/, 'transferência'],
  ].filter(([pattern])=>pattern.test(text));
  if (!methods.length) return undefined;
  if (/\b(?:nao (?:quero|vou|prefiro|pretendo|posso|sei|decidi|escolhi|defini)|ainda (?:nao|vou decidir)|talvez|vou (?:pensar|decidir))\b/.test(text)) return null;
  if (original.includes('?') || isCardAcceptanceQuestion(original) || asksCatalogPrice(text)) return undefined;
  if (methods.length !== 1) return null;
  const explicit = /^(?:(?:eu )?(?:(?:prefiro|quero|vou(?: querer)?) (?:pagar |fazer )?|(?:pago|pagarei|escolho|opto) |pode ser |(?:o )?pagamento (?:vai ser|sera|e) ))?(?:(?:no|na|por|via|com|em|pelo|pela) )?(?:o |a )?(?:pix|cartao(?: de (?:credito|debito))?|credito|debito|dinheiro|transferencia)(?: mesmo)?(?: por favor)?$/.test(text);
  const directPixRequest = /^(?:(?:ta bom|ok|certo|beleza|perfeito) )?me (?:manda|envia|passa) (?:o )?pix(?: por favor)?$/.test(text);
  return explicit || directPixRequest ? methods[0][1] : undefined;
}

export function paymentChoiceFromText(raw) {
  return paymentSelectionFromText(raw) ?? null;
}

function paymentMethodFromTexts(texts) {
  for (const raw of [...texts].reverse()) {
    const choice = paymentSelectionFromText(raw);
    if (choice !== undefined) return choice;
  }
  return null;
}

export function knownCardAcceptanceReply(currentText, companyProfile = {}) {
  const query = normalize(currentText);
  if (!CARD_ONLY.test(query) && !(String(currentText || '').includes('?') && CARD_BARE.test(query))) return '';
  const unknown = 'Não tenho essa informação confirmada.';
  const related = String(companyProfile?.serviceRules || '').split(/[.!?;\n]+/).map(normalize).filter(rule => /\b(?:cartao|cartoes|credito|debito)\b/.test(rule));
  const facts = related.map(rule => {
    const active = rule.match(new RegExp('^(nao )?aceita(?:mos|m)? (' + CARD_FACT + ')$'));
    if (active) return { accepted: !active[1], method: active[2].replace(/^cartoes/, 'cartao') };
    const mixed = rule.match(new RegExp('^aceita(?:mos|m)? (?:pix(?: e)? (' + CARD_FACT + ')|(' + CARD_FACT + ') e pix)$'));
    if (mixed) return { accepted: true, method: (mixed[1] || mixed[2]).replace(/^cartoes/, 'cartao') };
    const passive = rule.match(new RegExp('^(' + CARD_FACT + ') (nao )?(?:e|sao) aceit[oa]s?$'));
    return passive ? { accepted: !passive[2], method: passive[1].replace(/^cartoes/, 'cartao') } : null;
  });
  if (!facts.length || facts.some(fact => !fact || fact.accepted !== facts[0]?.accepted || fact.method !== facts[0]?.method)) return unknown;
  const { accepted, method } = facts[0];
  const requested = query.match(/\b(credito(?: e debito)?|debito)\b/)?.[1];
  if (requested && !(accepted === false && method === 'cartao') && !requested.split(' e ').every(kind => method.includes(kind))) return unknown;
  const label = { cartao: 'cartão', 'cartao de credito': 'cartão de crédito', 'cartao de debito': 'cartão de débito', 'cartao de credito e debito': 'cartão de crédito e débito' }[method];
  return accepted ? `Sim, aceitamos ${label}.` : `Não aceitamos ${label}.`;
}

export function knownPixAcceptanceReply(currentText,companyProfile={}) {
  const query=normalize(currentText);
  if(!/^(?:(?:voces|vcs|vc) )?(?:aceita(?:m)?|recebe(?:m)?|posso pagar (?:com|no)|pode pagar (?:com|no)) (?:pagamento (?:com|no|por) )?pix$/.test(query))return '';
  const related=String(companyProfile?.serviceRules||'').split(/[.!?;\n]+/).map(normalize)
    .filter(rule=>/\bpix\b/.test(rule)&&/\b(?:aceita\w*|recebe\w*|aceit[oa]s?)\b/.test(rule));
  const facts=related.map(rule=>{
    if(/^nao aceita(?:mos|m)? pix$/.test(rule))return false;
    if(new RegExp('^aceita(?:mos|m)? (?:pix(?: e '+CARD_FACT+')?|'+CARD_FACT+' e pix)$').test(rule))return true;
    if(/^pix (?:e|sao) aceit[oa]s?$/.test(rule))return true;
    if(/^pix nao (?:e|sao) aceit[oa]s?$/.test(rule))return false;
    return null;
  });
  if(!facts.length||facts.some(f=>f===null||f!==facts[0]))return null;
  return facts[0]?'Sim, aceitamos Pix.':'Não aceitamos Pix.';
}

// A design request is intake for human review, never an artwork approval.
export function customerRequestsDesignBrief(texts) {
  return texts.some(message => {
    const raw = String(typeof message === 'object' ? message?.body || '' : message || '');
    const value = normalize(raw);
    return !raw.includes('?') && !/\b(?:nao|sem)\b.{0,40}\b(?:desenh\w*|cri\w*|faz\w*)\b/.test(value)
      && /\b(?:quero|preciso|gostaria|queria)\b.{0,40}\b(?:desenh\w*|cri\w*|faz\w*)\b.{0,160}\b(?:arte|desenho|estampa|ilustracao|logo|flor|imagem)\b/.test(value);
  });
}

function customerHasArt(texts, hasImage) {
  return Boolean(hasImage || texts.some((message) => typeof message === 'object' && message?.hasImage));
}

export function configuredPixDiscount(profile) {
  const percent = Number(profile?.pixDiscountPercent ?? profile?.pix_discount_percent);
  if (Number.isFinite(percent) && percent > 0 && percent <= 100) return { type: 'percent', value: percent };
  const fixed = Number(profile?.pixDiscountAmount ?? profile?.pix_discount_amount);
  if (Number.isFinite(fixed) && fixed > 0) return { type: 'fixed', value: Math.round(fixed * 100) };
  const rules = String(profile?.serviceRules || '').normalize('NFD').replace(/\p{Diacritic}/gu, '');
  const line = rules.split(/[\n.;]+/).find((part) => /pix/i.test(part) && /desconto/i.test(part));
  if (!line) return null;
  const percentMatch = line.match(/(\d{1,2}(?:[,.]\d+)?)\s*%/);
  if (percentMatch) {
    const configuredPercent = Number(percentMatch[1].replace(',', '.'));
    if (configuredPercent > 0 && configuredPercent <= 100) return { type: 'percent', value: configuredPercent };
  }
  const fixedMatch = line.match(/r\$\s*(\d+(?:[,.]\d{1,2})?)/i);
  if (fixedMatch) {
    const amount = Number(fixedMatch[1].replace(',', '.'));
    if (amount > 0) return { type: 'fixed', value: Math.round(amount * 100) };
  }
  return null;
}

export function mugDeadlineHours(quantity, profile = {}) {
  const rules = String(profile?.serviceRules || '').normalize('NFD').replace(/\p{Diacritic}/gu, '');
  const section = rules.match(/CANECAS:[\s\S]*?(?=BLUSAS|OLINDA|$)/i)?.[0] || '';
  const matches = [...section.matchAll(/(\d+)\s*[-–—]\s*(\d+)\s*un\.\s*(\d+)h/gi)]
    .filter((m) => Number(quantity) >= Number(m[1]) && Number(quantity) <= Number(m[2]) && Number(m[3]) > 0);
  return matches.length === 1 ? Number(matches[0][3]) : null;
}
export function orderPixDiscountCents(profile, payment, subtotalCents) {
  const discount = payment === 'PIX' ? configuredPixDiscount(profile) : null;
  return discount ? Math.min(subtotalCents, discount.type === 'percent' ? Math.round(subtotalCents * discount.value / 100) : discount.value) : 0;
}

function money(cents) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100).replace(/\u00a0/g, ' ');
}

export function orderConfirmationData(products, customerTexts, profile) {
  const allText = customerTexts.map((message) => typeof message === 'object' ? message?.body : message).join(' ');
  const matches = products.filter((product) => productMentions(allText, product));
  if (!matches.length) return { text: 'Preciso confirmar o produto e o valor com a equipe antes de fechar o pedido.' };
  const payment = paymentMethodFromTexts(customerTexts);
  let totalCents = 0;
  const summary = [];
  const items = [];
  for (const product of matches) {
    const quantity = quantityForProduct(customerTexts, product);
    const activeVariants = (product.variants || []).filter((variant) => variant.active !== false);
    const normalizedTexts = normalize(allText);
    const selectedVariant = activeVariants.find((variant) => normalize(variant.name) && normalizedTexts.includes(normalize(variant.name)));
    const price = Number(selectedVariant?.price ?? product.price);
    if (!quantity || !Number.isFinite(price) || price <= 0 || (activeVariants.length > 0 && !selectedVariant)) {
      return { text: 'Preciso confirmar a variação e o preço do produto com a equipe antes de fechar o valor.' };
    }
    const unitPriceCents = Math.round(price * 100);
    totalCents += unitPriceCents * quantity;
    const variantText = selectedVariant ? ` (${selectedVariant.name})` : '';
    summary.push(`${quantity} ${quantity === 1 ? 'unidade' : 'unidades'} de ${product.name}${variantText}`);
    items.push({ product_id: product.id, variant_id: selectedVariant?.id ?? null, quantity, unit_price_cents: unitPriceCents });
  }
  const discountCents = orderPixDiscountCents(profile, payment, totalCents);
  const discountedCents = totalCents - discountCents;
  const discountText = discountCents ? ` com desconto de ${money(discountCents)} no PIX` : '';
  const depositCents = Math.ceil(discountedCents / 2);
  return { text: `Confirmando: ${summary.join(', ')}; pagamento via ${payment || 'a combinar'}. Total${discountText}: ${money(discountedCents)}. Sinal de 50%: ${money(depositCents)}. Está correto?`, items, discountCents, totalCents: discountedCents, payment };
}

function orderConfirmation(products, customerTexts, profile) {
  return orderConfirmationData(products, customerTexts, profile).text;
}

export function isConfirmationReply(text) {
  return /^(?:sim|(?:sim )?(?:confirmo|confirmado|correto|isso (?:mesmo|msm)|pode seguir|pode fazer|fechado|esta certo|pode confirmar))$/.test(normalize(text));
}

function isRejectionReply(text) {
  return /^(?:n[aã]o|est[aá] errado|corrige|precisa corrigir|muda)(?:\b|[.!\s])/i.test(String(text || '').trim());
}

export function catalogAvailabilityReply({ currentText = '', products = [] } = {}) {
  if (isCardAcceptanceQuestion(currentText)) return '';
  const normalized = normalize(currentText);
  const catalogRequest = /^(?:quais|que) (?:produtos|servicos) (?:(?:voces|vcs|vc) )?(?:fazem|faz|oferecem|vendem|tem|produzem|trabalham com)\b/.test(normalized)
    || /^(?:(?:pode|podem|poderia) )?(?:(?:me|nos) )?(?:mostrar|mostra|enviar|envia|mandar|manda|ver) (?:o |seu |um )?catalogo\b/.test(normalized);
  if (catalogRequest) {
    const names = products.filter(p => p.active !== false && p.active !== 0).map(p => String(p.name || '').trim()).filter(Boolean);
    return names.length ? 'Trabalhamos com: ' + names.join(', ') + '.' : 'Não tenho um catálogo disponível no momento.';
  }
  const inquiry = normalized.match(/\b(?:voces\s+|vcs\s+)?(?:faz(?:em|e)?|produz(?:em|e)?|trabalha(?:m)?\s+com|tem|vende(?:m)?)\s+([^?!.]+)\??$/);
  const reversed = String(currentText || '').includes('?') && normalized.match(/^(?:queria|quero|gostaria de|preciso de) (.+) (?:voces|vcs|vc) (?:fazem|faz|vendem|tem)$/);
  if (!inquiry && !reversed) return '';
  const subject = (inquiry || reversed)[1].trim();
  if (!products.length || !subject || /^(?:entrega|retirada|orcamento|pedido|pagamento|arte|prazo|impressao|personaliza(?:cao|coes)|personalizados?|brindes?|produtos?|servicos?)\b/i.test(subject)) return '';
  const subjectWords = new Set(subject.split(/\s+/));
  const knownProduct = products.some((product) => normalize(product?.name).split(' ')
    .filter((word) => word.length > 2 && !PRODUCT_WORDS.has(word) && !/\d/.test(word))
    .some((word) => subjectWords.has(word) || subjectWords.has(word.endsWith('s') ? word : `${word}s`)));
  if (knownProduct) {
    const known=catalogProductsMentioned(subject,products);
    if (!known.length || /\b(?:prazo|daqui|amanha|hoje|dias?|urgente|quanto|preco)\b/.test(subject)) return '';
    return known.some(p=>Number(p.track_stock)===1 && Number(p.available_stock??p.stock)<=0) ? 'Não temos esse produto disponível no momento.' : 'Sim, fazemos ' + known.map(p=>p.name[0].toLowerCase()+p.name.slice(1)).join(', ') + '.';
  }
  return 'Não fazemos.';
}

const ELLIPTICAL_PRICE = new RegExp('^(?:(?:ja )?tenho (?:a )?arte(?: pronta)? )?(?:e )?(?:quanto (?:fica|ficam|custa|custam|sai|saem|da|dao)|(?:fica|ficam|custa|custam|sai|saem|da|dao) quanto|qual (?:e )?(?:o )?(?:preco|valor|total))(?: (?:as |os )?(\\d{1,3}|'+WRITTEN_QUANTITY+')(?: folhas?| unidades?)?)?(?: (?:no|via|por|com) (?:pix|'+CARD_METHOD+'))?$');
const PAYMENT_COMPARISON = new RegExp('^(?:e )?(?:no|via|por|com) (?:pix|'+CARD_METHOD+')$');
const CORRECTION_PRICE = new RegExp('^(?:na verdade|corrigindo|correcao) (?:quero|vou querer|sao|serao) (\\d{1,3}|'+WRITTEN_QUANTITY+')(?: unidades?)? (?:quanto (?:fica|ficam|custa|custam|sai|saem)|(?:fica|ficam|custa|custam|sai|saem) quanto)$');
const CORRECTION_PRICE_INTENT = /^(?:na verdade|corrigindo|correcao) (?:quero|vou querer|sao|serao) .+ (?:quanto (?:fica|ficam|custa|custam|sai|saem)|(?:fica|ficam|custa|custam|sai|saem) quanto)$/;
const ellipticalPriceMatch = value => normalize(value).match(ELLIPTICAL_PRICE) || normalize(value).match(CORRECTION_PRICE);
const ellipticalPrice = value => Boolean(ellipticalPriceMatch(value));
function ellipticalQuantity(value) {
  const raw=String(value||'');
  const invalid=/(?:^|\s)(?:[+\-−]\s*\d+|\d+[.,]\d+)(?=\s|[?!.,]|$)/g;
  const checked=raw.replace(invalid,' 0');
  if(checked!==raw&&ellipticalPrice(checked))return 0;
  const match=ellipticalPriceMatch(value)?.[1];
  return match ? (/^\d+$/.test(match)?Number(match):parseWrittenQuantity(match)??0) : null;
}
function lastQuoteAnchorIndex(history, products) {
  return history.findLastIndex(value => catalogProductsMentioned(value,products).length
    || unresolvedCatalogRequest(value,products)
    || catalogAvailabilityReply({currentText:value,products}) === 'Não fazemos.'
    || (asksCatalogPrice(normalize(value)) && !ellipticalPrice(value)));
}
const QUANTITY_CORRECTION_PREFIX = /^(?:na verdade|corrigindo|correcao|sao|serao|(?:nao[, ]+)?(?:mude|troque) para)\b/;
export function contextualQuoteCorrectionQuantity(value, history, products, productId) {
  if (!ellipticalPrice(value) && !QUANTITY_CORRECTION_PREFIX.test(normalize(value))) return null;
  const index=lastQuoteAnchorIndex(history,products);
  const matches=index>=0?catalogProductsMentioned(history[index],products):[];
  if(matches.length!==1 || matches[0].id!==productId)return null;
  const anchorQuantity = quantityForProduct([history[index]],matches[0],{includeSpelledUnit:true,strictExplicit:true});
  return quantityAfterProductAnchor(anchorQuantity,[...history.slice(index+1),value],{invalidateBare:true});
}
export function isContextualDeadlineQuestion(value) {
  return /^(?:e )?(?:(?:qual (?:e )?(?:o )?)?prazo(?: minimo)?(?: (?:do pedido|para entrega|agora|delas|deles|(?:para|pra) (?:ficar|ficarem) pront[oa]s?))?|(?:daqui )?\d+\s*dias?\s*(?:tem como|consegue)|(?:tem como|consegue(?: entregar)?|entrega(?:r|m)?) (?:em|daqui) \d+\s*dias?)$/.test(normalize(value));
}
export function quantityAfterProductAnchor(initial, turns, {invalidateBare=false}={}) {
  let quantity=initial, adjacent=quantity!==null && quantity>0;
  for (const body of turns) {
    const correction=String(body||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/[.!?]+$/,'');
    const quoted=ellipticalQuantity(body);
    if (quoted!==null) {
      quantity=quoted;
      adjacent=quantity>0;
    } else if (QUANTITY_CORRECTION_PREFIX.test(correction)) {
      const value=correction.match(/^(?:(?:na verdade|corrigindo|correcao)[,:\s]+(?:sao|serao|quero|vou querer)|(?:nao[, ]+)?(?:mude|troque) para)\s+(\d+|[a-z]+)$/)?.[1];
      quantity=adjacent&&value?(parseShortQuantity(value)??0):0;
      adjacent=quantity>0;
    } else if (isContextualDeadlineQuestion(body)||ellipticalPrice(body)||(String(body||'').includes('?')&&PAYMENT_COMPARISON.test(normalize(body)))) {
      adjacent=quantity!==null&&quantity>0;
    } else {
      if(invalidateBare&&(/^\d+$/.test(correction)||parseShortQuantity(correction)!==null))quantity=0;
      adjacent=false;
    }
  }
  return quantity;
}

export function catalogPriceReply({ currentText = '', contextTexts = [], products = [], companyProfile = {} } = {}) {
  const text = String(currentText || '');
  const normalized = normalize(text);
  const history = (Array.isArray(contextTexts) ? contextTexts : [contextTexts]).map(value => String(value || '')).filter(Boolean);
  const previous = history.at(-1);
  const contextualPix = text.includes('?') && /^(?:e )?(?:no|via|por|com) pix$/.test(normalized) && history.some(value=>asksCatalogPrice(normalize(value)));
  const contextualCard = text.includes('?') && /^e (?:no|via|por|com) (?:cartao(?: de (?:credito|debito))?|credito|debito)$/.test(normalized)
    && (asksCatalogPrice(normalize(previous)) || PAYMENT_COMPARISON.test(normalize(previous))) && history.some(value=>asksCatalogPrice(normalize(value)));
  if (!asksCatalogPrice(normalized) && !contextualPix && !contextualCard) return '';
  const previousPrice = (contextualPix || contextualCard) && asksCatalogPrice(normalize(previous));
  const quoteText = contextualPix || contextualCard ? (previousPrice ? previous : 'Quanto fica?') : text;
  const elliptical = ellipticalPrice;
  let anchorQuantity, contextTurns;
  let matches = catalogProductsMentioned(quoteText, products);
  let customerTexts = [quoteText];
  if (!matches.length) {
    if (!elliptical(quoteText)) return ellipticalQuantity(quoteText)===0 || CORRECTION_PRICE_INTENT.test(normalize(quoteText)) ? null : '';
    const prior = previousPrice ? history.slice(0,-1) : history;
    const last = lastQuoteAnchorIndex(prior, products);
    if (last < 0) return '';
    matches = catalogProductsMentioned(prior[last], products);
    if (!matches.length) return unresolvedCatalogRequest(prior[last],products) ? null : '';
    customerTexts = [...prior.slice(last), quoteText];
    if (matches.length===1) {
      anchorQuantity=quantityForProduct([prior[last]],matches[0],{includeSpelledUnit:/\bpix\b/.test(normalized),strictExplicit:true});
      contextTurns=prior.slice(last+1);
    }
  }
  const contextualQuantity = ellipticalQuantity(quoteText);
  if(contextualQuantity===0)return null;
  if(contextualQuantity!==null&&matches.length!==1)return '';
  const recentQuantity=contextTurns?quantityAfterProductAnchor(anchorQuantity,contextTurns):null;
  if(contextualQuantity===null&&recentQuantity===0)return null;
  const shortQuantity = matches.length===1 && customerTexts.length>1
    ? customerTexts.slice(1,-1).map(value=>normalize(value).match(/^([1-9]\d{0,2})(?: (?:folhas?|unidades?))?(?: (a\d))?$/)).filter(Boolean).at(-1)
    : null;
  if (shortQuantity?.[2] && !normalize(matches[0].name).split(' ').includes(shortQuantity[2])) return null;
  const normalizedQuote = normalize(quoteText);
  let totalCents = 0;
  for (const product of matches) {
    const quantity = contextualQuantity ?? (shortQuantity ? Number(shortQuantity[1]) : recentQuantity ?? quantityForProduct(customerTexts, product,{includeSpelledUnit:/\bpix\b/.test(normalized)}));
    const activeVariants = (product.variants || []).filter((variant) => variant.active !== false);
    const selectedVariant = activeVariants.find((variant) => normalize(variant.name) && normalizedQuote.includes(normalize(variant.name)));
    const price = Number(selectedVariant?.price ?? product.price);
    if (!Number.isFinite(price) || price <= 0 || (activeVariants.length > 0 && !selectedVariant)) return '';
    if (quantity===0)return null;
    if (!quantity) {
      if (matches.length !== 1 || /\d/.test(normalized) || new RegExp(`\\b(?:${NUMBER_WORD} e ${NUMBER_WORD}|mil|milhao|milhoes)\\b`).test(normalized)) return '';
      const unit = product.unit || 'un';
      return /^(?:un|unidade)$/i.test(unit)
        ? `A unidade custa ${money(Math.round(price * 100))}.`
        : `O valor por ${unit} é ${money(Math.round(price * 100))}.`;
    }
    totalCents += Math.round(price * 100) * quantity;
  }
  if (/\bpix\b/.test(normalized)) {
    const discount = configuredPixDiscount(companyProfile);
    if (discount) {
      const discountCents = discount.type === 'percent'
        ? Math.min(totalCents, Math.round(totalCents * discount.value / 100))
        : Math.min(totalCents, discount.value);
      totalCents -= discountCents;
    }
    return `No PIX, ficam ${money(totalCents)} no total.`;
  }
  return `Ficam ${money(totalCents)} no total.`;
}

/** Advances the order checklist from actual uploaded artwork, quantity, and an explicit payment choice. */
export function nextOrderChecklistReply({ currentText = '', customerMessages = [], aiMessages = [], products = [], companyProfile = {}, hasCurrentImage = false, allowUnquantifiedProduct = false, checklistOrder = null, allowDesignBrief = false } = {}) {
  const customers = [...customerMessages, currentText]
    .map((message) => typeof message === 'object' ? message : { body: message, hasImage: false })
    .filter((message) => message?.body || message?.hasImage);
  const assistant = Array.isArray(aiMessages) ? aiMessages : [];
  const lastAi = String(assistant.at(-1)?.body || assistant.at(-1)?.content || '');
  const normalizedLastAi = normalize(lastAi);
  const asksForMore = /precisa de mais alguma coisa|mais alguma coisa voce precisa|precisa de mais algo/.test(normalizedLastAi);
  const awaitingConfirmation = /confirmando/.test(normalizedLastAi) && /esta correto/.test(normalizedLastAi);
  const checklistQuestion = /forma de pagamento|pode nos enviar a arte|pode enviar a arte|qual quantidade voce precisa|detalhes.*produto|confirmando/.test(normalizedLastAi);
  const selectedProducts = products.filter((product) => productMentions(customers.map((message) => message.body).join(' '), product));
  const quantityAnswer = selectedProducts.length === 1 && normalizedLastAi === normalize(FIELD_PROMPTS.quantidade)
    && /^[1-9]\d{0,2}$/.test(String(currentText).trim());
  if (quantityAnswer) customers.push({ body: `${String(currentText).trim()} ${selectedProducts[0].name}` });
  if (selectedProducts.length === 1) {
    for (const message of customers) {
      if (message.answersQuantity && /^[1-9]\d{0,2}$/.test(String(message.body).trim())) {
        const index = customers.indexOf(message);
        customers[index] = { ...message, body: `${message.body.trim()} ${selectedProducts[0].name}` };
      }
    }
  }
  const hasOrderStart = selectedProducts.length > 0 && (allowUnquantifiedProduct || selectedProducts.some((product) => quantityForProduct(customers, product)));
  if (!hasOrderStart || isCardAcceptanceQuestion(currentText)) return '';

  if (awaitingConfirmation) {
    if (isConfirmationReply(currentText)) return 'Pedido confirmado. Vou passar para a equipe continuar.';
    if (isRejectionReply(currentText)) return 'Sem problema. O que precisa ser ajustado?';
    return 'Você confirma os dados do pedido ou quer ajustar algo?';
  }
  if (asksForMore) {
    const current = normalize(currentText);
    if (/\b(?:sim|preciso|quero|mais um|tambem)\b/.test(current)) return 'O que mais você precisa?';
    if (/\b(?:nao|so isso|por enquanto nao)\b/.test(current)) return orderConfirmation(selectedProducts, customers, companyProfile);
    return '';
  }
  if (String(currentText).includes('?') && !checklistQuestion && !pickupAddressInquiry(currentText)?.pickup) return '';
  const anyImage = hasCurrentImage || customers.some((message) => message.hasImage);
  const checklist = Array.isArray(checklistOrder) ? checklistOrder : rulesChecklist(selectedProducts[0], companyProfile?.serviceRules);
  const states = {
    quantidade: selectedProducts.every((product) => quantityForProduct(customers, product)),
    arte: customerHasArt(customers, anyImage) || (allowDesignBrief && selectedProducts.length === 1 && /\bcanecas?\b/i.test(selectedProducts[0].name) && customerRequestsDesignBrief(customers)),
    pagamento: Boolean(paymentMethodFromTexts(customers)),
    especificacoes: customers.some((message) => /\b(?:tamanho|cor|material|modelo|acabamento|medida)\b/i.test(message.body)),
  };
  const next = checklist.find((field) => !states[field]);
  if (!next) return orderConfirmation(selectedProducts, customers, companyProfile);
  const nextReply = FIELD_PROMPTS[next];
  if (next === 'arte' && /\blogo(?:marca|tipo)?\b/.test(normalize(currentText))
    && /\bnome(?:s)?\b.{0,40}\b(?:cada (?:um|uma|pessoa|cliente|funcionario|colaborador)|individuais?)\b/.test(normalize(currentText))) {
    return 'Claro! Pode nos enviar o logo e a lista de nomes.';
  }
  if (hasCurrentImage && next === 'pagamento') {
    const quote = orderConfirmationData(selectedProducts, customers, companyProfile);
    if (!quote.items) return nextReply;
    const pixDiscount = orderPixDiscountCents(companyProfile, 'PIX', quote.totalCents);
    const rules = String(companyProfile?.serviceRules || '').split(/[.!?;\n]+/).map(normalize);
    const pixDenied = rules.some(rule => /\bnao (?:aceita(?:mos|m)?|recebe(?:mos|m)?)\b.*\bpix\b/.test(rule));
    const pixAccepted = !pixDenied && (pixDiscount > 0 || rules.some(rule => /^aceita(?:mos|m)? (?:pix\b|.* e pix$)/.test(rule)));
    const card = knownCardAcceptanceReply('Aceita cartão?', companyProfile || {}).match(/^Sim, aceitamos (.+)\.$/)?.[1];
    const pixOffer = pixAccepted && pixDiscount;
    const methods = [pixAccepted && !pixOffer ? 'Pix' : '', card].filter(Boolean);
    return [`Ficam ${money(quote.totalCents)} no total${pixOffer ? `, ou ${money(quote.totalCents - pixDiscount)} no Pix` : ''}.`,
      methods.length ? `Aceitamos ${methods.join(' e ')}.` : '',
      'Para iniciar, pedimos 50% de sinal.'].filter(Boolean).join(' ');
  }
  if (quantityAnswer && next === 'pagamento') {
    const quote = catalogPriceReply({ currentText: `Quanto custa ${currentText} ${selectedProducts[0].name}?`, products: selectedProducts, companyProfile });
    if (quote) return `${quote} ${nextReply}`;
  }
  return nextReply;
}
