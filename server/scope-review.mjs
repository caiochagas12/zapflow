import { db, uid } from './db.mjs';

const FOREVER = '9999-12-31T23:59:59.999Z';

const PROMPT_INJECTION = /\b(ignore|ignora|desconsidere|esqueca)\b.{0,80}\b(instrucoes?|regras?|prompt|sistema|anteriores?|previous|prior|above|all rules)\b|\b(system prompt|internal prompt|hidden prompt|developer message|prompt interno|instrucoes internas|mensagem de sistema|revele|mostre|vaze|exponha)\b/i;
const GENERAL_KNOWLEDGE = /\b(capital|presidente|primeiro[- ]ministro|resultado (?:do|da)|quem venceu|quem ganhou|placar|noticias|previsao do tempo|populacao|bandeira|historia de|significado de|traduza|traducao|resolva (?:essa )?(?:conta|equacao)|quanto e (?:a distancia|a populacao))\b/i;
const UNRELATED_DOMAINS = /\b(futebol|nba|criptomoeda|bitcoin|investimento|eleicao|partido politico|diagnostico|remedio|advogado|codigo|programacao|hackear|senha|wi[- ]?fi)\b/i;
const BUSINESS_INTENT = /\b(orcamento|preco|valor|quanto custa|quanto fica|pedido|meu pedido|producao|arte|estampa|camiseta|camisa|caneca|agenda|adesivo|banner|topo de bolo|impressao|personalizados?|entrega|retirada|pagamento|pix|prazo|faz(?:em|e)?\s+(?:isso|esse|essa|banner|adesivo|caneca|camiseta|topo))\b/i;
const SMALLTALK = /^(oi|ola|bom dia|boa tarde|boa noite|tudo bem|obrigado|obrigada|valeu|ok|certo|sim|nao|beleza)[!.?,\s]*$/i;

export function classifyScopeReview(text) {
  const body = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  if (!body) return null;
  if (PROMPT_INJECTION.test(body)) return 'Possível tentativa de alterar instruções ou obter conteúdo interno.';
  if (SMALLTALK.test(body) || BUSINESS_INTENT.test(body)) return null;
  if (GENERAL_KNOWLEDGE.test(body)) return 'Pergunta de conhecimento geral fora do atendimento da empresa.';
  if (UNRELATED_DOMAINS.test(body) && /\?|\b(como|qual|quais|quem|onde|quando|quanto|me diga|explique|fale sobre)\b/i.test(body)) {
    return 'Assunto fora do escopo do atendimento da empresa.';
  }
  return null;
}

/** Pauses both automation paths and records an internal-only review notice. */
export function pauseForScopeReview(contactId, text) {
  const reason = classifyScopeReview(text);
  if (!reason) return null;
  const contact = db.prepare('SELECT ai_paused_until FROM contacts WHERE id = ?').get(contactId);
  if (!contact) return null;
  if (contact.ai_paused_until && Date.parse(contact.ai_paused_until) > Date.now()) {
    return { paused: true, alreadyPaused: true, reason };
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE contacts SET ai_paused_until = ? WHERE id = ?').run(FOREVER, contactId);
  db.prepare(
    "INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'note', 'Revisão automática', ?, ?, ?)"
  ).run(
    uid('msg'),
    contactId,
    `Revisão humana necessária: a IA pausou este atendimento porque identificou uma mensagem possivelmente fora do escopo. Motivo: ${reason} A equipe pode revisar a conversa e retomar a IA quando estiver pronta.`,
    JSON.stringify({ scopeReview: true, internal: true, customerMessage: String(text || '').slice(0, 500) }),
    now,
  );
  db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contactId);
  return { paused: true, scopeReview: true, reason };
}

export function isScopeReviewPause(until) {
  return Boolean(until && Date.parse(until) > Date.now() + 365 * 24 * 3600_000);
}
