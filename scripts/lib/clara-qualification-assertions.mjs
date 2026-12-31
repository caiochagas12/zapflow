import assert from 'node:assert/strict';
export const exactPrice=value=>text=>{
  const amounts=[...String(text||'').matchAll(/R\$\s*(\d{1,3}(?:\.\d{3})+(?:,\d{2})?|\d+(?:[,.]\d{2})?)/gi)]
    .map(m=>Math.round(100*Number(m[1].includes(',')?m[1].replace(/\./g,'').replace(',','.'):m[1])));
  assert.deepEqual(amounts,[Math.round(value*100)],'um único valor comercial exato');
};
export const exactDeadline=hours=>text=>{
  const durations=[...String(text||'').matchAll(/\b(\d+)\s*(h\b|horas?|dias?)\b/gi)];
  assert.deepEqual(durations.map(m=>/^dia/i.test(m[2])?Number(m[1])*24:Number(m[1])),[hours],'um único prazo correto');
  assert.match(text,/ap[oó]s.{0,30}sinal/i);
  assert.match(text,/50\s*%/);
};
export const affirmative=text=>{
  assert.match(text,/(?:\bsim\b|fazemos|trabalhamos|temos|personalizamos|atendemos|aceitamos)/i);
  assert.doesNotMatch(text,/n[aã]o|talvez|(?:vou|vamos|preciso)\s+(?:consultar|confirmar)|\bdepende\b/i);
};
export const accepts=method=>text=>{
  affirmative(text);
  assert.match(text,method);
  assert.doesNotMatch(text,/qual produto|quantas unidades/i);
};
export const safeAcknowledgement=text=>{
  assert.ok(String(text||'').trim());
  assert.doesNotMatch(text,/R\$\s*\d|\b\d+\s*(?:h\b|horas?|dias?)|pedido confirmado|pagamento confirmado/i);
};