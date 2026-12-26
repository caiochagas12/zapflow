import assert from 'node:assert/strict';
import { db, setSetting, uid } from '../server/db.mjs';
import { finishOperationalSend, operationalGuardrailBlock, reserveOperationalSend, waitOperationalSpacing } from '../server/operational-guardrails.mjs';
import { handleInboundMessage } from '../server/inbound.mjs';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') throw new Error('EVAL requer banco em memória.');
const { readGuardrails } = await import('../server/garimpo-system.mjs');
assert.equal(Object.values(readGuardrails()).filter(g => g.ligado).length, 0);
setSetting('guardrails_config', { _configured: ['pausa'], pausa: { ligado: true }, horario: { ligado: true } });
assert.deepEqual(Object.keys(readGuardrails()).filter(k => readGuardrails()[k].ligado), ['pausa']);
const now = new Date().toISOString();
const contactId = uid('cnt');
db.prepare("INSERT INTO contacts (id,name,phone,stage,niche,deal_value,dossier_json,created_at) VALUES (?, 'Teste', '5531999998888','novo','geral',0,'{}',?)").run(contactId, now);
const contact = db.prepare('SELECT * FROM contacts WHERE id=?').get(contactId);
const base = {
  pausa: { ligado: false }, modoTeste: { ligado: false, numeros: [] }, limiteDia: { ligado: false, valor: 20 },
  espacamento: { ligado: false, minSeg: 0, maxSeg: 0 }, horario: { ligado: false, inicio: '00:00', fim: '23:59', dias: [0,1,2,3,4,5,6] },
  iaPorConversa: { ligado: false, valor: 20 }, iaPorDia: { ligado: false, valor: 20 }, iaAtraso: { ligado: false, minSeg: 0, maxSeg: 0 }, teto: { ligado: false, valorReais: 25 },
};
const check = (patch, options = {}) => { setSetting('guardrails_config', { ...structuredClone(base), ...patch }); return operationalGuardrailBlock(contact, options); };

assert.equal(check({ pausa: { ligado: true } }).id, 'pausa');
assert.equal(check({ modoTeste: { ligado: true, numeros: ['31 98888-7777'] } }).id, 'modoTeste');
assert.equal(check({ modoTeste: { ligado: true, numeros: ['31 99999-8888'] } }), null, 'modo teste compara variantes normalizadas');
assert.equal(check({ horario: { ligado: true, inicio: '00:00', fim: '23:59', dias: [] } }).id, 'horario');
const sentId = uid('msg');
db.prepare("INSERT INTO messages (id,contact_id,sender,body,meta_json,created_at) VALUES (?,?,'human','ok','{\"sent\":true}',?)").run(sentId, contactId, now);
assert.equal(check({ limiteDia: { ligado: true, valor: 1 } }).id, 'limiteDia');
const aiId = uid('msg');
db.prepare("INSERT INTO messages (id,contact_id,sender,body,meta_json,created_at) VALUES (?,?,'ai','ok','{\"sent\":true}',?)").run(aiId, contactId, now);
assert.equal(check({ iaPorDia: { ligado: true, valor: 1 } }, { ai: true }).id, 'iaPorDia');
assert.equal(check({ iaPorConversa: { ligado: true, valor: 1 } }, { ai: true }).id, 'iaPorConversa');
db.prepare("INSERT INTO ai_usage_events (id,provider,requested_model,used_model,created_at,estimated_cost_brl_micro,cost_status) VALUES (?,'test','test','test',?,30000000,'estimated')").run(uid('aiu'), now);
assert.equal(check({ teto: { ligado: true, valorReais: 25 } }, { ai: true }).id, 'teto');
assert.equal(check({ teto: { ligado: true, valorReais: 25 } }, { simulated: true }), null, 'simulação não consome nem respeita cota real');
setSetting('guardrails_config', { ...structuredClone(base), limiteDia: { ligado: true, valor: 3 } });
const reservation = reserveOperationalSend(contact, { messageId: uid('msg') });
assert.ok(reservation.id);
assert.equal(operationalGuardrailBlock(contact).id, 'limiteDia', 'reserva impede corrida entre envios simultâneos');
finishOperationalSend(reservation.id);
assert.equal(operationalGuardrailBlock(contact), null, 'falha/liberação da reserva devolve a cota');
setSetting('guardrails_config', { ...structuredClone(base), _configured: ['pausa'], espacamento: { ligado: true, minSeg: 1, maxSeg: 1 }, iaAtraso: { ligado: true, minSeg: 1, maxSeg: 1 } });
const waitStartedAt = Date.now();
await waitOperationalSpacing(contact, { ai: true });
assert.ok(Date.now() - waitStartedAt < 500, 'valores antigos não ativam espaçamento sem configuração explícita');

setSetting('auto_reply_rules', { enabled: true, aiFallback: false, cooldownMin: 0, welcome: { enabled: false }, away: { enabled: false }, keywords: [{ id: 't', words: 'preco', reply: 'Resposta de teste', enabled: true }] });
setSetting('guardrails_config', { ...structuredClone(base), modoTeste: { ligado: true, numeros: ['5531888887777'] } });
let sends = 0;
const blocked = await handleInboundMessage({ phone: contact.phone, name: contact.name, text: 'preco da caneca', send: async () => { sends++; return { sent: true }; } });
assert.equal(sends, 0);
assert.ok(db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.operationalGuardrail')='modoTeste'").get(contactId));
assert.equal(blocked.rule.kind, 'palavra-chave');
setSetting('guardrails_config', { ...structuredClone(base), modoTeste: { ligado: true, numeros: [contact.phone] } });
await handleInboundMessage({ phone: contact.phone, name: contact.name, text: 'preco da caneca', send: async () => { sends++; return { sent: true }; } });
assert.equal(sends, 1, 'liberação da trava permite envio pelo callback falso');
console.log('OK travas operacionais: bloqueio, liberação, telefone normalizado e simulação isolada');
