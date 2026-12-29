import React, { useEffect, useMemo, useState } from 'react';
import { MaisItens, useAosPoucos } from './ui/AosPoucos';
import { CarteiraPainel } from './Carteira';
import { ComissoesPainel } from './Comissoes';
import {
  ArrowDownUp,
  ChevronRight,
  Crown,
  Download,
  Hourglass,
  Plus,
  Repeat,
  Search,
  ShoppingBag,
  Sparkles,
  Target,
  UserRound,
  UsersRound,
  X,
} from 'lucide-react';
import type { BootstrapData, Contact, OrderItem } from '../types';
import { CHANNELS, ChannelId, ChannelMark, ChannelTag, brl, channelOf, cleanName, fmtPhone, initials, pct, relTime } from './origin';
import { AtlasOrderSegments } from './AtlasNavigation';
import { CustomerSheet360 } from './CustomerSheet360';
import { telefoneCasaComBusca } from '../lib/busca-telefone';

// O status é o ciclo do cliente, calculado no servidor (carteira.mjs): o mesmo da carteira e da Gestão.
type Status = 'lead' | 'ativo' | 'em_risco' | 'inativo' | 'perdido';
type Filter = 'todos' | Status;
type Sort = 'recentes' | 'ltv' | 'nome';

type Row = {
  c: Contact;
  orders: OrderItem[];
  revenue: number;
  status: Status;
  channel: ChannelId;
  lastActivity: string;
  ticket: number;
  orderCount: number;
  firstPurchaseDate?: string;
  lastPurchaseDate?: string;
  daysSincePurchase?: number;
};

const STATUS_META: Record<Status, { label: string; tone: string }> = {
  lead: { label: 'Sem pedidos', tone: 'neutro' },
  ativo: { label: 'Ativo', tone: 'menta' },
  em_risco: { label: 'Em risco', tone: 'coral' },
  inativo: { label: 'Inativo', tone: 'azul' },
  perdido: { label: 'Perdido', tone: 'neutro' },
};

const MANUAL_ORIGINS: { label: string; source: string; medium: string }[] = [
  { label: 'Indicação', source: 'indicacao', medium: 'referral' },
  { label: 'Instagram', source: 'instagram', medium: 'social' },
  { label: 'Google', source: 'google', medium: 'organic' },
  { label: 'Site', source: 'site', medium: 'site' },
  { label: 'Loja física', source: 'loja-fisica', medium: 'offline' },
];

const DAY = 86400000;

function buildRows(data: BootstrapData): Row[] {
  const byId = new Map<string, OrderItem[]>();
  const finByContact = data.unifiedMetrics?.byContactFinancial || {};
  for (const o of data.orders) {
    if (o.op_stage === 'cancelado') continue;
    if (o.contact_id) (byId.get(o.contact_id) || byId.set(o.contact_id, []).get(o.contact_id)!).push(o);
  }
  return data.contacts.map((c) => {
    const orders = [...(byId.get(c.id) || [])].sort((a, b) => b.created_at.localeCompare(a.created_at));
    const fin = finByContact[c.id];
    const fromOrders = orders.reduce((s, o) => s + (Number(o.total_amount) || 0), 0);
    // Usa faturado/pedidos reais — nunca inventa receita apenas por stage === 'fechado'!
    const revenue = fin ? fin.billedBrl : fromOrders;
    const purchase = data.customerPurchases?.available ? data.customerPurchases.byContact[c.id] : undefined;
    const lastActivity = [c.last_message_at, orders[0]?.created_at, c.created_at].filter(Boolean).sort().pop() as string;
    const status: Status = purchase?.status || 'lead';
    const purchases = purchase?.orderCount || 0;
    return {
      c,
      orders,
      revenue,
      status,
      channel: channelOf({ source: c.origin_source, medium: c.origin_medium, gclid: c.origin_gclid }),
      lastActivity,
      ticket: purchases ? revenue / purchases : 0,
      orderCount: purchases,
      firstPurchaseDate: purchase?.firstPurchaseDate,
      lastPurchaseDate: purchase?.lastPurchaseDate,
      daysSincePurchase: purchase?.daysSincePurchase,
    };
  });
}

export function CustomersModule({
  data,
  veValores,
  podeCriar,
  podeEditar,
  podeExcluir,
  reload,
  toast,
  openChat,
  newOrderFor,
  openProposals,
  abrirClienteId,
  onAbriuCliente,
}: {
  data: BootstrapData;
  veValores: boolean;
  podeCriar: boolean;
  podeEditar: boolean;
  podeExcluir: boolean;
  reload: () => Promise<void> | void;
  toast: (m: string) => void;
  openChat: (contactId: string) => void;
  newOrderFor: (name: string, contactId?: string) => void;
  openProposals?: () => void;
  abrirClienteId?: string | null;
  onAbriuCliente?: () => void;
}) {
  const [sub, setSub] = useState<'carteira' | 'continuidade' | 'comissoes' | 'segmentos'>('carteira');
  useEffect(()=>{if(sub!=='carteira')setSub('carteira')},[sub]);
  const [filter, setFilter] = useState<Filter>('todos');
  const [channelFilter, setChannelFilter] = useState<ChannelId | 'todos'>('todos');
  useEffect(() => {
    if (filter !== 'todos' && filter !== 'ativo' && filter !== 'inativo') setFilter('todos');
    if (channelFilter !== 'todos') setChannelFilter('todos');
  }, [filter, channelFilter]);
  const [sort, setSort] = useState<Sort>('recentes');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(abrirClienteId || null);
  useEffect(() => {
    if (!abrirClienteId) return;
    setOpenId(abrirClienteId);
    onAbriuCliente?.();
  }, [abrirClienteId, onAbriuCliente]);
  const [creating, setCreating] = useState(false);
  const [segmentIds, setSegmentIds] = useState<{ label: string; ids: Set<string> } | null>(null);

  const allRows = useMemo(() => buildRows(data), [data]);
  const available = data.customerPurchases?.available === true;
  const rows = useMemo(() => available ? allRows.filter(r=>r.orderCount>0) : [],[allRows,available]);

  const stats = useMemo(() => {
    const buyers = rows.filter((r) => r.status !== 'lead');
    const revenue = buyers.reduce((s, r) => s + r.revenue, 0);
    const recurring = rows.filter((r) => r.orderCount >= 2).length;
    const new30 = rows.filter((r) => Date.now() - new Date(r.c.created_at).getTime() <= 30 * DAY).length;
    const count = (s: Status) => rows.filter((r) => r.status === s).length;
    return {
      total: rows.length,
      buyers: buyers.length,
      revenue,
      ltv: buyers.length ? revenue / buyers.length : 0,
      recurring,
      new30,
      counts: { todos: rows.length, lead: count('lead'), ativo: count('ativo'), em_risco: count('em_risco'), inativo: count('inativo'), perdido: count('perdido') } as Record<Filter, number>,
    };
  }, [rows]);

  const kpiRows=rows.filter(r=>filter==='todos'||r.status===filter);
  const repeatCount=kpiRows.filter(r=>r.orderCount>=2).length;
  const currentMonth=data.customerPurchases?.asOfDate?.slice(0,7);
  const hasFirstPurchaseDates=!!currentMonth && kpiRows.every(r=>!!r.firstPurchaseDate);
  const newBuyers=hasFirstPurchaseDates?kpiRows.filter(r=>r.firstPurchaseDate?.slice(0,7)===currentMonth).length:null;
  const kpiScope=filter==='ativo'?'Ativos':filter==='inativo'?'Inativos':'Todos';
  const channelsPresent = useMemo(() => {
    const m = new Map<ChannelId, number>();
    for (const r of rows) m.set(r.channel, (m.get(r.channel) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = rows.filter((r) => {
      if (segmentIds && !segmentIds.ids.has(r.c.id)) return false;
      if (filter !== 'todos' && r.status !== filter) return false;
      if (channelFilter !== 'todos' && r.channel !== channelFilter) return false;
      if (!q) return true;
      return telefoneCasaComBusca(r.c.phone, q) || [r.c.name, r.c.phone, r.c.email, r.c.city, r.c.origin_campaign, ...(r.c.dossier?.tags || [])].some((v) => String(v || '').toLowerCase().includes(q));
    });
    list = list.sort((a, b) =>
      sort === 'ltv' ? b.revenue - a.revenue : sort === 'nome' ? cleanName(a.c.name).localeCompare(cleanName(b.c.name)) : b.lastActivity.localeCompare(a.lastActivity)
    );
    return list;
  }, [rows, filter, channelFilter, query, sort, segmentIds]);
  const pagina = useAosPoucos(visible, 60, [filter, channelFilter, query, sort, segmentIds]);

  const segments = useMemo(() => {
    const buyers = rows.filter((r) => r.revenue > 0).sort((a, b) => b.revenue - a.revenue);
    const vipCut = Math.max(1, Math.ceil(buyers.length * 0.2));
    const defs = [
      { id: 'vip', label: 'VIP', desc: 'Os 20% que mais compraram', Icon: Crown, tone: 'sol', list: buyers.slice(0, vipCut) },
      { id: 'rec', label: 'Recorrentes', desc: 'Dois pedidos ou mais', Icon: Repeat, tone: 'azul', list: rows.filter((r) => r.orderCount >= 2) },
      { id: 'novos', label: 'Novos', desc: 'Entraram nos últimos 30 dias', Icon: Sparkles, tone: 'menta', list: rows.filter((r) => Date.now() - new Date(r.c.created_at).getTime() <= 30 * DAY) },
      { id: 'risco', label: 'Em risco', desc: 'Parcela atrasada, nota baixa, processo atrasado ou recompra passada', Icon: Hourglass, tone: 'coral', list: rows.filter((r) => r.status === 'em_risco') },
      { id: 'sem', label: 'Ainda sem compra', desc: 'Clientes sem pedidos há mais de 7 dias', Icon: Target, tone: 'lilas', list: rows.filter((r) => r.status === 'lead' && Date.now() - new Date(r.c.created_at).getTime() > 7 * DAY) },
      { id: 'pago', label: 'Vieram de anúncio', desc: 'Origem Google Ads ou Meta Ads', Icon: ShoppingBag, tone: 'neutro', list: rows.filter((r) => r.channel === 'google_ads' || r.channel === 'meta_ads') },
    ];
    return defs.map((d) => ({ ...d, revenue: d.list.reduce((s, r) => s + r.revenue, 0) }));
  }, [rows]);

  const open = openId ? allRows.find((r) => r.c.id === openId) || null : null;

  if (open) {
    return (
      <>
      {available && open.orderCount===0 && <p className="atlas-customers-notice">Contato cadastrado. Ele aparecerá na lista de Clientes após o primeiro pedido válido.</p>}
      <CustomerSheet360
        contact={open.c}
        veValores={veValores}
        podeEditar={podeEditar}
        podeExcluir={podeExcluir}
        orders={open.orders}
        revenue={open.revenue}
        ticket={open.ticket}
        status={open.status}
        statusLabel={STATUS_META[open.status].label}
        statusTone={STATUS_META[open.status].tone}
        channel={open.channel}
        data={data}
        onBack={() => setOpenId(null)}
        reload={reload}
        toast={toast}
        openChat={openChat}
        newOrderFor={newOrderFor}
        openProposals={openProposals}
      />
      </>
    );
  }

  return (
    <div className="atlas-customers">
      {available ? <div className="atlas-catalog-summary atlas-customers-summary atlas-customers-kpis">
        <button className="atlas-catalog-stat-action" type="button" onClick={()=>{setFilter('inativo');setQuery('');setSegmentIds(null);}} aria-label={`Inativos ${data.customerPurchases?.inactiveDays}+ dias: ${stats.counts.inativo}. Ver clientes inativos`}>
          <span>Inativos {data.customerPurchases?.inactiveDays}+</span><strong>{stats.counts.inativo}</strong><small>Base autorizada · Ver inativos</small></button>
        <div><span>Taxa de recompra</span><strong>{kpiRows.length ? `${pct(repeatCount,kpiRows.length).toLocaleString('pt-BR')}%` : '—'}</strong><small>{kpiScope} · {repeatCount} de {kpiRows.length} compradores</small></div>
        <div><span>Novos compradores no mês</span><strong>{newBuyers ?? '—'}</strong><small>{kpiScope} · Primeira compra válida no mês</small></div>
      </div> : <p className="atlas-customers-notice" role="status">Lista de compradores indisponível. É necessário acesso a Clientes e Pedidos.</p>}
      <section className="atlas-customers-panel">
        <header className="atlas-customers-head">
          <h2>{sub==='carteira'?'Lista de clientes':sub==='continuidade'?'Carteira e pós-venda':sub==='comissoes'?'Comissões':'Segmentos'}</h2>
          <div className="atlas-customers-tools">
            {sub==='carteira' && <label className="atlas-order-search">
              <Search size={15} aria-hidden/><input aria-label="Buscar cliente" placeholder="Buscar cliente…" value={query} onChange={e=>setQuery(e.target.value)}/>
              {query && <button className="atlas-customer-clear" type="button" aria-label="Limpar busca" onClick={()=>setQuery('')}><X size={14}/></button>}
            </label>}
            {sub==='carteira' && (
              <button
                className="btn btn-quieto cli-sort"
                type="button"
                onClick={() => setSort(sort === 'recentes' ? (veValores?'ltv':'nome') : sort === 'ltv' ? 'nome' : 'recentes')}
                title="Alternar ordenação"
              >
                <ArrowDownUp size={14} /> {sort === 'recentes' ? 'Mais recentes' : sort === 'ltv' ? 'Maior valor' : 'A–Z'}
              </button>
            )}
            {sub!=='carteira' && veValores && <a className="atlas-order-control" href="/api/customers/export.csv" title="Exportar planilha"><Download size={14}/> Exportar</a>}
            {podeCriar && <button className="atlas-order-control atlas-order-submit" type="button" onClick={()=>setCreating(true)}><Plus size={15}/> Novo cliente</button>}
          </div>
        </header>
      {sub === 'carteira' && available && (
        <div className="atlas-customers-list">
          <div className="cli-filters">
            <AtlasOrderSegments label="Situação do cliente" items={(['todos','ativo','inativo'] as Filter[]).map(f=>({id:f,label:f==='todos'?'Todos':STATUS_META[f as Status].label,count:stats.counts[f]}))} selected={filter} onSelect={id=>setFilter(id as Filter)}/>
            <div className="cli-filters-right">
              <div hidden className="cli-origins" role="group" aria-label="Filtrar por origem">
                <button type="button" className={`cli-origin ${channelFilter === 'todos' ? 'on' : ''}`} onClick={() => setChannelFilter('todos')} title="Todas as origens">
                  Todas
                </button>
                {channelsPresent.map(([ch, n]) => (
                  <button
                    key={ch}
                    type="button"
                    className={`cli-origin icon ${channelFilter === ch ? 'on' : ''}`}
                    onClick={() => setChannelFilter(channelFilter === ch ? 'todos' : ch)}
                    title={`${CHANNELS[ch].label} · ${n}`}
                    aria-label={`${CHANNELS[ch].label} · ${n}`}
                  >
                    <ChannelMark channel={ch} size={24} />
                  </button>
                ))}
              </div>

            </div>
          </div>

          {segmentIds && (
            <div className="cli-segment-on">
              Segmento <strong>{segmentIds.label}</strong> · {visible.length} contatos
              <button type="button" onClick={() => setSegmentIds(null)} aria-label="Remover segmento"><X size={13} /></button>
            </div>
          )}

          <div className={`atlas-customer-table ${veValores?'has-values':''}`} role="table">
            <div className="atlas-customer-row atlas-customer-labels" role="row">
              <span>Cliente</span>
              <span>Situação</span>
              <span className="r">Pedidos</span>
              {veValores && <span className="r">Valor gasto</span>}
              <span className="r">Última compra</span>
              <span />
            </div>
            {visible.length === 0 && <div className="trk-empty-line">Nenhum contato com esses filtros.</div>}
            {pagina.itens.map((r) => (
              <button key={r.c.id} type="button" className="atlas-customer-row" role="row" onClick={() => setOpenId(r.c.id)}>
                <span className="cli-who">
                  <span className="atlas-customer-avatar">{initials(r.c.name)}</span>
                  <span>
                    <strong>{cleanName(r.c.name)}</strong>
                    <em className="mono">{fmtPhone(r.c.phone)}{r.c.city ? ` · ${r.c.city}` : ''}</em>
                  </span>
                </span>
                <span hidden className="cli-origin-cell">
                  <ChannelTag channel={r.channel} />
                  {r.c.origin_campaign && <em>{r.c.origin_campaign}</em>}
                </span>
                <span>
                  <span className={`cli-status tom-${STATUS_META[r.status].tone}`}>
                    <i />
                    {STATUS_META[r.status].label}
                  </span>
                </span>
                <span className="r mono">{r.orderCount}</span>
                {veValores && <span className="r mono strong">{r.revenue > 0 ? brl(r.revenue) : '—'}</span>}
                <span className="r cli-when">{r.lastPurchaseDate?.split('-').reverse().join('/') || '—'}</span>
                <span className="cli-chev"><ChevronRight size={15} /></span>
              </button>
            ))}
            <MaisItens resta={pagina.resta} total={pagina.total} passo={pagina.passo} onMais={pagina.mais} />
          </div>
        </div>
      )}

      {sub === 'comissoes' && <ComissoesPainel />}
      {sub === 'continuidade' && <CarteiraPainel abrirCliente={(id) => setOpenId(id)} abrirPropostas={openProposals} />}

      {sub === 'segmentos' && (
        <div className="cli-segments">
          {segments.map((s) => (
            <article className="cli-seg" key={s.id}>
              <header>
                <span className={`orig-mark tom-${s.tone}`} style={{ width: 40, height: 40 }}>
                  <s.Icon size={18} />
                </span>
                <div>
                  <strong>{s.label}</strong>
                  <span>{s.desc}</span>
                </div>
              </header>
              <div className="cli-seg-nums">
                <div>
                  <span>Contatos</span>
                  <strong className="mono">{s.list.length}</strong>
                </div>
                <div>
                  <span>Receita</span>
                  <strong className="mono">{s.revenue > 0 ? brl(s.revenue, true) : '—'}</strong>
                </div>
              </div>
              <footer>
                <div className="cli-stack">
                  {s.list.slice(0, 5).map((r) => (
                    <span key={r.c.id} className="trk-avatar sm" title={cleanName(r.c.name)}>{initials(r.c.name)}</span>
                  ))}
                  {s.list.length === 0 && <span className="cli-seg-empty">ninguém aqui</span>}
                </div>
                <button
                  className="btn btn-quieto"
                  type="button"
                  disabled={s.list.length === 0}
                  onClick={() => {
                    setSegmentIds({ label: s.label, ids: new Set(s.list.map((r) => r.c.id)) });
                    setFilter('todos');
                    setChannelFilter('todos');
                    setSub('carteira');
                  }}
                >
                  Ver lista <ChevronRight size={14} />
                </button>
              </footer>
            </article>
          ))}
        </div>
      )}

      </section>
      {creating && podeCriar && <NewCustomerDrawer onClose={() => setCreating(false)} reload={reload} toast={toast} onCreated={(id) => setOpenId(id)} />}
    </div>
  );
}

function NewCustomerDrawer({
  onClose,
  reload,
  toast,
  onCreated,
}: {
  onClose: () => void;
  reload: () => Promise<void> | void;
  toast: (m: string) => void;
  onCreated: (id: string) => void;
}) {
  const [f, setF] = useState({ name: '', phone: '', email: '', city: '', doc: '', notes: '', origin: '' });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!f.name.trim() || !f.phone.trim()) return toast('Nome e telefone são obrigatórios.');
    setSaving(true);
    const o = MANUAL_ORIGINS.find((m) => m.source === f.origin);
    const r = await fetch('/api/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...f, origin_source: o?.source || '', origin_medium: o?.medium || '' }),
    });
    const j = await r.json();
    setSaving(false);
    if (!r.ok) return toast(j.error || 'Não foi possível cadastrar.');
    toast('Cliente cadastrado.');
    await reload();
    onClose();
    onCreated(j.id);
  };
  return (
    <div className="zf-drawer-veil" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="zf-drawer" role="dialog" aria-label="Novo cliente">
        <header className="zf-drawer-head">
          <div>
            <h3>Novo cliente</h3>
            <p>Entra na carteira e já aparece em Conversas</p>
          </div>
          <button className="trk-icon-btn" type="button" aria-label="Fechar" onClick={onClose}><X size={16} /></button>
        </header>
        <div className="zf-drawer-body">
          <div className="trk-form-grid">
            <label className="trk-field trk-field-wide"><span>Nome</span><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label className="trk-field"><span>WhatsApp</span><input className="input mono" placeholder="11 99999-9999" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
            <label className="trk-field"><span>E-mail</span><input className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
            <label className="trk-field"><span>CPF / CNPJ</span><input className="input mono" value={f.doc} onChange={(e) => setF({ ...f, doc: e.target.value })} /></label>
            <label className="trk-field"><span>Cidade</span><input className="input" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>
          </div>
          <div className="trk-field">
            <span>Como chegou</span>
            <div className="cli-chips">
              {MANUAL_ORIGINS.map((o) => (
                <button key={o.source} type="button" className={`cli-chip ${f.origin === o.source ? 'on' : ''}`} onClick={() => setF({ ...f, origin: f.origin === o.source ? '' : o.source })}>
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          <label className="trk-field"><span>Anotações</span><textarea className="textarea" rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        </div>
        <footer className="zf-drawer-foot">
          <button className="btn btn-quieto" type="button" onClick={onClose}>Cancelar</button>
          <button className="btn btn-acao" type="button" disabled={saving} onClick={save}><Plus size={14} /> Cadastrar</button>
        </footer>
      </aside>
    </div>
  );
}
