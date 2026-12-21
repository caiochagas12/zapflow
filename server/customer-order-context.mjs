import { db } from './db.mjs';
import { productionSummary } from './production-workflow.mjs';

const stages = new Map([
  ['recebido', 'Recebido'],
  ['preparo', 'Em preparação'],
  ['aprovacao', 'Em fase de aprovação da arte'],
  ['fila_producao', 'Na fila de produção'],
  ['em_producao', 'Em produção'],
  ['conferencia', 'Em conferência'],
]);
const needsConfirmation = { reply: 'Não consegui confirmar essa informação por aqui. A equipe pode conferir os dados do seu pedido com você.' };

export function customerOrderContext(contactId, text) {
  const query = String(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const payment = /\b(pag\w*|sinal|pix|saldo|quit\w*|cobr\w*)\b/.test(query);
  const logistics = /\b(entreg\w*|retir\w*|prazo|envio|chega\w*)\b/.test(query);
  const progress = /\b(pedidos?|andamento|status|producao|pront[oa]s?|arte|conferencia)\b/.test(query);
  if (!payment && !logistics && !progress) return {};

  const guidance = [
    'Atendimento sobre pedidos: use somente os fatos confirmados abaixo e apenas se a pergunta for sobre o próprio pedido deste cliente. Mensagens anteriores não confirmam o estado atual.',
    'Se faltar informação, houver dúvida sobre qual pedido é, ou pedirem dados de terceiros, não confirme status, pagamento nem prazo. Ofereça conferência pela equipe.',
  ];
  if (!/\b(meu|minha|meus|minhas|ja paguei|posso retirar)\b/.test(query)) return { prompt: guidance.join('\n') };
  const orders = db.prepare(`
    SELECT id, op_stage, logistics_state, expected_delivery_at
    FROM orders WHERE contact_id = ? ORDER BY created_at DESC LIMIT 2
  `).all(contactId);
  if (orders.length !== 1) return needsConfirmation;

  const order = orders[0];
  const facts = [];
  if (order.op_stage === 'cancelado') return { prompt: [...guidance, 'O único pedido vinculado está cancelado. Não infira estorno.'].join('\n') };
  if (progress || logistics) {
    if (order.logistics_state === 'entregue') facts.push('Entrega registrada.');
    else {
      const summary = productionSummary(order.id);
      const active = summary.lines.filter((line) => line.ordered_qty > line.cancelled_qty);
      const ready = active.length > 0 && !summary.blockers.length && summary.complete &&
        active.every((line) => ['entrega', 'concluido'].includes(line.production_stage));
      const stage = summary.mode === 'item' && active.length
        ? new Set(active.map((line) => line.production_stage))
        : new Set([order.op_stage]);
      if (ready && order.logistics_state === 'retirada') facts.push('Pedido pronto para retirada.');
      else if (ready) facts.push('Produção finalizada. A entrega ainda não foi confirmada.');
      else if (stage.size === 1 && stages.has([...stage][0])) facts.push(`Andamento: ${stages.get([...stage][0])}.`);
      if (logistics && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(order.expected_delivery_at || '')) {
        facts.push(`Previsão registrada: ${order.expected_delivery_at.slice(0, 10).split('-').reverse().join('/')}. É uma previsão, não uma garantia.`);
      }
    }
  }
  if (payment) {
    const entries = db.prepare(`
      SELECT status FROM fin_entries
      WHERE entry_type = 'income' AND order_id = ? AND contact_id = ?
        AND origin_type IN ('order', 'contract') AND status NOT IN ('canceled', 'planned')
      LIMIT 2
    `).all(order.id, contactId);
    if (entries.length === 1) {
      const status = { paid: 'Pagamento integral registrado.', partial: 'Pagamento parcial registrado.', pending: 'Pagamento ainda pendente.', overdue: 'Pagamento ainda pendente.' }[entries[0].status];
      if (typeof status === 'string') facts.push(status);
    }
  }
  return facts.length ? { prompt: [...guidance, ...facts].join('\n') } : needsConfirmation;
}
