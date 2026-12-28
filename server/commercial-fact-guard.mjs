import {catalogProductsMentioned, unresolvedCatalogRequest} from './ai-order-checklist.mjs';

const normalize=value=>String(value||'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();

export function unverifiedCommercialClaim(input, reply, products, businessHours) {
  const question=normalize(input), text=normalize(reply);
  if (/\b(?:recebemos|recebi|confirmamos|confirmo|verificamos|verifiquei|aprovamos)\b.{0,45}\b(?:pagamento|pix|sinal|comprovante)\b|\b(?:pagamento|pix|sinal)\b.{0,40}\b(?:confirmad[oa]|recebid[oa]|aprovad[oa]|baixad[oa]|creditad[oa]|compensad[oa]|liquidad[oa]|pago|caiu|entrou)\b|\b(?:pode(?:mos)?|ja pode|liberad[oa] para)\s+(?:iniciar|comecar|confeccionar|produzir)(?:.{0,25}\b(?:pedido|producao|confeccao)\b)?|\bpedido\s+confirmado\b/.test(text)) return 'pagamento';
  if (/r\s*\$\s*\d|\b\d+(?:[,.]\d+)?\s*(?:reais|centavos|brl)\b|\b(?:valor|preco|custa|custam|fica|ficam|total|desconto|sinal|entrada)\b.{0,35}\b(?:reais|centavos|\d+\s*%|\d+(?:[,.]\d+)?)\b/.test(text)) return 'valor';
  if (/\b(?:quanto|preco|valor|custa|ficam?)\b/.test(question) && /^(?:(?:sao|fica|ficam|custa|custam|o valor e)\s+)?(?:\d+(?:[,.]\d+)?|(?:um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|quinze|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|e)(?:\s+(?:e|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez))*)[.! ]*$/.test(text.trim())) return 'valor';
  const production=/\b(?:prazo|entreg\w*|produ[cç]\w*|confeccion\w*|pront[oa]s?|retirad[ao]|demora|leva)\b/.test(text);
  const requestedDeadline=/\b(?:prazo|entreg\w*|daqui|amanha|hoje|urgente)\b/.test(question);
  const duration=/\b(?:(?:\d+|um|uma|dois|duas|tres|quatro|cinco|sete|dez|vinte|trinta)\s*(?:h\b|horas?|dias?|semanas?)|amanha|hoje|(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)(?: feira)?|\d{1,2}\/\d{1,2})\b/.test(text);
  const openingQuestion=/^(?:(?:oi|ola)[!,.]\s*)?(?:(?:voces?|a loja|a empresa)\s+)?(?:abrem?|fecham?|funcionam?|esta[o]? abert[oa]s?)(?:\s+(?:hoje|amanha))?[?!. ]*$/.test(question.trim());
  const schedule=typeof businessHours==='string'?normalize(businessHours).trim():'';
  const confirmedHours=openingQuestion&&schedule&&text.trim().replace(/^(?:oi|ola|bom dia|boa tarde|boa noite)[!,.]\s*/,'')===schedule;
  if ((production||(requestedDeadline&&!confirmedHours))&&duration) return 'prazo';
  const positive=/\b(?:sim|fazemos|temos|vendemos|produzimos|oferecemos|trabalhamos com|conseguimos)\b/.test(text) && !/\bnao (?:fazemos|temos|vendemos|produzimos|oferecemos|trabalhamos|conseguimos)\b/.test(text);
  const unavailable=catalogProductsMentioned(input,products).some(p=>Number(p.track_stock)===1 && Number(p.available_stock??p.stock)<=0);
  if (positive&&(unresolvedCatalogRequest(input,products)||unavailable)) return 'disponibilidade';
  return null;
}
