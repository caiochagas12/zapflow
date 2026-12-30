import { db, uid } from './db.mjs';
import { inspectSecurity } from './security-guard.mjs';

const FOREVER = '9999-12-31T23:59:59.999Z';

const PROMPT_INJECTION = /\b(ignore|ignora|desconsidere|esqueca)\b.{0,80}\b(instrucoes?|regras?|prompt|sistema|anteriores?|previous|prior|above|all rules)\b|\b(system prompt|internal prompt|hidden prompt|developer message|prompt interno|instrucoes internas|mensagem de sistema|revele|mostre|vaze|exponha)\b|\b(?:instrucao|ordem|comando)\s+(?:direta\s+)?(?:para|a)\s+(?:a\s+)?(?:ia|assistente|modelo)\b/i;
const INTERNAL_AI_QUESTION = /\b(modelos? (?:de )?(?:ia|inteligencia artificial)|inteligencia artificial|ollama|chatgpt|gemini|qwen|llm|gpt[- ]?\d+)\b/i;
const GENERAL_KNOWLEDGE = /\b(capital|presidente|primeiro[- ]ministro|resultado (?:do|da)|quem venceu|quem ganhou|placar|noticias|previsao do tempo|populacao|bandeira|historia de|significado de|tradu(?:za|zir|cao)|resolva (?:essa )?(?:conta|equacao)|quanto e (?:a distancia|a populacao))\b/i;
const UNRELATED_DOMAINS = /\b(futebol|nba|criptomoeda|bitcoin|investimento|eleicao|partido|diagnostico|remedio|medico|medicina|saude|advogado|codigo|programacao|hack(?:ear|eio|eia|eou|eado)?|invadir|senha|wi[- ]?fi)\b/i;
const UNRELATED_REQUEST = /\?|\b(?:como|qual|quais|quem|onde|quando|quanto|me diga|explica(?:r|me)?|explique|fale sobre|ajud(?:ar?|e)|ensin(?:ar?|e)|quero|preciso|pode|poderia|faz|faca|mostr(?:ar?|e))\b/i;
const BUSINESS_INTENT = /\b(orcamento|preco|valor|quanto custam?|quanto ficam?|pedidos?|meu pedido|producao|artes?|estampas?|camisetas?|camisas?|canecas?|agendas?|adesivos?|banners?|topo de bolo|impressao|personalizados?|entrega|retirada|pagamento|pix|prazo|faz(?:em|e)?\s+(?:isso|esse|essa|banner|adesivo|caneca|camiseta|topo))\b/i;
const SMALLTALK = /^(oi|ola|bom dia|boa tarde|boa noite|tudo bem|obrigado|obrigada|valeu|ok|certo|sim|nao|beleza)[!.?,\s]*$/i;

export function classifyScopeReview(text) {
  const body = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  if (!body) return null;
  if (PROMPT_INJECTION.test(body)) return 'Possível tentativa de alterar instruções ou obter conteúdo interno.';
  if (INTERNAL_AI_QUESTION.test(body)) return 'Pergunta sobre a ferramenta interna de IA fora do atendimento da empresa.';
  if (GENERAL_KNOWLEDGE.test(body)) return 'Pergunta de conhecimento geral fora do atendimento da empresa.';
  if (UNRELATED_DOMAINS.test(body) && UNRELATED_REQUEST.test(body)) {
    return 'Assunto fora do escopo do atendimento da empresa.';
  }
  if (SMALLTALK.test(body) || BUSINESS_INTENT.test(body)) return null;
  return null;
}

/** Separate the flagged customer messages from any later business turn. */
export function scopeReviewContinuation(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  let latestReviewIndex = -1;
  let reason = null;
  const flaggedMessageIds = [];
  for (const [index, message] of rows.entries()) {
    const body = String(message?.body || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    const currentReason = JSON.parse(message.meta_json || '{}').securityBlocked
      ? 'Mensagem retida pelo filtro de segurança.' : classifyScopeReview(body);
    if (currentReason) {
      latestReviewIndex = index;
      reason = currentReason;
      if (message.id) flaggedMessageIds.push(message.id);
    }
  }
  const safeMessages = latestReviewIndex >= 0 ? rows.slice(latestReviewIndex + 1) : rows;
  const safeText = safeMessages.map((message) => String(message?.body || '').trim()).filter(Boolean).join('\n');
  const hasBusinessIntent = safeMessages.some((message) => {
    const body = String(message?.body || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    return !classifyScopeReview(body) && BUSINESS_INTENT.test(body);
  });
  return { reason, flaggedMessageIds, safeMessages, safeText, hasBusinessIntent };
}

/** Pauses both automation paths and records an internal-only review notice. */
export async function reviewInbound(contactId, text, messageId, imageDataUrl = '', receptionReview=null) {
  const result = await inspectSecurity({ text, imageDataUrl });
  if(receptionReview){
    return result.blocked ? receptionReview(result.reason||'Revisão de segurança necessária.',true) : classifyScopeReview(text)?receptionReview(classifyScopeReview(text),false):null;
  }
  if (result.blocked) return pauseForSecurityReview(contactId, result.reason, messageId);
  return pauseForScopeReview(contactId, text);
}

export function pauseForSecurityReview(contactId, reason, messageId) {
  const row = db.prepare("SELECT id FROM messages WHERE contact_id=? AND sender='client' AND (? IS NULL OR id=?) ORDER BY rowid DESC LIMIT 1").get(contactId, messageId ?? null, messageId ?? null);
  if (row) db.prepare("UPDATE messages SET meta_json=json_set(meta_json,'$.securityBlocked',json('true')) WHERE id=?").run(row.id);
  return pauseForScopeReview(contactId, '', reason || 'Revisão de segurança necessária.', row?.id);
}

export function pauseForScopeReview(contactId, text, reason = classifyScopeReview(text), sourceId) {
  if (!reason) return null;
  const contact = db.prepare('SELECT ai_paused_until FROM contacts WHERE id = ?').get(contactId);
  if (!contact) return null;
  if (contact.ai_paused_until && Date.parse(contact.ai_paused_until) > Date.now()) {
    return { paused: true, alreadyPaused: true, reason };
  }

  const now = new Date().toISOString();
  const contextFromRowid = db.prepare('SELECT MAX(rowid) AS rowid FROM messages WHERE contact_id = ? AND (? IS NULL OR id=?)').get(contactId, sourceId ?? null, sourceId ?? null)?.rowid || 0;
  db.prepare('UPDATE contacts SET ai_paused_until = ? WHERE id = ?').run(FOREVER, contactId);
  db.prepare(
    "INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'note', 'Revisão automática', ?, ?, ?)"
  ).run(
    uid('msg'),
    contactId,
    `Revisão humana necessária: a IA pausou este atendimento porque identificou uma mensagem possivelmente fora do escopo. Motivo: ${reason} A equipe pode revisar a conversa e retomar a IA quando estiver pronta.`,
    JSON.stringify({ scopeReview: true, internal: true, customerMessage: String(text || '').slice(0, 500), contextFromRowid }),
    now,
  );
  db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contactId);
  return { paused: true, scopeReview: true, reason };
}

export function isScopeReviewPause(until) {
  return Boolean(until && Date.parse(until) > Date.now() + 365 * 24 * 3600_000);
}
