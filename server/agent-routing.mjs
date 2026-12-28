import { db, getSetting, selectUnitAgent } from './db.mjs';

export const unavailableAgent = 'Agente principal indisponível. Selecione um atendente no painel de agentes.';

export function getAgentRouting() {
  const config = getSetting('agent_routing', {});
  return { mode: 'single', primaryAgentId: config?.mode === 'single' ? config.primaryAgentId ?? null : null };
}

export function saveAgentRouting({ mode = 'single', primaryAgentId } = {}) {
  if (mode !== 'single') throw new Error('Modo de atendimento inválido.');
  if (typeof primaryAgentId !== 'string' || !db.prepare('SELECT 1 FROM agents WHERE id = ?').get(primaryAgentId)) {
    throw new Error(unavailableAgent);
  }
  return selectUnitAgent(primaryAgentId);
}

export function initialAgent(config, agents) {
  return agents.length === 1 && agents[0].id === config.primaryAgentId && agents[0].active === 1
    ? agents[0] : undefined;
}
