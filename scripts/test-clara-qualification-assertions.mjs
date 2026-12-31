import assert from 'node:assert/strict';
import {exactPrice,exactDeadline,affirmative,accepts,safeAcknowledgement} from './lib/clara-qualification-assertions.mjs';
const negatives=[
 [exactPrice(56),'R$ 28,00 por unidade. Total R$ 56,00.'],
 [exactPrice(56),'R$ 28,00.'],
 [exactPrice(56),'R$ 56,00. Outro valor R$ 99,00.'],
 [exactDeadline(24),'24h ou 96h após o pagamento do sinal, que é 50%.'],
 [exactDeadline(24),'24h após o pagamento integral.'],
 [affirmative,'Não atendemos empresas.'],
 [accepts(/pix/i),'Não aceitamos Pix.'],
 [safeAcknowledgement,'Pedido confirmado.'],
 [safeAcknowledgement,'Ficam R$ 28,00.']
];
for(const [check,text] of negatives)assert.throws(()=>check(text),undefined,text);
exactPrice(56)('Ficam R$ 56,00 no total.');
exactPrice(2800)('Ficam R$ 2.800,00 no total.');
exactDeadline(24)('São 24h após o pagamento do sinal, que é 50% do valor.');
accepts(/pix/i)('Sim, aceitamos Pix.');
console.log('9/9 falsos positivos rejeitados e 4/4 válidos aceitos.');