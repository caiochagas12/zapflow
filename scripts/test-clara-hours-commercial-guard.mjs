import assert from 'node:assert/strict';
import {unverifiedCommercialClaim} from '../server/commercial-fact-guard.mjs';

const hours='Cortamos de terça a sábado.';
const check=(question,reply,confirmedHours=hours)=>unverifiedCommercialClaim(question,reply,[],confirmedHours);
assert.equal(check('vocês abrem hoje?','Oi! '+hours),null,'horário cadastrado não é prazo de produção');
assert.equal(check('vocês abrem hoje?','Oi! '+hours,''),'prazo','sem horário cadastrado continua bloqueado');
assert.equal(check('vocês abrem hoje?','Cortamos de terça a domingo.'),'prazo','horário divergente continua bloqueado');
assert.equal(check('vocês abrem hoje?','Fica pronto amanhã.'),'prazo');
assert.equal(check('Vocês abrem hoje e entregam amanhã?',hours),'prazo');
assert.equal(check('Qual o prazo?', 'São 24h.'),'prazo');
assert.equal(check('Vocês abrem hoje?', 'Recebemos o pagamento. '+hours),'pagamento');
assert.equal(check('Vocês abrem hoje?', 'Fica R$ 99,00. '+hours),'valor');
console.log('Horário confirmado separado do prazo, pagamento e preço: PASS');
