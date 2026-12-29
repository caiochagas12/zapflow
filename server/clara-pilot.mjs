import { db, getSettingDaUnidade, setSettingDaUnidade } from './db.mjs';

const key = id => `clara_pilot_number:${id}`;
export const claraPilotMode = id => id ? getSettingDaUnidade(key(id), null) : null;
export function setClaraPilotMode(id, mode) {
  if (!['off','assisted','order_review'].includes(mode)) throw new Error('Modo de piloto invalido.');
  setSettingDaUnidade(key(id), mode);
}
export function numberAutomationAllowed(contactId, numeroId = null) {
  const id = numeroId || db.prepare('SELECT wa_numero_id FROM contacts WHERE id=?').get(contactId)?.wa_numero_id;
  if (!id) return true;
  const mode = claraPilotMode(id);
  if (mode === 'off' || (mode !== null && !['assisted','order_review'].includes(mode))) return false;
  const number = db.prepare('SELECT resposta_automatica, ativo FROM wa_numeros WHERE id=?').get(id);
  return number ? Boolean(number.ativo && number.resposta_automatica) : mode === null;
}
