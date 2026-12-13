import { db, getSetting, setSetting } from './db.mjs';

export const unavailableAgent = 'Agente principal indisponível. Selecione um agente ativo no painel de agentes.';

export function getAgentRouting() {
  return getSetting('agent_routing', { mode: 'automatic', primaryAgentId: null });
}

export function saveAgentRouting({ mode, primaryAgentId } = {}) {
  if (!['automatic', 'single'].includes(mode)) throw new Error('Modo de atendimento inválido.');
  if (mode === 'single' && (typeof primaryAgentId !== 'string' ||
      !db.prepare('SELECT 1 FROM agents WHERE id = ? AND active = 1').get(primaryAgentId))) {
    throw new Error(unavailableAgent);
  }
  const config = { mode, primaryAgentId: mode === 'single' ? primaryAgentId : null };
  setSetting('agent_routing', config);
  return config;
}

export function initialAgent(config, agents) {
  return config.mode === 'single'
    ? agents.find((agent) => agent.id === config.primaryAgentId)
    : agents.find((agent) => agent.role === 'sdr') || agents[0];
}
