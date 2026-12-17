import React, { useEffect, useState } from 'react';
import type { OrderItem } from '../types';

type HistoryEntry = { id: string; field: string; before: string; after: string; created_at: string; item_name?: string };

export default function OrderTechnicalPanel({ order, responsibleLabel, hidden }: { order: OrderItem; responsibleLabel?: string; hidden?: boolean }) {
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [specs, setSpecs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [fetchedResponsible, setFetchedResponsible] = useState('');
  useEffect(() => {
    let active = true;
    fetch(`/api/orders/${encodeURIComponent(order.id)}/technical`)
      .then((r) => r.ok ? r.json() : Promise.reject())
      .then((result) => { if (active) { setHistory(result.history || []); setSpecs(result.specs || {}); setCanEdit(Boolean(result.canEdit)); setLoaded(true); } })
      .catch(() => { if (active) setMessage('Não foi possível carregar as especificações técnicas.'); });
    return () => { active = false; };
  }, [order.id]);
  useEffect(() => {
    if (!order.responsible_id || responsibleLabel) return;
    fetch('/api/rede/pessoas?escopo=unidade').then((response) => response.ok ? response.json() : null)
      .then((result) => setFetchedResponsible(result?.pessoas?.find((person: { id: string; nome: string }) => person.id === order.responsible_id)?.nome || ''))
      .catch(() => {});
  }, [order.responsible_id, responsibleLabel]);
  const save = async (lineId: string) => {
    setBusy(true); setMessage('');
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(order.id)}/lines/${encodeURIComponent(lineId)}/technical`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ specification: specs[lineId] || '' }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || 'Falha ao salvar.');
      setHistory(result.history || []); setMessage('Especificação salva.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Falha ao salvar.'); }
    finally { setBusy(false); }
  };
  return <section hidden={hidden} className="order-technical-panel" aria-label="Ficha técnica do pedido">
    <h4>Ficha técnica</h4>
    <dl className="kb-technical-grid">
      <dt>Prazo</dt><dd>{order.deadline_at?.slice(0, 10) || 'Sem prazo definido'}</dd>
      <dt>Evento</dt><dd>{order.event_date?.slice(0, 10) || 'Sem evento informado'}</dd>
      <dt>Responsável</dt><dd>{responsibleLabel || fetchedResponsible || order.responsible_name || 'Sem responsável'}</dd>
      <dt>Prioridade</dt><dd>{order.production_priority || 'normal'}</dd>
      <dt>Entrega</dt><dd>{[order.logistics_state === 'entrega' ? 'Entrega' : order.logistics_state === 'entregue' ? 'Entregue' : 'Retirada', order.expected_delivery_at && `Previsão ${order.expected_delivery_at.slice(0, 10)}`, order.delivery_address, order.delivery_instructions].filter(Boolean).join(' · ')}</dd>
    </dl>
    {order.items?.map((line) => <label key={line.id}>{line.item_name}
      <textarea value={loaded ? specs[line.id] || '' : ''} readOnly={!canEdit || !loaded} onChange={(event) => setSpecs((current) => ({ ...current, [line.id]: event.target.value }))} rows={3} maxLength={4000} />
      {canEdit && <button type="button" className="btn" disabled={busy || !loaded} onClick={() => void save(line.id)}>Salvar especificação</button>}
    </label>)}
    {message && <p role="status">{message}</p>}
    <h4>Histórico técnico</h4>
    {history.length ? history.map((entry) => <p key={entry.id}>{entry.item_name ? `${entry.item_name} · ` : ''}{entry.field}: {entry.before || 'vazio'} → {entry.after || 'vazio'} · {new Date(entry.created_at).toLocaleString('pt-BR')}</p>) : <p>Sem alterações registradas.</p>}
  </section>;
}
