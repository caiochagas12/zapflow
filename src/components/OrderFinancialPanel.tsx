import { useEffect, useState } from 'react';

type Finance = {
  receivedCents: number;
  cardCaptured?: boolean;
  cardReview?: boolean;
  outstandingCents: number;
  depositOutstandingCents: number;
  directCostCents: number | null;
  grossProfitCents: number | null;
  grossMarginPct: number | null;
  claraPix?: { billingType: "PIX" | "CREDIT_CARD"; netReceivedCents?: number | null; feeCents?: number | null; capturedAt: string | null; provider: "simulated" | "asaas_sandbox"; reference: string; status: "pending" | "confirmed"; amountCents: number; confirmedAt: string | null; deadlineHours: number; providerStatus?: string; providerPaymentId?: string | null; configured?: boolean; createAttempted?: boolean; confirmAttempted?: boolean; artworkPending?: boolean };
  canRecordCost: boolean;
  canAuthorizeException: boolean;
  productionException: { id: string } | null;
  directCosts: { id: string; title: string; amount_cents: number; actor: string; created_at: string }[];
  lines: { id: string; item_name: string; ordered_qty: number; product_id: string | null; unit_cost_cents: number | null; cost_status: string }[];
  exceptionHistory: { id: string; reason: string; actor: string; created_at: string }[];
};

type PixQr = { encodedImage: string; payload: string; expiresAt: string };

const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = (cents: number | null) => cents === null ? 'A apurar' : currency.format(cents / 100);
const sandboxStatus: Record<string, string> = { NOT_CREATED: 'Ainda não gerada', CREATING: 'Criando cobrança', RECOVERY: 'Criação inconclusiva; consulte sem recriar', PENDING: 'Aguardando pagamento', CONFIRMED: 'Aguardando recebimento definitivo', RECEIVED: 'Recebido pelo provedor', OVERDUE: 'Vencida', REVIEW: 'Revisão humana', UNAVAILABLE: 'Consulta indisponível; tente novamente' };

export default function OrderFinancialPanel({ orderId, active = true }: { orderId: string; active?: boolean }) {
  const [finance, setFinance] = useState<Finance | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pixQr, setPixQr] = useState<PixQr | null>(null);
  const [qrCopied, setQrCopied] = useState(false);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const url = `/api/orders/${orderId}`;

  useEffect(() => {
    setPixQr(null);
    setCheckoutUrl(null);
    setFinance(null);
    if (!active) return;
    const controller = new AbortController();
    fetch(`${url}/financial`, { signal: controller.signal }).then(async (response) => {
      if (response.status === 403) return;
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setFinance(data);
    }).catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [url, active]);

  useEffect(() => {
    if (!pixQr) return;
    const timer = setTimeout(() => setPixQr(null), Math.min(60000, Math.max(0, new Date(pixQr.expiresAt).getTime() - Date.now())));
    return () => clearTimeout(timer);
  }, [pixQr]);

  useEffect(() => {
    if (!checkoutUrl) return;
    const timer = setTimeout(() => setCheckoutUrl(null), 60000);
    return () => clearTimeout(timer);
  }, [checkoutUrl]);

  async function save(resource: string, body: object, form: HTMLFormElement) {
    setPixQr(null);
    setQrCopied(false);
    setCheckoutUrl(null);
    setError('');
    setSaving(true);
    try {
      const response = await fetch(`${url}/${resource}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const { pixQr: nextQr, ...summary } = result;
      if (resource === 'clara-asaas-sync' && summary.claraPix?.checkoutUrl) {
        setCheckoutUrl(summary.claraPix.checkoutUrl);
        delete summary.claraPix.checkoutUrl;
      }
      setFinance((current) => current && { ...current, ...summary });
      if (resource === 'clara-asaas-qr' && nextQr) setPixQr(nextQr);
      form.reset();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Falha ao salvar.');
      if (resource.startsWith('clara-asaas-')) {
        try {
          const response = await fetch(url + '/financial');
          if (response.ok) setFinance(await response.json());
        } catch {}
      }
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
      <dt>{finance.cardCaptured ? "Saldo ainda não recebido" : "Saldo em aberto"}</dt><dd>{money(finance.outstandingCents)}</dd>
      {finance.cardCaptured && finance.claraPix && <><dt>Saldo restante do cliente</dt><dd>{money(Math.max(0, finance.outstandingCents - finance.claraPix.amountCents))}</dd></>}
      <dt>{finance.cardCaptured || finance.cardReview ? "Sinal" : "Sinal pendente"}</dt><dd>{finance.cardReview ? "Cartão em revisão humana" : finance.cardCaptured ? "Cartão aprovado; aguardando liquidação" : money(finance.depositOutstandingCents)}</dd>
      <dt>Custo total</dt><dd>{money(finance.directCostCents)}</dd>
      <dt>Lucro bruto</dt><dd>{money(finance.grossProfitCents)}</dd>
      <dt>Margem bruta</dt><dd>{finance.grossMarginPct === null ? 'A apurar' : `${finance.grossMarginPct.toLocaleString('pt-BR')}%`}</dd>
    </dl>
    {finance.claraPix?.provider === "simulated" && <div>
      <h5>Pix de homologação (sem dinheiro real)</h5>
      <p>{finance.claraPix.status === "confirmed" ? "Sinal confirmado na simulação" : finance.claraPix.artworkPending ? "Aguardando aprovação humana da arte" : "Cobrança simulada pendente"}: {money(finance.claraPix.amountCents)}</p>
      <small>Referência: {finance.claraPix.reference}</small>
      {finance.claraPix.status === "pending" && !finance.claraPix.artworkPending && <form onSubmit={(event) => { event.preventDefault(); void save("clara-pix-simulate", {}, event.currentTarget); }}>
        <button type="submit" className="btn" disabled={saving}>Simular recebimento do sinal</button>
      </form>}
      {finance.claraPix.confirmedAt && <p>Prazo mínimo: {finance.claraPix.deadlineHours}h a partir de {new Date(finance.claraPix.confirmedAt).toLocaleString("pt-BR")}</p>}
    </div>}
    {finance.claraPix?.provider === "asaas_sandbox" && <div>
      <h5>Asaas Sandbox — {finance.claraPix.billingType === "CREDIT_CARD" ? "Cartão de crédito" : "Pix"} de teste</h5>
      <p>{finance.cardReview ? "Sinal em revisão" : finance.cardCaptured ? "Sinal aprovado no cartão" : finance.claraPix.status === "confirmed" ? "Sinal recebido no Sandbox" : finance.claraPix.artworkPending ? "Aguardando aprovação humana da arte" : "Sinal pendente no Sandbox"}: {money(finance.claraPix.amountCents)}</p>
      {finance.claraPix.billingType === "CREDIT_CARD" && finance.claraPix.status === "confirmed" && (finance.claraPix.netReceivedCents == null || finance.claraPix.feeCents == null ?
        <p role="status">Taxa aguardando conciliação.</p> : <dl>
          <dt>Taxa do cartão</dt><dd>{money(finance.claraPix.feeCents)}</dd>
          <dt>Sinal líquido no caixa</dt><dd>{money(finance.claraPix.netReceivedCents)}</dd>
        </dl>)}
      <small>Referência: {finance.claraPix.reference}</small>
      <p>Estado do provedor: {sandboxStatus[finance.claraPix.providerStatus || 'NOT_CREATED'] || 'Revisão humana'}</p>
      {finance.claraPix.providerPaymentId && <small>Identificador Asaas: {finance.claraPix.providerPaymentId}</small>}
      {!finance.claraPix.configured && <p>Configuração Sandbox pendente ou desativada. Nenhum dinheiro real será movimentado.</p>}
      {finance.claraPix.configured && !finance.claraPix.artworkPending && (finance.claraPix.status === "pending" || finance.claraPix.billingType === "CREDIT_CARD") && finance.claraPix.providerStatus !== "REVIEW" && <>
        <form onSubmit={(event) => { event.preventDefault(); void save("clara-asaas-sync", {}, event.currentTarget); }}>
          <button type="submit" className="btn" disabled={saving}>{finance.claraPix.createAttempted ? "Consultar Asaas Sandbox" : "Gerar cobrança no Asaas Sandbox"}</button>
        </form>
        {finance.claraPix.billingType === "CREDIT_CARD" && checkoutUrl && finance.claraPix.providerStatus === "PENDING" && <p>
          <a className="btn" href={checkoutUrl} target="_blank" rel="noopener noreferrer">Abrir pagamento de teste no Asaas</a>
          <small> Apenas dados fictícios de teste, nunca dados de cartão real.</small>
        </p>}
        {finance.claraPix.billingType === "PIX" && finance.claraPix.providerPaymentId && finance.claraPix.providerStatus === "PENDING" && !finance.claraPix.confirmAttempted && <>
          <form onSubmit={(event) => { event.preventDefault(); void save("clara-asaas-qr", {}, event.currentTarget); }}>
            <button type="submit" className="btn" disabled={saving}>Exibir QR Pix de teste</button>
          </form>
          {pixQr && <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 20, padding: '16px 0' }}>
            <img src={'data:image/png;base64,' + pixQr.encodedImage} alt="QR Code Pix Sandbox de teste" width={220} height={220} style={{ maxWidth: '100%', height: 'auto' }} />
            <div style={{ flex: '1 1 240px', minWidth: 0 }}>
              <p><strong>Asaas Sandbox · Não pague em um banco real.</strong></p>
              <label>Pix copia e cola de teste <textarea readOnly rows={3} value={pixQr.payload} onFocus={(event) => event.currentTarget.select()} style={{ width: '100%' }} /></label>
              <button type="button" className="btn" onClick={async () => {
                setQrCopied(false);
                try { await navigator.clipboard.writeText(pixQr.payload); setQrCopied(true); }
                catch { setError('Selecione e copie o código manualmente.'); }
              }}>Copiar código de teste</button>
              {qrCopied && <p role="status">Código de teste copiado.</p>}
              <p><small>Válido até {new Date(pixQr.expiresAt).toLocaleString('pt-BR')}. Exibição por até 1 minuto.</small></p>
            </div>
          </div>}
        </>}
        {finance.claraPix.billingType === "PIX" && finance.claraPix.providerPaymentId && finance.claraPix.providerStatus === "PENDING" && !finance.claraPix.confirmAttempted && <form onSubmit={(event) => { event.preventDefault(); void save("clara-asaas-confirm-test", {}, event.currentTarget); }}>
          <button type="submit" className="btn" disabled={saving}>Confirmar pagamento de teste no Asaas</button>
        </form>}
      </>}
      {finance.claraPix.providerStatus === "REVIEW" && <p role="alert">Cobrança em revisão humana.</p>}
      {(finance.claraPix.capturedAt || finance.claraPix.confirmedAt) && <p>Prazo mínimo: {finance.claraPix.deadlineHours}h a partir de {new Date(finance.claraPix.capturedAt || finance.claraPix.confirmedAt!).toLocaleString("pt-BR")}</p>}
      <small>Somente teste: não transfira dinheiro real.</small>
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
    {finance.canAuthorizeException && finance.depositOutstandingCents > 0 && !finance.cardCaptured && !finance.cardReview && !finance.productionException && <form onSubmit={(event) => {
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
