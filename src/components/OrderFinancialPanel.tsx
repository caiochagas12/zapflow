import { useEffect, useState } from 'react';

type Finance = {
  receivedCents: number;
  outstandingCents: number;
  depositOutstandingCents: number;
  directCostCents: number | null;
  grossProfitCents: number | null;
  grossMarginPct: number | null;
  claraPix?: { provider: "simulated"; reference: string; status: "pending" | "confirmed"; amountCents: number; confirmedAt: string | null; deadlineHours: number };
  canRecordCost: boolean;
  canAuthorizeException: boolean;
  productionException: { id: string } | null;
  directCosts: { id: string; title: string; amount_cents: number; actor: string; created_at: string }[];
  lines: { id: string; item_name: string; ordered_qty: number; product_id: string | null; unit_cost_cents: number | null; cost_status: string }[];
  exceptionHistory: { id: string; reason: string; actor: string; created_at: string }[];
};

const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = (cents: number | null) => cents === null ? 'A apurar' : currency.format(cents / 100);

export default function OrderFinancialPanel({ orderId }: { orderId: string }) {
  const [finance, setFinance] = useState<Finance | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const url = `/api/orders/${orderId}`;

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${url}/financial`, { signal: controller.signal }).then(async (response) => {
      if (response.status === 403) return;
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setFinance(data);
    }).catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [url]);

  async function save(resource: string, body: object, form: HTMLFormElement) {
    setError('');
    setSaving(true);
    try {
      const response = await fetch(`${url}/${resource}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setFinance((current) => current && { ...current, ...result });
      form.reset();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Falha ao salvar.');
    } finally {
      setSaving(false);
    }
  }

  async function saveLineCost(lineId: string, form: HTMLFormElement) {
    setError(''); setSaving(true);
    try {
      const cents = Math.round(Number(new FormData(form).get('unitCost')) * 100);
      const response = await fetch(`${url}/lines/${lineId}/unit-cost`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ unitCostCents: cents }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      setFinance((current) => current && { ...current, ...result }); form.reset();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Falha ao salvar.'); }
    finally { setSaving(false); }
  }

  if (!finance) return error ? <p role="alert">{error}</p> : null;

  return <section>
    <h4>Financeiro do pedido</h4>
    {error && <p role="alert">{error}</p>}
    <dl>
      <dt>Recebido</dt><dd>{money(finance.receivedCents)}</dd>
      <dt>Saldo em aberto</dt><dd>{money(finance.outstandingCents)}</dd>
      <dt>Sinal pendente</dt><dd>{money(finance.depositOutstandingCents)}</dd>
      <dt>Custo total</dt><dd>{money(finance.directCostCents)}</dd>
      <dt>Lucro bruto</dt><dd>{money(finance.grossProfitCents)}</dd>
      <dt>Margem bruta</dt><dd>{finance.grossMarginPct === null ? 'A apurar' : `${finance.grossMarginPct.toLocaleString('pt-BR')}%`}</dd>
    </dl>
    {finance.claraPix && <div>
      <h5>Pix de homologação (sem dinheiro real)</h5>
      <p>{finance.claraPix.status === "confirmed" ? "Sinal confirmado na simulação" : "Cobrança simulada pendente"}: {money(finance.claraPix.amountCents)}</p>
      <small>Referência: {finance.claraPix.reference}</small>
      {finance.claraPix.status === "pending" && <form onSubmit={(event) => { event.preventDefault(); void save("clara-pix-simulate", {}, event.currentTarget); }}>
        <button type="submit" className="btn" disabled={saving}>Simular recebimento do sinal</button>
      </form>}
      {finance.claraPix.confirmedAt && <p>Prazo mínimo: {finance.claraPix.deadlineHours}h a partir de {new Date(finance.claraPix.confirmedAt).toLocaleString("pt-BR")}</p>}
    </div>}
    {finance.canRecordCost && <form onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const fields = new FormData(form);
      void save('direct-costs', { title: fields.get('title'), amount: fields.get('amount') }, form);
    }}>
      <label>Descrição do custo <input name="title" required /></label>
      <label>Valor do custo (R$) <input name="amount" type="number" step="0.01" min="0.01" required /></label>
      <button type="submit" className="btn" disabled={saving}>Lançar custo direto</button>
    </form>}
    {finance.directCosts.map((cost) => <p key={cost.id}>{cost.title} · {money(cost.amount_cents)} · {cost.actor} · {new Date(cost.created_at).toLocaleString('pt-BR')}</p>)}
    {finance.lines.filter((line) => !line.product_id).map((line) => <div key={line.id}><p>{line.item_name} · {line.ordered_qty} un · custo unitário: {line.unit_cost_cents === null ? 'A apurar' : money(line.unit_cost_cents)}</p>{finance.canRecordCost && <form onSubmit={(event) => { event.preventDefault(); void saveLineCost(line.id, event.currentTarget); }}><label>Custo unitário (R$) <input name="unitCost" type="number" step="0.01" min="0" required /></label><button type="submit" className="btn" disabled={saving}>Registrar custo</button></form>}</div>)}
    {finance.canAuthorizeException && finance.depositOutstandingCents > 0 && !finance.productionException && <form onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      void save('production-exception', { reason: new FormData(form).get('reason') }, form);
    }}>
      <label>Motivo da exceção de sinal <input name="reason" required /></label>
      <button type="submit" className="btn" disabled={saving}>Autorizar produção sem sinal</button>
    </form>}
    {finance.exceptionHistory.map((item) => <p key={item.id}>Exceção de sinal · {item.reason} · {item.actor} · {new Date(item.created_at).toLocaleString('pt-BR')}</p>)}
  </section>;
}
