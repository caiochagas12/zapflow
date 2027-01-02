import OrderFinancialPanel from './OrderFinancialPanel';
import OrderTechnicalPanel from './OrderTechnicalPanel';
import OrderExchangePanel from './OrderExchangePanel';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './ui/button';
import { MaisItens } from './ui/AosPoucos';
import { NewOrderForm } from './NewOrderForm';
import { AtlasOrderSegments } from './AtlasNavigation';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Briefcase,
  Building2,
  CalendarDays,
  CircleAlert,
  Clock3,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  Flame,
  FileText,
  Globe,
  GripVertical,
  History,
  MessageSquare,
  Package,
  Truck,
  PawPrint,
  Pencil,
  Plus,
  Scissors,
  Search,
  ShoppingBag,
  Stethoscope,
  Trash2,
  UtensilsCrossed,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import type { BootstrapData, Contact, KanbanHistoryItem, OrderItem } from '../types';
import { EnergyBar, RingGauge, SegmentBlocks } from './BentoWidgets';
import { emitZapFlowSync } from '../lib/liveSync';
import { telefoneCasaComBusca } from '../lib/busca-telefone';

const KANBAN_MIME = 'application/x-zapflow-kanban';

const artworkStatusLabel: Record<string, string> = {
  pending: 'Aguardando aprovação',
  approved: 'Aprovada',
  rejected: 'Rejeitada',
  revision_requested: 'Revisão solicitada',
};

type ClaraPixStatus = 'not_applicable' | 'awaiting_art' | 'ready' | 'sent' | 'uncertain' | 'blocked' | 'unavailable' | 'homologation_awaiting_art' | 'homologation_ready' | 'homologation_confirmed';
type ArtApprovalSource = 'supplied_ready' | 'customer_approved';
const claraPixLabels: Record<Exclude<ClaraPixStatus, 'not_applicable'>, string> = {
  homologation_awaiting_art: 'Sinal de homologação: aguardando aprovação humana da arte.',
  homologation_ready: 'Arte aprovada. Confira o sinal de homologação na aba Financeiro.',
  homologation_confirmed: 'Sinal confirmado na homologação.',
  awaiting_art: 'Sinal pendente: aguardando aprovação humana da arte.',
  ready: 'Arte aprovada. O sinal de 50% pode ser solicitado.',
  sent: 'Solicitação Pix enviada. Aguarde a confirmação do recebimento.',
  uncertain: 'Envio incerto. Confira a conversa; não reenvie automaticamente.',
  blocked: 'Envio bloqueado. Confira a situação no CRM.',
  unavailable: 'Solicitação Pix indisponível. Confira a situação antes de solicitar.',
};
async function readClaraPixStatus(orderId: string): Promise<ClaraPixStatus> {
  try {
    const response = await fetch(`/api/orders/${orderId}/clara-pix-signal`);
    const result = await response.json();
    if (response.ok && result.ok && (result.status === 'not_applicable' || Object.prototype.hasOwnProperty.call(claraPixLabels, result.status))) return result.status;
  } catch { /* fail closed */ }
  return 'unavailable';
}

type ArtworkSendStatus = 'ready' | 'sending' | 'sent' | 'uncertain' | 'blocked' | 'unavailable';
type ArtworkSendState = { status: ArtworkSendStatus; simulated: boolean };
const artworkSendLabels: Record<ArtworkSendStatus, string> = {
  ready: 'Arte pronta para envio.',
  sending: 'Envio da arte em andamento. Aguarde.',
  sent: 'Arte enviada para aprovação. Aguardando retorno do cliente.',
  uncertain: 'Resultado do envio incerto. Confira a conversa antes de qualquer ação.',
  blocked: 'Envio da arte bloqueado.',
  unavailable: 'Envio para aprovação indisponível.',
};

async function readArtworkSendState(path: string, method: 'GET' | 'POST' = 'GET'): Promise<ArtworkSendState> {
  try {
    const response = await fetch(path, method === 'POST' ? {method,headers:{'Content-Type':'application/json'},body:'{}'} : {});
    const result = await response.json();
    if (response.ok && result.ok && Object.prototype.hasOwnProperty.call(artworkSendLabels, result.status)) {
      if (method === 'POST' && result.status === 'ready') return {status:'uncertain',simulated:result.simulated === true};
      return {status:result.status,simulated:result.simulated === true};
    }
  } catch { /* no automatic retry */ }
  return {status:method === 'POST' ? 'uncertain' : 'unavailable',simulated:false};
}

function ArtworkReviewDelivery({orderId,versionId,disabled}:{orderId:string;versionId:string;disabled:boolean}) {
  const path = `/api/orders/${orderId}/artwork/${versionId}/send-for-review`;
  const [state,setState] = useState<ArtworkSendState | null>(null);
  const active = useRef(false);
  useEffect(() => {
    let mounted = true;
    void readArtworkSendState(path).then(result => { if (mounted) setState(result); });
    return () => { mounted = false; };
  }, [path]);
  const send = async () => {
    if (disabled || active.current || state?.status !== 'ready') return;
    active.current = true;
    setState({...state,status:'sending'});
    try {
      const current = await readArtworkSendState(path);
      if (current.status !== 'ready') {setState(current);return;}
      const result = await readArtworkSendState(path,'POST');
      setState({...result,simulated:current.simulated || result.simulated});
    } finally {active.current = false;}
  };
  if (!state) return null;
  const label = state.simulated
    ? '[TESTE] ' + (state.status === 'sent' ? 'Envio de arte registrado para aprovação. Aguardando retorno do cliente.' : artworkSendLabels[state.status])
    : artworkSendLabels[state.status];
  return <div><span role="status">{label}</span>{state.status === 'ready' && <button type="button" className="btn" disabled={disabled} onClick={() => void send()}>Enviar arte para aprovação</button>}</div>;
}

const fmtMoney = (v: number) =>
  Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 });

const fmtDateTime = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16);
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

interface Props {
  data: BootstrapData;
  setData: React.Dispatch<React.SetStateAction<BootstrapData | null>>;
  view: 'kanban' | 'pedidos' | 'calendario';
  veValores: boolean;
  podeEditarLogistica: boolean;
  podeDuplicarPedido: boolean;
  funnelMode: 'comercial' | 'operacional';
  setFunnelMode: (m: 'comercial' | 'operacional') => void;
  showNewOrder: boolean;
  setShowNewOrder: React.Dispatch<React.SetStateAction<boolean>>;
  ordContactId: string;
  setOrdContactId: (id:string)=>void;
  ordCustomer: string;
  setOrdCustomer: (v: string) => void;
  ordProdId: string;
  setOrdProdId: (v: string) => void;
  ordQty: string;
  setOrdQty: (v: string) => void;
  ordNotes: string;
  setOrdNotes: (v: string) => void;
  reloadBootstrap: () => Promise<void>;
  toast: (msg: string) => void;
  openChat: (contactId: string) => void;
  openFinance: () => void;
  openInbox: () => void;
}

function boardLines(order: OrderItem) {
  if (order.op_stage !== 'cancelado' && order.production?.mode === 'item' && order.production.lines?.length) {
    return order.production.complete ? order.production.lines.filter(line => Number(line.cancelled_qty || 0) < Number(line.ordered_qty)) : order.production.lines;
  }
}

function effectiveOrderStage(order: OrderItem) {
  return order.production?.order_stage || order.op_stage;
}

export function KanbanModule({
  view,
  veValores,
  podeEditarLogistica,
  podeDuplicarPedido,
  data,
  setData,
  funnelMode,
  setFunnelMode,
  showNewOrder,
  setShowNewOrder,
  ordContactId,
  setOrdContactId,
  ordCustomer,
  setOrdCustomer,
  ordProdId,
  setOrdProdId,
  ordQty,
  setOrdQty,
  ordNotes,
  setOrdNotes,
  reloadBootstrap,
  toast,
  openChat,
  openFinance,
  openInbox,
}: Props) {
  const [editingStages, setEditingStages] = useState(false);
  // Vários funis (V2): o Principal é o de sempre; os outros vêm de /api/funis.
  const [funilAtual, setFunilAtual] = useState('principal');
  const [novoFunil, setNovoFunil] = useState<string | null>(null);
  const funisExtras = (data.funis || []).filter((f) => !f.principal && !f.arquivado);
  const funilExtra = funisExtras.find((f) => f.id === funilAtual) || null;
  const etapasDeFunisExtras = useMemo(() => new Set((data.funis || []).filter((f) => !f.principal).flatMap((f) => f.etapas.map((e) => e.id))), [data.funis]);
  const doFunilAtual = (c: Contact) => (funilExtra ? c.funil_id === funilExtra.id : !c.funil_id || !(data.funis || []).some((f) => f.id === c.funil_id && !f.principal));
  const [newStageLabel, setNewStageLabel] = useState('');
  const [sortMode, setSortMode] = useState<'manual' | 'value_desc' | 'recent'>('manual');
  const [searchQuery, setSearchQuery] = useState('');
  const [showCanceledOrders, setShowCanceledOrders] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyItems, setHistoryItems] = useState<KanbanHistoryItem[]>(data.kanbanHistory || []);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [assetOrder, setAssetOrder] = useState<OrderItem | null>(null);
  const [activeOrderTab, setActiveOrderTab] = useState<'Itens' | 'Produção' | 'Ficha técnica' | 'Financeiro' | 'Arquivos e arte'>('Itens');
  const [assetState, setAssetState] = useState<{ attachments: any[]; personalizations: any[]; artwork: any[] }>({ attachments: [], personalizations: [], artwork: [] });
  const [assetLineId, setAssetLineId] = useState('');
  const [assetPersonalizationId, setAssetPersonalizationId] = useState('');
  const [assetUnit, setAssetUnit] = useState(1);
  const assetLine = assetOrder?.items?.find((line) => line.id === assetLineId);
  const [assetBusy, setAssetBusy] = useState(false);
  const [claraPix, setClaraPix] = useState<{ orderId: string; status: ClaraPixStatus } | null>(null);
  const [approvalSources, setApprovalSources] = useState<Record<string, ArtApprovalSource | ''>>({});
  const assetMutation = useRef(false);
  const assetRead = useRef(0);
  const pixStatus = claraPix?.orderId === assetOrder?.id ? claraPix?.status : undefined;

  const [exchangedLineIds, setExchangedLineIds] = useState<string[]>([]);
  const [productionBusyLine, setProductionBusyLine] = useState<string | null>(null);
  const [orderListOpen, setOrderListOpen] = useState(view === 'pedidos');
  const [orderList, setOrderList] = useState<OrderItem[]>([]);
  const [duplicateDraft, setDuplicateDraft] = useState<OrderItem|null>(null);
  const [orderListTotal, setOrderListTotal] = useState(0);
  const [orderStageSummary,setOrderStageSummary] = useState<{counts:Record<string,number>;total:number}|null>(null);
  const [orderListPage, setOrderListPage] = useState(1);
  const [orderListPages, setOrderListPages] = useState(0);
  const [listOperators, setListOperators] = useState<{ id: string; nome: string }[]>([]);
  const orderListRequest = useRef(0);
  const calendarRequest = useRef(0);
  const [orderListQuery, setOrderListQuery] = useState(() => (typeof window !== 'undefined' ? sessionStorage.getItem('zf-order-list-query') || '' : ''));
  const [orderListFilter, setOrderListFilter] = useState(() => (typeof window !== 'undefined' ? sessionStorage.getItem('zf-order-list-filter') || '' : ''));
  const [deliveryCalendarOpen, setDeliveryCalendarOpen] = useState(view === 'calendario');
  const [deliveryMonth, setDeliveryMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [deliveryOrders, setDeliveryOrders] = useState<OrderItem[]>([]);
  const [productionWorkspace, setProductionWorkspace] = useState<any>(null);

  // Estado + Ref de drag para confiabilidade total entre Safari/Chrome/WebKit
  const dragRef = useRef<{ board: 'commercial' | 'operational'; id: string; fromStage?: string; itemMode?: boolean } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  // Cada coluna desenha 30 cartões e traz mais ao rolar (10 mil clientes travavam o Funil).
  const PASSO_RAIA = 30;
  const [limiteRaia, setLimiteRaia] = useState<Record<string, number>>({});
  const maisNaRaia = (id: string) => setLimiteRaia((m) => ({ ...m, [id]: (m[id] || PASSO_RAIA) + PASSO_RAIA }));
  const [dropTarget, setDropTarget] = useState<{ stageId: string; index: number | null } | null>(null);
  const openOrderAssets = async (order: OrderItem, lineId?: string) => {
    if (assetOrder?.id !== order.id) setActiveOrderTab('Itens');
    if (assetOrder?.id !== order.id) {
      setAssetLineId(lineId || order.items?.[0]?.id || '');
      setAssetPersonalizationId('');
      setAssetUnit(1);
    }
    const generation = ++assetRead.current;
    setClaraPix(null); setAssetOrder(order); setAssetBusy(true);
    try {
      const [a, p, art, production, exchangeData, status] = await Promise.all([fetch(`/api/orders/${order.id}/attachments`).then((r) => r.json()), fetch(`/api/orders/${order.id}/personalizations`).then((r) => r.json()), fetch(`/api/orders/${order.id}/artwork`).then((r) => r.json()), fetch(`/api/production/orders/${order.id}`).then((r) => r.json()), fetch(`/api/orders/${order.id}/exchanges`).then((r) => r.json()), readClaraPixStatus(order.id)]);
      if (generation !== assetRead.current) return;
      setClaraPix({ orderId: order.id, status });
      setAssetState({ attachments: a.attachments || [], personalizations: p.personalizations || [], artwork: art.artwork || [] });
      setExchangedLineIds((exchangeData.exchanges || []).map((exchange: any) => exchange.original_line_id));
      if (production.ok) setAssetOrder({ ...order, production: production });
    } finally { if (generation === assetRead.current) setAssetBusy(false); }
  };
  const requestClaraPix = async (order: OrderItem) => {
    if (await readClaraPixStatus(order.id) !== 'ready') { toast('Solicitação Pix indisponível. Confira a aprovação da arte.'); return; }
    try {
      const response = await fetch(`/api/orders/${order.id}/clara-pix-signal`, { method: 'POST' });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error('Não foi possível confirmar o envio Pix.');
      if (result.status === 'sent') toast(claraPixLabels.sent);
      else if (result.status === 'blocked') toast(claraPixLabels.blocked);
      else toast(claraPixLabels.uncertain);
    } catch {
      toast(claraPixLabels.uncertain);
    }
  };
  const mutateAsset = async (operation: (order: OrderItem) => Promise<void>) => {
    if (!assetOrder || assetBusy || assetMutation.current) return;
    const order = assetOrder;
    assetMutation.current = true; setAssetBusy(true);
    try { await operation(order); }
    catch (error) { toast(error instanceof Error ? error.message : 'Alteração não confirmada. Confira antes de repetir.'); }
    finally { try { await openOrderAssets(order); } finally { assetMutation.current = false; } }
  };
  const reviewArtwork = (versionId: string, action: 'approved' | 'rejected' | 'revision_requested', approvalSource?: ArtApprovalSource, requestPix = false) => mutateAsset(async order => {
    const response = await fetch(`/api/orders/${order.id}/artwork/${versionId}/review`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...(approvalSource ? { approvalSource } : {}) }),
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || 'Revisão não confirmada.');
    if (requestPix) await requestClaraPix(order);
    else toast('Revisão da arte registrada.');
  });
  const setItemProductionMode = async () => {
    if (!assetOrder) return;
    setAssetBusy(true);
    try {
      const response = await fetch(`/api/production/orders/${assetOrder.id}/mode`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'item', expectedVersion: assetOrder.production?.aggregate_version ?? assetOrder.aggregate_version }) });
      const out = await response.json();
      if (response.status === 409) { await reloadBootstrap(); await openOrderAssets(assetOrder); }
      if (!response.ok || !out.ok) throw new Error(out.error || 'Não foi possível ativar etapas por item.');
      const updated = { ...assetOrder, op_stage: out.order_stage, aggregate_version: out.aggregate_version, production: out };
      setAssetOrder(updated);
      setData((prev) => prev ? { ...prev, orders: prev.orders.map((order) => order.id === updated.id ? updated : order) } : prev);
      emitZapFlowSync(['kanban', 'operations']);
    } catch (e) { toast(e instanceof Error ? e.message : 'Falha ao ativar etapas por item.'); } finally { setAssetBusy(false); }
  };
  const productionMutation = async (path: string, method: string, body: object) => {
    if (!assetOrder) return;
    setAssetBusy(true);
    try {
      const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const out = await response.json();
      if (!response.ok || !out.ok) throw new Error(out.error || 'Falha ao atualizar o pedido.');
      await openOrderAssets(assetOrder);
      await reloadBootstrap();
      emitZapFlowSync(['kanban', 'operations']);
    } catch (err) { toast(err instanceof Error ? err.message : 'Falha ao atualizar o pedido.'); }
    finally { setAssetBusy(false); }
  };
  const sendStageMove = async (path: string, method: string, body: object) => {
    const send = (payload: object) => fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    let response = await send(body);
    let out = await response.json();
    if (out.code === 'PRODUCTION_OVERRIDE_REQUIRED') {
      response = await send({ ...body, override: true });
      out = await response.json();
    }
    return { response, out };
  };
  const moveProductionLine = async (lineId: string, toStage: string) => {
    if (!assetOrder) return;
    setProductionBusyLine(lineId);
    try {
      const { response, out } = await sendStageMove(`/api/production/orders/${assetOrder.id}/lines/${lineId}/stage`, 'PATCH', { toStage, expectedVersion: assetOrder.production?.aggregate_version ?? assetOrder.aggregate_version });
      if (response.status === 409) { await reloadBootstrap(); await openOrderAssets(assetOrder); }
      if (!response.ok || !out.ok) throw new Error(out.error || 'Não foi possível mover o item.');
      const updated = { ...assetOrder, op_stage: out.order_stage, aggregate_version: out.aggregate_version, production: out };
      setAssetOrder(updated);
      setData((prev) => prev ? { ...prev, orders: prev.orders.map((order) => order.id === updated.id ? updated : order) } : prev);
      emitZapFlowSync(['kanban', 'operations']);
      if (historyOpen) await loadHistory();
    } catch (e) { toast(e instanceof Error ? e.message : 'Falha ao mover o item.'); } finally { setProductionBusyLine(null); }
  };
  const loadOrderList = async (page = orderListPage) => {
    const requestId = ++orderListRequest.current;
    const qs = new URLSearchParams({ page: String(page), pageSize: '50', q: orderListQuery, sort: 'created_desc' });
    if (orderListFilter === 'overdue' || orderListFilter === 'today') qs.set('deadline', orderListFilter);
    if (orderListFilter === 'upcoming') qs.set('deadline', 'upcoming');
    if (orderListFilter === 'blocked') qs.set('blocked', 'true');
    if (orderListFilter.startsWith('logistics:')) qs.set('logistics', orderListFilter.slice(10));
    if (orderListFilter.startsWith('artwork:')) qs.set('artwork', orderListFilter.slice(8));
    if (orderListFilter.startsWith('approval:')) qs.set('approval', orderListFilter.slice(9));
    if (orderListFilter.startsWith('production:')) qs.set('production', orderListFilter.slice(11));
    if (orderListFilter.startsWith('stageSet:')) qs.set('stageSet', orderListFilter.slice(9));
    if (orderListFilter.startsWith('stage:')) qs.set('stage', orderListFilter.slice(6));
    if (orderListFilter.startsWith('category:')) {
      const filter = new URLSearchParams(orderListFilter.slice(9));
      qs.set('category', filter.get('category') || '');
      qs.set('unit', filter.get('unit') || 'un');
    }
    if (orderListFilter.startsWith('product:')) qs.set('product', orderListFilter.slice(8));
    try {
      const response = await fetch(`/api/operations/orders?${qs}`);
      const out = await response.json();
      if (!response.ok) throw new Error(out.error);
      if (requestId !== orderListRequest.current) return;
      setOrderList(out.orders);
      setOrderListTotal(out.total);
      const counts = out.stageCounts;
      const total = out.stageTotal;
      setOrderStageSummary(counts && typeof counts==='object' && !Array.isArray(counts) && Object.values(counts).every(n=>typeof n==='number' && Number.isSafeInteger(n) && n>=0) && Number.isSafeInteger(total) && total>=0 ? {counts,total} : null);
      setOrderListPage(out.page);
      setOrderListPages(out.pages);
    } catch (error) {
      if (requestId === orderListRequest.current) toast(error instanceof Error ? error.message : 'Falha ao carregar pedidos.');
    }
  };
  useEffect(() => {
    if (typeof window !== 'undefined' && (sessionStorage.getItem('zf-order-list-query') || sessionStorage.getItem('zf-order-list-filter'))) {
      setOrderListOpen(true); sessionStorage.removeItem('zf-order-list-query'); sessionStorage.removeItem('zf-order-list-filter');
    }
  }, []);
  useEffect(() => {
    if (!orderListOpen) return;
    ++orderListRequest.current;
    const timer=window.setTimeout(()=>void loadOrderList(1),180);
    return ()=>{window.clearTimeout(timer);++orderListRequest.current;};
  }, [orderListOpen, orderListFilter, orderListQuery]);
  useEffect(() => {
    if (!assetOrder) return;
    let cancelled=false;
    fetch('/api/rede/pessoas?escopo=unidade').then(response=>response.ok?response.json():null).then(result=>{if(!cancelled&&Array.isArray(result?.pessoas))setListOperators(result.pessoas);}).catch(()=>{});
    return ()=>{cancelled=true;};
  }, [assetOrder?.id]);
  const loadDeliveryCalendar = async (month = deliveryMonth) => {
    const requestId = ++calendarRequest.current;
    const from = new Date(month.getFullYear(), month.getMonth(), 1).toISOString().slice(0, 10);
    const to = new Date(month.getFullYear(), month.getMonth() + 1, 0).toISOString().slice(0, 10);
    const qs = new URLSearchParams({ page: '1', pageSize: '100', from, to, sort: 'asc' });
    try {
      const orders: OrderItem[] = [];
      let pages = 1;
      for (let page = 1; page <= pages; page++) {
        qs.set('page', String(page));
        const response = await fetch(`/api/operations/orders?${qs}`);
        const out = await response.json();
        if (requestId !== calendarRequest.current) return;
        if (!response.ok) throw new Error(out.error);
        orders.push(...out.orders);
        pages = out.pages;
      }
      setDeliveryOrders(orders);
    } catch (error) {
      if (requestId === calendarRequest.current) toast(error instanceof Error ? error.message : 'Falha ao carregar o calendário.');
    }
  };
  useEffect(() => {
    if (deliveryCalendarOpen) void loadDeliveryCalendar(deliveryMonth);
  }, [deliveryCalendarOpen, deliveryMonth]);
  const deliveryCalendarCells = useMemo(() => {
    const year = deliveryMonth.getFullYear(); const month = deliveryMonth.getMonth(); const first = new Date(year, month, 1);
    const cells: { iso: string; day: number; inMonth: boolean }[] = [];
    for (let i = first.getDay() - 1; i >= 0; i--) { const d = new Date(year, month, 1 - i - 1); cells.push({ iso: d.toISOString().slice(0, 10), day: d.getDate(), inMonth: false }); }
    const days = new Date(year, month + 1, 0).getDate();
    for (let d = 1; d <= days; d++) { const dt = new Date(year, month, d); cells.push({ iso: dt.toISOString().slice(0, 10), day: d, inMonth: true }); }
    while (cells.length % 7) { const d = new Date(year, month + 1, cells.length - first.getDay() - days + 1); cells.push({ iso: d.toISOString().slice(0, 10), day: d.getDate(), inMonth: false }); }
    return cells;
  }, [deliveryMonth]);
  const deliveryByDay = useMemo(() => {
    const map = new Map<string, OrderItem[]>();
    for (const order of deliveryOrders) { const day = String((order as any).expected_delivery_at || (order as any).deadline_at || '').slice(0, 10); if (day) map.set(day, [...(map.get(day) || []), order]); }
    return map;
  }, [deliveryOrders]);
  const uploadOrderAsset = (file: File, kind: 'attachment' | 'artwork') => {
    if (!assetOrder) return;
    const reader = new FileReader(); reader.onload = async () => {
      setAssetBusy(true);
      try {
        const line = assetLine; const body = { filename: file.name, dataUrl: String(reader.result), orderLineId: line?.id };
        const route = `/api/orders/${assetOrder.id}/attachments`;
        const saved = await fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
        if (!saved.ok) throw new Error(saved.error || 'Falha no upload.');
        if (kind === 'artwork' && line) {
          const version = await fetch(`/api/orders/${assetOrder.id}/lines/${line.id}/artwork-versions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attachmentId: saved.attachment.id, personalizationId: assetPersonalizationId || null }) }).then((r) => r.json());
          if (!version.ok) throw new Error(version.error || 'Falha ao registrar versão.');
        }
        await openOrderAssets(assetOrder);
      } catch (e) { toast(e instanceof Error ? e.message : 'Falha no upload.'); } finally { setAssetBusy(false); }
    }; reader.readAsDataURL(file);
  };

  const commercialStages = useMemo<{ id: string; label: string; color?: string; enabled?: boolean }[]>(() => {
    const base = funilExtra
      ? funilExtra.etapas
      : data.commercialStages?.length
      ? data.commercialStages
      : [
          { id: 'novo', label: 'Novo' },
          { id: 'qualificacao', label: 'Em análise' },
          { id: 'proposta', label: 'Proposta' },
          { id: 'reuniao', label: 'Reunião' },
          { id: 'fechado', label: 'Fechado' },
        ];
    const known = new Set(base.map((s) => s.id));
    const extras: { id: string; label: string }[] = [];
    // Cliente numa etapa que não é deste funil (ex.: "Perdido") ganha a coluna "Outros", sem sumir do quadro.
    for (const c of data.contacts) {
      if (!doFunilAtual(c)) continue;
      if (c.stage && !known.has(c.stage) && !etapasDeFunisExtras.has(c.stage)) {
        known.add(c.stage);
        extras.push({ id: c.stage, label: `Outros (${c.stage})` });
      }
    }
    return [...base, ...extras];
  }, [data.commercialStages, data.contacts, funilExtra, etapasDeFunisExtras]);

  const operationalStages = useMemo<{ id: string; label: string; color?: string; enabled?: boolean }[]>(() => {
    const base = data.operationalStages?.length
      ? data.operationalStages
      : [
          { id: 'recebido', label: 'Recebido' },
          { id: 'preparo', label: 'Em andamento' },
          { id: 'entrega', label: 'Pronto / Envio' },
          { id: 'concluido', label: 'Concluído' },
        ];
    const known = new Set(base.map((s) => s.id));
    const extras: { id: string; label: string }[] = [];
    for (const o of data.orders) {
      for (const id of boardLines(o)?.map(line => line.production_stage) ?? [o.op_stage]) {
        if (!id || id === 'cancelado' || known.has(id)) continue;
        known.add(id);
        extras.push({ id, label: `Outros (${id})` });
      }
    }
    if (showCanceledOrders) {
      extras.push({ id: 'cancelado', label: 'Cancelados' });
    }
    return [...base, ...extras];
  }, [data.operationalStages, data.orders, showCanceledOrders]);

  const um = data.unifiedMetrics;
  const byContactFin = um?.byContactFinancial || {};
  const byOrderFin = um?.byOrderFinancial || {};

  // Métricas 100% reais da fonte unificada (fallback calculado de forma idêntica ao backend)
  const closedIds = new Set(['fechado', 'ganho', 'won', 'concluido']);
  const lostIds = new Set(['perdido', 'lost', 'cancelado', 'descartado']);
  const activeNegotiationContacts = data.contacts.filter((c) => !closedIds.has(c.stage) && !lostIds.has(c.stage));
  const negotiationCount = um?.commercial.negotiationCount ?? activeNegotiationContacts.length;
  const negotiationValue =
    um?.commercial.negotiationValueBrl ??
    activeNegotiationContacts.reduce((s, c) => s + (Number(c.deal_value) || 0), 0);
  const closedCount = um?.commercial.closedDealsCount ?? data.contacts.filter((c) => closedIds.has(c.stage)).length;
  const conversionPct = um?.commercial.conversionRatePct ?? (data.contacts.length > 0 ? Math.round((closedCount / data.contacts.length) * 100) : null);

  const validOrders = data.orders.filter((o) => o.op_stage !== 'cancelado');
  useEffect(() => {
    let current = true;
    fetch('/api/operations/workspace').then((response) => response.json()).then((result) => {
      if (current && result.ok) setProductionWorkspace(result);
    }).catch(() => {});
    return () => { current = false; };
  }, [data.orders]);
  const activeOrdersCount = um?.orders.activeCount ?? validOrders.filter((o) => o.op_stage !== 'concluido').length;
  const completedOrdersCount = um?.orders.completedCount ?? validOrders.filter((o) => o.op_stage === 'concluido').length;
  const completionPct = um?.orders.completionRatePct ?? (validOrders.length > 0 ? Math.round((completedOrdersCount / validOrders.length) * 100) : null);
  const productionCards = [
    { title: 'Atrasados', filter: 'overdue', count: productionWorkspace?.overdue?.length ?? 0 },
    { title: 'Entregas de hoje', filter: 'today', count: productionWorkspace?.dueToday?.length ?? 0 },
    { title: 'Em produção', filter: 'stageSet:em_producao', count: validOrders.filter((o) => boardLines(o)?.some((line) => line.production_stage === 'em_producao') ?? (o.op_stage === 'em_producao')).length },
    { title: 'Aguardando retirada', filter: 'logistics:retirada', count: productionWorkspace?.awaitingPickup?.length ?? 0 },
  ];
  const orderDeadlineCards = [
    {title:'Atrasados',filter:'overdue',count:productionWorkspace?.overdue?.length,meta:'Pedidos com prazo vencido'},
    {title:'Entregas de hoje',filter:'today',count:productionWorkspace?.dueToday?.length,meta:'Prazo previsto para hoje'},
    {title:'Próximos prazos',filter:'upcoming',count:productionWorkspace?.upcoming?.length,meta:'Entregas posteriores a hoje'},
    {title:'Aguardando retirada',filter:'logistics:retirada',count:productionWorkspace?.awaitingPickup?.length,meta:'Prontos para retirada'},
  ];
  const orderSegments = [{title:'Todos',filter:'',count:orderStageSummary?.total},...([
    ['fila_producao','Fila de produção'],['em_producao','Em produção'],['entrega','Pronto'],['concluido','Concluído'],
  ] as const).map(([id,title])=>({title,filter:`stage:${id}`,count:orderStageSummary ? orderStageSummary.counts[id]??0 : undefined}))];
  const openProductionCard = (filter: string) => {
    setOrderListFilter(filter);
    setOrderListOpen(true);
    setFunnelMode('operacional');
  };

  const finResult = um?.finance.operatingResultBrl ?? 0;
  const finBalance = um?.finance.accountsBalanceBrl ?? 0;
  const finMarginPct = um?.finance.operatingMarginPct ?? null;

  const totalBoardCommercialValue = data.contacts.reduce((sum, c) => sum + (Number(c.deal_value) || 0), 0);
  const valueStage = (order: OrderItem) => {
    const lines = boardLines(order);
    if (!lines?.length) return order.op_stage;
    const occupied = new Set(lines.map(line => line.production_stage));
    return occupied.has(order.op_stage) ? order.op_stage :
      operationalStages.filter(stage => occupied.has(stage.id)).at(-1)?.id ?? order.op_stage;
  };

  const totalBoardOperationalValue = validOrders.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);

  const loadHistory = async () => {
    setHistoryLoading(true);
    try {
      const boardParam = funnelMode === 'comercial' ? 'commercial' : 'operational';
      const r = await fetch(`/api/kanban/history?board=${boardParam}&limit=60`);
      const out = await r.json();
      if (out.ok) setHistoryItems(out.history || []);
    } catch {
      toast('Falha ao carregar histórico do Kanban.');
    } finally {
      setHistoryLoading(false);
    }
  };

  const sortContacts = (list: Contact[]) => {
    const arr = [...list];
    if (sortMode === 'value_desc') return arr.sort((a, b) => (Number(b.deal_value) || 0) - (Number(a.deal_value) || 0));
    if (sortMode === 'recent') return arr.sort((a, b) => String(b.last_message_at || b.created_at).localeCompare(String(a.last_message_at || a.created_at)));
    return arr.sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || String(b.last_message_at || b.created_at).localeCompare(String(a.last_message_at || a.created_at)));
  };

  const sortOrders = (list: OrderItem[]) => {
    const arr = [...list];
    if (sortMode === 'value_desc') return arr.sort((a, b) => (Number(b.total_amount) || 0) - (Number(a.total_amount) || 0));
    if (sortMode === 'recent') return arr.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    return arr.sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || String(b.created_at).localeCompare(String(a.created_at)));
  };

  // Movimentação atômica com atualização otimista + rollback em erro
  const moveCard = async (
    board: 'commercial' | 'operational',
    entityId: string,
    toStage: string,
    toIndex: number | null = null
  ) => {
    const snapshotContacts = data.contacts;
    const snapshotOrders = data.orders;
    const order = board === 'operational' ? snapshotOrders.find((o) => o.id === entityId) : undefined;
    const reopening = !!order && !['concluido', 'cancelado'].includes(toStage) && (effectiveOrderStage(order) === 'concluido' || order.logistics_state === 'entregue');
    if (reopening) {
      const destination = operationalStages.find((stage) => stage.id === toStage)?.label || toStage;
      if (!window.confirm(order.logistics_state === 'entregue' ? `Este pedido foi marcado como entregue. Retornar para ${destination}?` : `Este pedido foi concluído. Retornar para ${destination}?`)) return;
    }
    setBusyId(entityId);

    // Atualização otimista imediata (preserva fluidez visual)
    if (board === 'commercial') {
      setData((prev) => {
        if (!prev) return prev;
        const moving = prev.contacts.find((c) => c.id === entityId);
        if (!moving) return prev;
        const dest = sortContacts(prev.contacts.filter((c) => c.stage === toStage && c.id !== entityId));
        const pos = toIndex === null ? dest.length : Math.max(0, Math.min(dest.length, toIndex));
        dest.splice(pos, 0, { ...moving, stage: toStage });
        const orderMap = new Map(dest.map((item, idx) => [item.id, idx]));
        return {
          ...prev,
          contacts: prev.contacts.map((c) =>
            c.id === entityId
              ? { ...c, stage: toStage, sort_order: pos }
              : orderMap.has(c.id)
                ? { ...c, sort_order: orderMap.get(c.id) }
                : c
          ),
        };
      });
    } else {
      setData((prev) => {
        if (!prev) return prev;
        const moving = prev.orders.find((o) => o.id === entityId);
        if (!moving) return prev;
        const dest = sortOrders(prev.orders.filter((o) => o.op_stage === toStage && o.id !== entityId));
        const pos = toIndex === null ? dest.length : Math.max(0, Math.min(dest.length, toIndex));
        dest.splice(pos, 0, { ...moving, op_stage: toStage });
        const orderMap = new Map(dest.map((item, idx) => [item.id, idx]));
        return {
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === entityId
              ? { ...o, op_stage: toStage, sort_order: pos }
              : orderMap.has(o.id)
                ? { ...o, sort_order: orderMap.get(o.id) }
                : o
          ),
        };
      });
    }

    try {
      const { response: res, out } = await sendStageMove('/api/kanban/move', 'POST', { board, entityId, toStage, toIndex, expectedVersion: order?.aggregate_version, reopenCompleted: reopening });
      if (!res.ok || !out.ok) {
        throw new Error(out.error || 'Não foi possível movimentar o registro.');
      }
      if (reopening && out.production?.order_stage !== toStage) throw new Error('A etapa efetiva do pedido não mudou.');
      await reloadBootstrap();
      emitZapFlowSync(['kanban', 'finance', 'customers', 'dashboard', 'operations']);
      if (historyOpen) await loadHistory();

      if (out.paymentNotice) {
        toast(out.paymentNotice);
      } else {
        const stages = board === 'commercial' ? commercialStages : operationalStages;
        const label = stages.find((s) => s.id === toStage)?.label || (toStage === 'cancelado' ? 'Cancelados' : toStage);
        toast(board === 'commercial' ? `Cliente movido para ${label}` : `Pedido movido para ${label}`);
      }
    } catch (err: any) {
      // Reversão visual completa em erro!
      setData((prev) => (prev ? { ...prev, contacts: snapshotContacts, orders: snapshotOrders } : prev));
      toast(`Erro ao mover: ${err?.message || 'falha de comunicação'} — posição restaurada.`);
    } finally {
      setBusyId(null);
    }
  };

  const moveItemStageGroup = async (order: OrderItem, fromStage: string, toStage: string) => {
    if (fromStage === 'concluido' && effectiveOrderStage(order) === 'concluido') return moveCard('operational', order.id, toStage);
    setBusyId(order.id);
    try {
      const response = await fetch(`/api/production/orders/${order.id}/stage-group`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fromStage, toStage, expectedVersion: order.production?.aggregate_version, override: true }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || 'Não foi possível mover os itens.');
      await reloadBootstrap();
      emitZapFlowSync(['kanban', 'operations']);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Falha ao mover os itens.');
      await reloadBootstrap();
    } finally { setBusyId(null); }
  };

  const deleteCustomer = async (contact: Contact) => {
    const name = String(contact.name || 'este cliente');
    if (!window.confirm(`Excluir definitivamente "${name}"? Esta ação remove o cliente e seus registros de conversa e não pode ser desfeita.`)) return;
    setBusyId(contact.id);
    try {
      const res = await fetch(`/api/contacts/${encodeURIComponent(contact.id)}`, { method: 'DELETE' });
      const out = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      if (!res.ok || !out.ok) throw new Error(out.error || 'Não foi possível excluir o cliente.');
      await reloadBootstrap();
      emitZapFlowSync(['kanban', 'customers', 'dashboard', 'inbox', 'finance']);
      toast(`Cliente "${name}" excluído definitivamente.`);
    } catch (err: any) {
      toast(err?.message || 'Não foi possível excluir o cliente.');
    } finally {
      setBusyId(null);
    }
  };

  const deleteIncorrectOrder = async (order: OrderItem) => {
    const confirmation = window.prompt(`Exclusão definitiva do pedido ${order.id}. Digite EXCLUIR PEDIDO para confirmar.`);
    if (confirmation !== 'EXCLUIR PEDIDO') return;
    const reason = window.prompt('Motivo da exclusão (mínimo 8 caracteres)')?.trim() || '';
    if (reason.length < 8) { toast('Informe um motivo com ao menos 8 caracteres.'); return; }
    setAssetBusy(true);
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(order.id)}/permanent`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmation, reason }) });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || 'Não foi possível excluir o pedido.');
      setAssetOrder(null);
      await reloadBootstrap();
      emitZapFlowSync(['kanban', 'operations', 'finance', 'dashboard']);
      toast('Pedido incorreto excluído definitivamente.');
    } catch (error) { toast(error instanceof Error ? error.message : 'Falha ao excluir o pedido.'); }
    finally { setAssetBusy(false); }
  };

  const saveStagesList = async (kind: 'commercial' | 'operational', nextList: { id: string; label: string }[], msg: string) => {
    try {
      const extra = kind === 'commercial' && funilExtra;
      const r = extra
        ? await fetch(`/api/funis/${funilExtra.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ etapas: nextList }) })
        : await fetch('/api/settings/stages', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind, stages: nextList }),
          });
      const out = await r.json();
      if (!r.ok || (!extra && !out.ok)) {
        toast(out.error || 'Não foi possível salvar as etapas.');
        return;
      }
      await reloadBootstrap();
      emitZapFlowSync(['kanban']);
      toast(msg);
    } catch {
      toast('Falha ao salvar etapas.');
    }
  };

  const getLeadVisual = (c: Contact) => {
    const text = `${(c.dossier?.tags || []).join(' ')} ${c.dossier?.pain || ''} ${c.niche || ''}`.toLowerCase();
    if (/restaurante|card[aá]pio|delivery/.test(text)) return { Icon: UtensilsCrossed, label: 'Gastronomia', tone: 'warm' };
    if (/academia|suplemento|pilates|fitness/.test(text)) return { Icon: Dumbbell, label: 'Fitness', tone: 'blue' };
    if (/im[oó]v|imobili/.test(text)) return { Icon: Building2, label: 'Imobiliário', tone: 'slate' };
    if (/cl[ií]nica|odonto|est[eé]tica/.test(text)) return { Icon: Stethoscope, label: 'Saúde', tone: 'teal' };
    if (/barbearia|sal[aã]o/.test(text)) return { Icon: Scissors, label: 'Barbearia', tone: 'warm' };
    if (/pet|banho|tosa/.test(text)) return { Icon: PawPrint, label: 'Pet Care', tone: 'violet' };
    if (/roupa|loja|e-commerce|cat[aá]logo/.test(text)) return { Icon: ShoppingBag, label: 'Varejo', tone: 'blue' };
    if (/site|landing/.test(text)) return { Icon: Globe, label: 'Digital', tone: 'slate' };
    return { Icon: Briefcase, label: 'Serviços', tone: 'slate' };
  };

  const finBadgeLabel = (status?: string) => {
    if (status === 'paid') return { text: 'Pago', tone: 'ok' };
    if (status === 'partial') return { text: 'Parcial', tone: 'warn' };
    if (status === 'overdue') return { text: 'Vencido', tone: 'alerta' };
    if (status === 'pending') return { text: 'A receber', tone: 'warn' };
    if (status === 'canceled') return { text: 'Cancelado', tone: 'muted' };
    return null;
  };

  const q = searchQuery.trim().toLowerCase();
  const filteredContacts = useMemo(
    () =>
      data.contacts.filter((c) => {
        if (!doFunilAtual(c)) return false;
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          (c.phone || '').includes(q) ||
          telefoneCasaComBusca(c.phone, q) ||
          (c.dossier?.pain || '').toLowerCase().includes(q)
        );
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.contacts, q, funilAtual, data.funis]
  );

  const filteredOrders = useMemo(
    () =>
      data.orders.filter((o) => {
        if (!showCanceledOrders && o.op_stage === 'cancelado') return false;
        if (!q) return true;
        return (
          o.customer_name.toLowerCase().includes(q) ||
          o.item_name.toLowerCase().includes(q) ||
          o.items?.some(line => line.item_name.toLowerCase().includes(q)) ||
          (o.notes || '').toLowerCase().includes(q)
        );
      }),
    [data.orders, q, showCanceledOrders]
  );

  const logisticsLabels: Record<string,string> = {preparacao:'Aguardando preparação',em_andamento:'Em andamento',retirada:'Aguardando retirada',entrega:'Aguardando entrega',entregue:'Entregue'};
  const logisticsLabel = (row: OrderItem) => logisticsLabels[row.logistics_display_state || row.logistics_state || ''];
  const logisticsSelector = (row: OrderItem) => {
    const state = row.logistics_display_state || row.logistics_state || '';
    const valid = Boolean(logisticsLabels[state]);
    return <select className="select kb-order-logistics" aria-label={`Logística do pedido ${row.id}`} value={valid ? state : ''} disabled={!podeEditarLogistica || state==='em_andamento' || assetBusy} onChange={async e=>{
      const next=e.target.value;
      if(!next || !podeEditarLogistica)return;
      try {
        const response=await fetch(`/api/orders/${row.id}/logistics`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({state:next})});
        const result=await response.json();
        if(!response.ok || !result.ok) throw new Error(result.error || 'Falha ao atualizar a logística.');
        await openOrderAssets({...row,...result.order,logistics_display_state:undefined});
        await reloadBootstrap();
        await loadOrderList();
      } catch(err) {toast(err instanceof Error?err.message:'Falha ao atualizar a logística.');}
    }}>
      {!valid && <option value="" disabled>Estado não informado</option>}
      {Object.entries(logisticsLabels).map(([value,label])=><option key={value} value={value} disabled={value==='em_andamento'}>{label}</option>)}
    </select>;
  };

  const populatedCommercialStages = commercialStages.filter((s) => data.contacts.some((c) => c.stage === s.id)).length;

  return (
    <div className={`miolo ${view === 'pedidos' || view === 'kanban' ? 'atlas-orders' : ''}`} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {(view === 'kanban' || view === 'pedidos') && <section className="atlas-order-figures" aria-label="Resumo da produção">
        {(view === 'pedidos' ? orderDeadlineCards : productionCards.map((card,index)=>({...card,meta:['Pedidos com prazo vencido','Prazo previsto para hoje','Pedidos na etapa atual','Prontos para retirada'][index]}))).map(card => <button key={card.title} type="button" className="atlas-order-figure" onClick={() => openProductionCard(card.filter)} aria-label={`${card.title}: ${card.count ?? 'indisponível'}. Abrir pedidos`}>
          <span>{card.title}</span><strong>{card.count ?? '—'}</strong><small>{card.meta}</small>
        </button>)}
      </section>}
      {view === 'kanban' && <>
      {/* Barra de controle do Kanban */}
      <div className="kb-toolbar atlas-prod-toolbar">
        <span hidden className="kb-board-label">Pedidos ({validOrders.length})</span>
        <div className="kb-toolbar-right atlas-prod-controls">
          <label className="kb-search">
            <Search size={14} />
            <input
              type="search" aria-label="Buscar pedido"
              placeholder="Buscar pedido..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </label>
          <select hidden
            className="trk-assign-select"
            aria-label="Ordenação das colunas"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as any)}
          >
            <option value="manual">Ordem manual</option>
            <option value="value_desc">Maior valor</option>
            <option value="recent">Mais recentes</option>
          </select>
          <button
            type="button"
            className={`btn ${showCanceledOrders ? 'btn-acao' : ''}`} aria-pressed={showCanceledOrders}
            onClick={() => setShowCanceledOrders((v) => !v)}
          >
            Cancelados ({data.orders.filter((o) => o.op_stage === 'cancelado').length})
          </button>
          <button hidden
            className="btn"
            type="button"
            aria-expanded={orderListOpen} onClick={() => setOrderListOpen((v) => !v)}
          >
            Lista ({orderListTotal || validOrders.length})
          </button>
          <button hidden
            className={`btn ${deliveryCalendarOpen ? 'btn-acao' : ''}`}
            type="button"
            aria-expanded={deliveryCalendarOpen} onClick={() => setDeliveryCalendarOpen(v => !v)}
          >
            <CalendarDays size={14} /> Calendário
          </button>
          <button hidden
            className="btn"
            type="button"
            onClick={() => {
              setHistoryOpen(true);
              loadHistory();
            }}
          >
            <History size={14} /> Histórico
          </button>
          <button className="btn" type="button" aria-expanded={editingStages} onClick={() => setEditingStages((v) => !v)}>
            <Pencil size={14} /> Editar
          </button>
          <Button hidden className="atlas-prod-register" type="button" onClick={() => setShowNewOrder((v) => !v)}>
            <Plus size={15} /> Registrar pedido
          </Button>
        </div>
      </div>

      </>}
      {orderListOpen && (
        <section className="atlas-order-list" data-view={view} aria-label="Lista de pedidos">
          <div className="atlas-order-list-toolbar"><AtlasOrderSegments items={orderSegments.map(segment=>({id:segment.filter,label:segment.title,count:segment.count}))} selected={orderSegments.some(segment=>segment.filter===orderListFilter)?orderListFilter:null} onSelect={setOrderListFilter}/>
          <form className="atlas-order-filters" onSubmit={event=>event.preventDefault()}>
            <div className="atlas-order-filter-left">
              {orderListFilter && !orderSegments.some(segment=>segment.filter===orderListFilter) && <button type="button" className="atlas-order-filter-btn" onClick={()=>setOrderListFilter('')}>Remover filtro da bancada</button>}
            </div>
            <label className="atlas-order-search"><span className="atlas-visually-hidden">Buscar</span><Search size={16} aria-hidden/><input type="search" aria-label="Buscar pedidos" placeholder="Cliente, telefone, produto ou número" value={orderListQuery} onChange={(e)=>setOrderListQuery(e.target.value)}/></label>

          </form></div>
          <div className="table-wrap atlas-order-table"><table><thead><tr><th scope="col">Pedido</th><th scope="col">Cliente</th>{veValores && <th scope="col" className="atlas-order-number">Valor</th>}<th scope="col">Status</th><th scope="col">Prazo</th><th scope="col">Ações</th></tr></thead><tbody>{orderList.map((row) => { const stageId = effectiveOrderStage(row); const stageLabel = operationalStages.find((stage) => stage.id === stageId)?.label || stageId.replaceAll('_', ' '); const stageClass = stageId === 'concluido' ? 'is-complete' : stageId === 'em_producao' ? 'is-producing' : ''; const deadline = String((row as any).expected_delivery_at || (row as any).deadline_at || '').slice(0, 10); return <tr key={row.id}><td><code className="kb-order-id" title={row.id}>{row.id}</code></td><td className="kb-order-customer"><span className="atlas-order-person"><span className="atlas-order-avatar" aria-hidden>{row.customer_name.split(/\s+/).filter(Boolean).slice(0,2).map(n=>n[0]).join('').toUpperCase()}</span><span><strong>{row.customer_name}</strong><small>{row.item_name || row.items?.[0]?.item_name || ''}</small></span></span></td>{veValores && <td className="atlas-order-number atlas-order-total">{fmtMoney(row.total_amount)}</td>}<td><div className="atlas-order-stage-stack"><span className={`kb-order-stage ${stageClass}`}>{stageLabel}</span></div></td><td className={`kb-order-deadline ${deadline ? '' : 'is-empty'}`}>{deadline || '—'}</td><td className="kb-order-actions"><button type="button" className="btn" onClick={() => openOrderAssets(row)}>Abrir</button><button type="button" className="btn" disabled={!podeDuplicarPedido} onClick={() => { if(!podeDuplicarPedido)return; if(!row.items?.length){toast('Não foi possível carregar os itens para duplicar.');return;} const contact=data.contacts.find(c=>c.id===row.contact_id);setOrdContactId(contact?.id||'');setOrdCustomer(contact?.name||'');setDuplicateDraft(row);setShowNewOrder(true); }}>Duplicar</button></td></tr>; })}</tbody></table>{orderList.length===0 && <div className="atlas-orders-empty"><strong>Nenhum pedido nesta lista</strong><span>Confira os filtros ou faça uma nova busca.</span></div>}</div>
          {orderListPages > 1 && <nav className="atlas-order-pagination" aria-label="Páginas de pedidos"><button type="button" className="atlas-order-filter-btn" disabled={orderListPage<=1} onClick={()=>void loadOrderList(orderListPage-1)}>Anterior</button><span>Página {orderListPage} de {orderListPages}</span><button type="button" className="atlas-order-filter-btn" disabled={orderListPage>=orderListPages} onClick={()=>void loadOrderList(orderListPage+1)}>Próxima</button></nav>}
        </section>
      )}

      {deliveryCalendarOpen && (
        <section className="folha" aria-label="Calendário de entregas">
          <div className="folha-titulo">
            <button type="button" className="btn btn-quieto" aria-label="Mês anterior" onClick={() => { const d = new Date(deliveryMonth.getFullYear(), deliveryMonth.getMonth() - 1, 1); setDeliveryMonth(d); }}>‹</button>
            <span>Entregas e prazos · {deliveryMonth.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</span>
            <button type="button" className="btn btn-quieto" aria-label="Mês seguinte" onClick={() => { const d = new Date(deliveryMonth.getFullYear(), deliveryMonth.getMonth() + 1, 1); setDeliveryMonth(d); }}>›</button>
          </div>
          <div className="table-wrap">
            <div className="kb-calendar-grid" role="grid">
              {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((day) => <strong key={day}>{day}</strong>)}
              {deliveryCalendarCells.map((cell) => {
                const orders = deliveryByDay.get(cell.iso) || []; const overdue = cell.iso < new Date().toISOString().slice(0, 10) && orders.length > 0;
                return <div key={cell.iso} className={`kb-calendar-day ${cell.inMonth ? '' : 'is-outside'} ${overdue ? 'is-overdue' : ''}`} role="gridcell">
                  <span>{cell.day}</span>
                  {orders.map((order) => <button key={order.id} type="button" className="kb-calendar-order" onClick={() => openOrderAssets(order)} title={`${order.customer_name || ''} · ${order.id}`}><b>{order.id}</b><small>{order.customer_name || 'Cliente'}</small></button>)}
                </div>;
              })}
            </div>
          </div>
        </section>
      )}

      {/* Editor de etapas com reordenação e proteção contra órfãos */}
      {editingStages && (
        <section className="folha" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="folha-titulo">
            <span>Editar etapas da esteira de pedidos</span>
            <button className="btn btn-quieto" type="button" onClick={() => setEditingStages(false)}>Fechar</button>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(data.operationalStages || []).map((st, idx, arr) => (
              <div key={st.id} className="kb-stage-chip">
                <input
                  className="input"
                  style={{ width: 150 }}
                  defaultValue={st.label}
                  onBlur={async (e) => {
                    const label = e.target.value.trim();
                    if (!label || label === st.label) return;
                    const list = [...arr];
                    list[idx] = { ...list[idx], label };
                    await saveStagesList('operational', list, 'Nome da etapa atualizado');
                  }}
                />
                {idx > 0 && (
                  <button
                    type="button"
                    className="lead-btn"
                    title="Mover etapa para esquerda"
                    onClick={() => {
                      const list = [...arr];
                      [list[idx - 1], list[idx]] = [list[idx], list[idx - 1]];
                      saveStagesList('operational', list, 'Ordem das etapas atualizada');
                    }}
                  >
                    <ChevronLeft size={13} />
                  </button>
                )}
                {idx < arr.length - 1 && (
                  <button
                    type="button"
                    className="lead-btn"
                    title="Mover etapa para direita"
                    onClick={() => {
                      const list = [...arr];
                      [list[idx + 1], list[idx]] = [list[idx], list[idx + 1]];
                      saveStagesList('operational', list, 'Ordem das etapas atualizada');
                    }}
                  >
                    <ChevronRight size={13} />
                  </button>
                )}
                {arr.length > 2 && (
                  <button
                    type="button"
                    className="lead-btn"
                    title="Remover etapa (somente se vazia)"
                    onClick={() => {
                      const list = arr.filter((_, i) => i !== idx);
                      saveStagesList('operational', list, 'Etapa removida');
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, maxWidth: 420 }}>
            <input
              className="input"
              placeholder="Nova etapa (ex: Aguardando documentos, Em rota...)"
              value={newStageLabel}
              onChange={(e) => setNewStageLabel(e.target.value)}
            />
            <button
              className="btn"
              type="button"
              onClick={async () => {
                if (!newStageLabel.trim()) return;
                const base = data.operationalStages || [];
                const id = newStageLabel.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_');
                const list = [...base, { id: id || `etapa_${base.length + 1}`, label: newStageLabel.trim() }];
                setNewStageLabel('');
                await saveStagesList('operational', list, 'Etapa adicionada');
              }}
            >
              <Plus size={15} /> Adicionar
            </button>
          </div>
          <details>
            <summary>Modelo de checklist por produto</summary>
            <form className="r08-fields" onSubmit={async (event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const submit = form.querySelector('button');
              if (submit) submit.disabled = true;
              const fields = new FormData(form);
              try {
                const response = await fetch('/api/production/checklist-templates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
                  productId: fields.get('product'),
                  name: fields.get('name'),
                  items: String(fields.get('items') || '').split('\n'),
                }) });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error);
                toast('Modelo disponível para novos pedidos.');
                form.reset();
              } catch (error) {
                toast(error instanceof Error ? error.message : 'Falha ao criar modelo.');
              } finally {
                if (submit) submit.disabled = false;
              }
            }}>
              <label>Produto <select name="product" aria-label="Produto do checklist" required>
                <option value="">Selecione o produto</option>
                {data.products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
              </select></label>
              <label>Nome do checklist <input name="name" required /></label>
              <label>Tarefas, uma por linha <textarea name="items" required /></label>
              <button type="submit" className="btn">Criar modelo</button>
            </form>
          </details>
        </section>
      )}

      {showNewOrder && <NewOrderForm
        data={data}
        initialContactId={ordContactId}
        duplicateDraft={duplicateDraft}
        initialCustomerName={ordCustomer}
        initialProductId={ordProdId}
        initialQuantity={ordQty}
        initialNotes={ordNotes}
        onCancel={() => { setDuplicateDraft(null); setOrdContactId(''); setOrdCustomer(''); setShowNewOrder(false); }}
        onSaved={async () => {
          setDuplicateDraft(null); setOrdContactId(''); setOrdCustomer(''); setOrdProdId(''); setOrdQty('1'); setOrdNotes('');
          setShowNewOrder(false); setFunnelMode('operacional');
          await reloadBootstrap();
          emitZapFlowSync(['kanban', 'finance', 'catalog', 'dashboard']);
          toast('Pedido criado e financeiro atualizado.');
        }}
      />}
      {/* ESTEIRA ÚNICA DE PEDIDOS */}
      {view === 'kanban' && (false ? (
        <div className="funil-grade">
          {commercialStages.map((st, stageIdx) => {
            const list = sortContacts(filteredContacts.filter((c) => c.stage === st.id));
            const total = list.reduce((sum, c) => sum + (Number(c.deal_value) || 0), 0);
            const share = totalBoardCommercialValue > 0 ? Math.round((total / totalBoardCommercialValue) * 100) : 0;
            const prevStage = commercialStages[stageIdx - 1];
            const nextStage = commercialStages[stageIdx + 1];
            const isDropTarget = dragRef.current?.board === 'commercial' && dropTarget?.stageId === st.id;

            return (
              <section
                key={st.id}
                className={`raia raia-editorial cor-${stageIdx % 5} ${isDropTarget ? 'is-drop-target' : ''}`}
                data-stage-id={st.id}
                onDragOver={(e) => {
                  if (dragRef.current?.board !== 'commercial') return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dropTarget?.stageId !== st.id) {
                    setDropTarget({ stageId: st.id, index: list.length });
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDropTarget((cur) => (cur?.stageId === st.id ? null : cur));
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const payloadRaw = e.dataTransfer.getData(KANBAN_MIME) || e.dataTransfer.getData('text/plain');
                  let id = dragRef.current?.id || '';
                  if (!id && payloadRaw) {
                    try { id = JSON.parse(payloadRaw).id; } catch { id = payloadRaw; }
                  }
                  const targetIdx = dropTarget?.stageId === st.id ? dropTarget.index : list.length;
                  dragRef.current = null;
                  setDraggingId(null);
                  setDropTarget(null);
                  if (id) {
                    moveCard('commercial', id, st.id, targetIdx);
                  }
                }}
              >
                <header className="raia-ed-topo">
                  <div className="raia-ed-linha">
                    <div className="raia-ed-id">
                      <span className="raia-ed-nome" style={{ borderLeft: `4px solid ${st.color || 'var(--azul-eletrico)'}`, paddingLeft: 8 }}>{st.label}</span>
                      <span className="raia-ed-qtd">{list.length}</span>
                    </div>
                    <span className="raia-ed-pct">{share}%</span>
                  </div>
                  <div className="raia-ed-total">{fmtMoney(total)}</div>
                  <div className="raia-ed-trilho" aria-hidden="true">
                    <span style={{ width: `${list.length ? Math.max(share, 4) : 0}%` }} />
                  </div>
                </header>

                <div className="raia-itens">
                  {list.length === 0 ? (
                    <div className="raia-vazia">Solte um cliente aqui</div>
                  ) : (
                    list.slice(0, limiteRaia[st.id] || PASSO_RAIA).map((c, cardIdx) => {
                      const displayName = c.name.replace(/\s*\(Exemplo\)\s*$/i, '');
                      const { Icon: NicheIcon, label: nicheLabel, tone } = getLeadVisual(c);
                      const isHot = (c.dossier?.urgency || '').toLowerCase().includes('alta') || (c.dossier?.tags || []).includes('quente');
                      const fin = byContactFin[c.id];
                      const finTag = finBadgeLabel(fin?.paymentStatus);
                      const isDragging = draggingId === c.id;
                      const showInsertBefore =
                        isDropTarget && dropTarget?.index === cardIdx && draggingId !== c.id;

                      return (
                        <React.Fragment key={c.id}>
                          {showInsertBefore && <div className="kb-drop-line" />}
                          <article
                            draggable={busyId !== c.id}
                            data-entity-id={c.id}
                            onDragStart={(e) => {
                              dragRef.current = { board: 'commercial', id: c.id };
                              setDraggingId(c.id);
                              e.dataTransfer.setData(KANBAN_MIME, JSON.stringify({ board: 'commercial', id: c.id }));
                              e.dataTransfer.setData('text/plain', c.id);
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                            onDragOver={(e) => {
                              if (dragRef.current?.board !== 'commercial' || dragRef.current.id === c.id) return;
                              e.preventDefault();
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              const before = e.clientY < rect.top + rect.height / 2;
                              const nextIdx = before ? cardIdx : cardIdx + 1;
                              if (dropTarget?.stageId !== st.id || dropTarget.index !== nextIdx) {
                                setDropTarget({ stageId: st.id, index: nextIdx });
                              }
                            }}
                            onDragEnd={() => {
                              dragRef.current = null;
                              setDraggingId(null);
                              setDropTarget(null);
                            }}
                            className={`lead-card ${isDragging ? 'is-dragging' : ''} ${busyId === c.id ? 'is-busy' : ''}`}
                          >
                            <div className="lead-card-head">
                              <span className={`lead-tile tone-${tone}`} aria-hidden="true">
                                <NicheIcon size={16} strokeWidth={1.9} />
                              </span>
                              <div className="lead-ident">
                                <strong title={displayName}>{displayName}</strong>
                                <span>{nicheLabel}</span>
                              </div>
                              <span className="lead-grip" title="Arraste para mover ou reordenar" aria-hidden="true">
                                <GripVertical size={14} />
                              </span>
                            </div>

                            <p className="lead-desc">{c.dossier?.pain || 'Sem dor registrada ainda.'}</p>

                            <div className="kb-card-meta">
                              {finTag ? (
                                <button type="button" className={`fin-status-dot tone-${finTag.tone} kb-fin-pill`} onClick={openFinance}>
                                  {finTag.text}
                                </button>
                              ) : st.id === 'fechado' ? (
                                <button
                                  type="button"
                                  className="kb-fin-pill-link"
                                  onClick={() => {
                                    setOrdContactId(c.id);
                                    setOrdCustomer(c.name);
                                    setShowNewOrder(true);
                                  }}
                                >
                                  <Wallet size={11} /> Sem pedido · gerar
                                </button>
                              ) : null}
                            </div>

                            <div className="lead-foot">
                              <div className="lead-metrica">
                                <span className="lead-valor">{fmtMoney(c.deal_value || 0)}</span>
                                {isHot && (
                                  <span className="lead-prio" title="Urgência alta">
                                    <Flame size={11} /> Alta
                                  </span>
                                )}
                              </div>
                              <div className="lead-acoes">
                                {sortMode === 'manual' && cardIdx > 0 && (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title="Subir na coluna"
                                    aria-label={`Subir ${displayName}`}
                                    onClick={() => moveCard('commercial', c.id, st.id, cardIdx - 1)}
                                  >
                                    <ArrowUp size={12} />
                                  </button>
                                )}
                                {sortMode === 'manual' && cardIdx < list.length - 1 && (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title="Descer na coluna"
                                    aria-label={`Descer ${displayName}`}
                                    onClick={() => moveCard('commercial', c.id, st.id, cardIdx + 1)}
                                  >
                                    <ArrowDown size={12} />
                                  </button>
                                )}
                                {prevStage && (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title={`Voltar para ${prevStage.label}`}
                                    aria-label={`Voltar ${displayName} para ${prevStage.label}`}
                                    onClick={() => moveCard('commercial', c.id, prevStage.id)}
                                  >
                                    <ChevronLeft size={14} />
                                  </button>
                                )}
                                <button
                                  className="lead-btn"
                                  type="button"
                                  title="Abrir conversa"
                                  aria-label={`Abrir conversa com ${displayName}`}
                                  onClick={() => openChat(c.id)}
                                >
                                  <MessageSquare size={13} />
                                </button>
                                <button
                                  className="lead-btn"
                                  type="button"
                                  title="Excluir cliente definitivamente"
                                  aria-label={`Excluir definitivamente ${displayName}`}
                                  disabled={busyId === c.id}
                                  onClick={() => deleteCustomer(c)}
                                >
                                  <Trash2 size={13} />
                                </button>
                                {nextStage && (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title={`Avançar para ${nextStage.label}`}
                                    aria-label={`Avançar ${displayName} para ${nextStage.label}`}
                                    onClick={() => moveCard('commercial', c.id, nextStage.id)}
                                  >
                                    <ChevronRight size={14} />
                                  </button>
                                )}
                              </div>
                            </div>
                          </article>
                        </React.Fragment>
                      );
                    })
                  )}
                  <MaisItens compacto resta={Math.max(0, list.length - (limiteRaia[st.id] || PASSO_RAIA))} total={list.length} passo={PASSO_RAIA} onMais={() => maisNaRaia(st.id)} />
                  {isDropTarget && <div className="raia-drop-hint">Soltar em {st.label}</div>}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        /* QUADRO OPERACIONAL (PEDIDOS) */
        <div className="funil-op-grade atlas-prod-board" aria-label="Quadro de produção">
          {operationalStages.map((st, stageIdx) => {
            const list = sortOrders(filteredOrders.filter(o =>
              boardLines(o)?.some(line => line.production_stage === st.id) ?? (effectiveOrderStage(o) === st.id)
            ));
            // O valor integral pertence apenas à etapa consolidada do pedido.
            const total = list.reduce((sum, o) => sum + (valueStage(o) === st.id ? Number(o.total_amount) || 0 : 0), 0);
            const share = totalBoardOperationalValue > 0 && st.id !== 'cancelado' ? Math.round((total / totalBoardOperationalValue) * 100) : 0;
            const prevOpStage = stageIdx > 0 && operationalStages[stageIdx - 1]?.id !== 'cancelado' ? operationalStages[stageIdx - 1] : null;
            const nextOpStage = operationalStages[stageIdx + 1]?.id !== 'cancelado' ? operationalStages[stageIdx + 1] : null;
            const isDropTarget = dragRef.current?.board === 'operational' && dropTarget?.stageId === st.id;

            return (
              <section
                key={st.id}
                className={`raia atlas-prod-lane ${isDropTarget ? 'is-drop-target' : ''}`} aria-label={st.label}
                data-stage-id={st.id}
                onDragOver={(e) => {
                  if (dragRef.current?.board !== 'operational') return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dropTarget?.stageId !== st.id) {
                    setDropTarget({ stageId: st.id, index: list.length });
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDropTarget((cur) => (cur?.stageId === st.id ? null : cur));
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const payloadRaw = e.dataTransfer.getData(KANBAN_MIME) || e.dataTransfer.getData('text/plain');
                  let id = dragRef.current?.id || '';
                  if (!id && payloadRaw) {
                    try { id = JSON.parse(payloadRaw).id; } catch { id = payloadRaw; }
                  }
                  const targetIdx = dropTarget?.stageId === st.id ? dropTarget.index : list.length;
                  const drag = dragRef.current;
                  dragRef.current = null;
                  setDraggingId(null);
                  setDropTarget(null);
                  if (id && drag?.itemMode && drag.fromStage && drag.fromStage !== st.id) {
                    const order = data.orders.find((item) => item.id === id);
                    if (order) void moveItemStageGroup(order, drag.fromStage, st.id);
                  } else if (id && !drag?.itemMode) {
                    moveCard('operational', id, st.id, targetIdx);
                  }
                }}
              >
                <header className="atlas-prod-lane-head">
                  <div className="atlas-prod-lane-title"><h3>{st.label}</h3><span aria-label={`${list.length} pedidos`}>{list.length}</span></div>
                  {veValores && <><div className="atlas-prod-lane-meta"><strong>{fmtMoney(total)}</strong><small>{share}%</small></div><div className="atlas-prod-lane-track" aria-hidden="true"><span style={{width:`${share}%`}}/></div></>}
                </header>

                <div className={st.id === 'concluido' ? 'raia-itens atlas-prod-lane-items kb-completed-cards' : 'raia-itens atlas-prod-lane-items'} tabIndex={st.id === 'concluido' && list.length ? 0 : undefined} aria-label={st.id === 'concluido' ? 'Pedidos concluídos' : undefined}>
                  {list.length === 0 ? (
                    <div className="raia-vazia atlas-prod-empty">Solte um pedido aqui</div>
                  ) : (
                    list.slice(0, limiteRaia[`op:${st.id}`] || PASSO_RAIA).map((o, cardIdx) => {
                      const lines = boardLines(o)?.filter(line => line.production_stage === st.id);
                      const allItemLines = o.production?.lines?.length ? o.production.lines : o.items;
                      const fin = byOrderFin[o.id];
                      const finTag = finBadgeLabel(fin?.status);
                      const isDragging = draggingId === o.id;
                      const cardPendingQty = Number(o.production?.remaining_qty ?? Math.max(0, Number(o.production?.total_qty || 0) - Number(o.production?.finished_qty || 0)));
                      const reviewStageIndex = operationalStages.findIndex((stage) => ['conferencia', 'pronto', 'entrega', 'concluido'].includes(stage.id) || /confer|pront|entreg|conclu/i.test(stage.label));
                      const currentStageIndex = operationalStages.findIndex((stage) => stage.id === st.id);
                      const needsProductionReview = reviewStageIndex >= 0 && currentStageIndex >= reviewStageIndex && cardPendingQty > 0;
                      const showInsertBefore = isDropTarget && dropTarget?.index === cardIdx && draggingId !== o.id;

                      return (
                        <React.Fragment key={o.id}>
                          {showInsertBefore && <div className="kb-drop-line" />}
                          <article
                            draggable={busyId !== o.id}
                            data-entity-id={o.id}
                            onDragStart={(e) => {
                              dragRef.current = { board: 'operational', id: o.id, fromStage: st.id, itemMode: o.production?.mode === 'item' };
                              setDraggingId(o.id);
                              e.dataTransfer.setData(KANBAN_MIME, JSON.stringify({ board: 'operational', id: o.id }));
                              e.dataTransfer.setData('text/plain', o.id);
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                            onDragOver={(e) => {
                              if (dragRef.current?.board !== 'operational' || dragRef.current.id === o.id) return;
                              e.preventDefault();
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              const before = e.clientY < rect.top + rect.height / 2;
                              const nextIdx = before ? cardIdx : cardIdx + 1;
                              if (dropTarget?.stageId !== st.id || dropTarget.index !== nextIdx) {
                                setDropTarget({ stageId: st.id, index: nextIdx });
                              }
                            }}
                            onDragEnd={() => {
                              dragRef.current = null;
                              setDraggingId(null);
                              setDropTarget(null);
                            }}
                            className={`lead-card atlas-prod-card ${isDragging ? 'is-dragging' : ''} ${busyId === o.id ? 'is-busy' : ''} ${needsProductionReview ? 'has-production-review' : ''}`}
                            tabIndex={0}
                            onClick={() => openOrderAssets(o, lines?.[0]?.id)}
                            onKeyDown={(e) => {
                              if (e.key !== 'Enter' || e.target !== e.currentTarget || (e.target as HTMLElement).closest('button, a, input, select, textarea')) return;
                              e.preventDefault();
                              openOrderAssets(o, lines?.[0]?.id);
                            }}
                          >
                            <div className="lead-card-head">
                              <span className="atlas-prod-avatar" aria-hidden="true">{o.customer_name.split(/\s+/).filter(Boolean).slice(0,2).map(n=>n[0]).join('').toUpperCase()}</span>
                              <div className="lead-ident">
                                <strong title={o.customer_name}>{o.customer_name}</strong>
                                {allItemLines?.length ? (
                                  <ul className="kb-card-items" aria-label="Itens do pedido" tabIndex={(lines ?? allItemLines).length > 5 ? 0 : undefined}>
                                    {(lines ?? allItemLines).map(line => (
                                      <li key={line.id} title={line.item_name}>{line.ordered_qty ?? line.quantity}× {line.item_name}</li>
                                    ))}
                                  </ul>
                                ) : <span>{o.quantity}× {o.item_name}</span>}
                              </div>
                              <span className="lead-grip" aria-hidden="true">
                                <GripVertical size={14} />
                              </span>
                            </div>

                            {needsProductionReview && <div className="kb-production-review-warning" role="status">Revisar com cuidado. Ainda há {cardPendingQty} unidade(s) pendente(s).</div>}

                            {o.production && (o.production.total_qty > 0 || o.production.blockers.length > 0) && (
                              <div className="kb-production-meta">
                                <span>Pedido: {o.production.finished_qty}/{o.production.total_qty}</span>
                                {o.production.blockers.length > 0 && <strong>{o.production.blockers.length} bloqueio(s)</strong>}
                                {o.production.total_qty>0 && <div className="atlas-prod-progress" role="progressbar" aria-label="Progresso do pedido" aria-valuemin={0} aria-valuemax={o.production.total_qty} aria-valuenow={Math.min(o.production.total_qty,Math.max(0,o.production.finished_qty))}><span style={{width:`${Math.min(100,Math.max(0,o.production.finished_qty/o.production.total_qty*100))}%`}}/></div>}
                              </div>
                            )}
                            {o.financial && (
                              <div className="kb-production-meta">
                                <span>{o.financial.outstandingCents > 0 ? 'A receber' : 'Recebido'}</span>
                                {o.financial.cardReview ? <strong>Cartão em revisão</strong> : o.financial.cardCaptured ? <strong>Cartão aprovado, a liquidar</strong> : o.financial.depositOutstandingCents > 0 && <strong>Sinal pendente</strong>}
                              </div>
                            )}

                            {finTag && (
                              <div className="kb-card-meta">
                                <button type="button" className={`fin-status-dot tone-${finTag.tone} kb-fin-pill`} onClick={openFinance}>
                                  Financeiro: {finTag.text}
                                </button>
                              </div>
                            )}

                            <div className="lead-foot">
                              {veValores && valueStage(o) === st.id && <span className="lead-valor">{fmtMoney(o.total_amount || 0)}</span>}
                              <div className="lead-acoes">
                                <button className="lead-btn" type="button" title="Abrir orçamento para impressão" onClick={(e) => { e.stopPropagation(); window.open(`/api/orders/${o.id}/documents/quotation`, '_blank', 'noopener,noreferrer'); }}>
                                  <FileText size={13} />
                                </button>
                                <button className="lead-btn" type="button" title="Abrir ordem de serviço — cliente" onClick={(e) => { e.stopPropagation(); window.open(`/api/orders/${o.id}/documents/service-order`, '_blank', 'noopener,noreferrer'); }}>
                                  <FileText size={13} />
                                </button>
                                <button className="lead-btn" type="button" title="Abrir ordem de serviço — interna" onClick={(e) => { e.stopPropagation(); window.open(`/api/orders/${o.id}/documents/internal-service-order`, '_blank', 'noopener,noreferrer'); }}>
                                  <FileText size={13} />
                                </button>
                                {!lines && prevOpStage && st.id !== 'cancelado' && (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title={`Voltar para ${prevOpStage.label}`}
                                    onClick={() => moveCard('operational', o.id, prevOpStage.id)}
                                  >
                                    <ChevronLeft size={14} />
                                  </button>
                                )}
                                {!lines && nextOpStage && st.id !== 'cancelado' && (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title={`Avançar para ${nextOpStage.label}`}
                                    onClick={() => moveCard('operational', o.id, nextOpStage.id)}
                                  >
                                    <ChevronRight size={14} />
                                  </button>
                                )}
                                {st.id !== 'cancelado' ? (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title="Cancelar pedido (cancela título em aberto e devolve estoque)"
                                    onClick={() => moveCard('operational', o.id, 'cancelado')}
                                  >
                                    <XCircle size={13} />
                                  </button>
                                ) : (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title="Reabrir pedido em Recebido"
                                    onClick={() => moveCard('operational', o.id, 'recebido')}
                                  >
                                    <ChevronLeft size={14} />
                                  </button>
                                )}
                              </div>
                            </div>
                          </article>
                        </React.Fragment>
                      );
                    })
                  )}
                  <MaisItens compacto resta={Math.max(0, list.length - (limiteRaia[`op:${st.id}`] || PASSO_RAIA))} total={list.length} passo={PASSO_RAIA} onMais={() => maisNaRaia(`op:${st.id}`)} />
                  {isDropTarget && <div className="raia-drop-hint">Soltar em {st.label}</div>}
                </div>
              </section>
            );
          })}
        </div>
      ))}

      {/* Drawer de Histórico de Movimentações do Kanban */}
      {assetOrder && createPortal((
        <div className={`kb-order-sheet-veil ${view === 'pedidos' || view === 'kanban' ? 'atlas-order-sheet-veil' : ''}`} role="presentation" onClick={() => setAssetOrder(null)}>
          <section className="kb-order-sheet" role="dialog" aria-modal="true" aria-label="Arquivos e arte do pedido" onClick={(e) => e.stopPropagation()}>
            <header className="kb-order-sheet-head"><div><span className="kb-order-eyebrow">PEDIDO · {assetOrder.id}</span><h2>{assetOrder.customer_name}</h2><p>Prazo: {assetOrder.expected_delivery_at?.slice(0, 10) || assetOrder.deadline_at?.slice(0, 10) || 'Sem prazo'} · {operationalStages.find((stage) => stage.id === assetOrder.op_stage)?.label || assetOrder.op_stage}</p></div><button type="button" className="kb-order-close" onClick={() => setAssetOrder(null)} aria-label="Fechar">×</button></header>
            <nav className="kb-order-tabs" role="tablist" aria-label="Seções do pedido" style={{ '--tab-index': ['Itens', 'Produção', 'Ficha técnica', 'Financeiro', 'Arquivos e arte'].indexOf(activeOrderTab), '--tab-row': activeOrderTab === 'Financeiro' || activeOrderTab === 'Arquivos e arte' ? 1 : 0 } as React.CSSProperties}>
              <span className="kb-order-tab-indicator" aria-hidden="true" />
              {(['Itens', 'Produção', 'Ficha técnica', 'Financeiro', 'Arquivos e arte'] as const).map((tab) => <button key={tab} type="button" role="tab" aria-selected={activeOrderTab === tab} onClick={() => setActiveOrderTab(tab)}>{tab}</button>)}
            </nav>
            <div className="kb-order-sheet-body">
            {assetBusy && <p className="muted">Atualizando…</p>}
            <section hidden={activeOrderTab !== 'Itens'} className="kb-item-production-overview" aria-label="Detalhes dos itens do pedido">
              <h3>Itens do pedido</h3>
              <div className="atlas-order-detail-logistics"><span>Logística</span>{view === 'kanban' ? logisticsSelector(assetOrder) : <span className="kb-order-logistics-status">{logisticsLabel(assetOrder) || 'Estado não informado'}</span>}</div>
              <OrderExchangePanel order={assetOrder} lines={assetOrder.production?.lines || assetOrder.items || []} products={data.products || []} onSaved={async (updatedOrder) => {
                const production = await fetch(`/api/production/orders/${assetOrder.id}`).then((r) => r.json());
                setAssetOrder({ ...assetOrder, ...updatedOrder, production });
                const exchangeData = await fetch(`/api/orders/${assetOrder.id}/exchanges`).then((r) => r.json());
                setExchangedLineIds((exchangeData.exchanges || []).map((exchange: any) => exchange.original_line_id));
                await reloadBootstrap();
                emitZapFlowSync(['kanban', 'finance', 'catalog', 'dashboard']);
              }} renderLine={(line, remove) => {
                if (exchangedLineIds.includes(line.id)) return null;
                const ordered = Number(line.ordered_qty ?? line.quantity ?? 0);
                const completed = Number(line.completed_qty ?? 0);
                const cancelled = Number(line.cancelled_qty ?? 0);
                const remaining = Math.max(0, ordered - completed - cancelled);
                const stageId = assetOrder.production?.mode === 'item' ? line.production_stage : assetOrder.op_stage;
                const stage = operationalStages.find((item) => item.id === stageId)?.label || stageId;
                const progress = ordered > 0 ? Math.min(100, Math.round(((completed + cancelled) / ordered) * 100)) : 0;
                const stageIndex = operationalStages.findIndex((item) => item.id === stageId);
                const reviewStageIndex = operationalStages.findIndex((item) => ['conferencia', 'pronto', 'entrega', 'concluido'].includes(item.id) || /confer|pront|entreg|conclu/i.test(item.label));
                const itemNeedsReview = remaining > 0 && reviewStageIndex >= 0 && stageIndex >= reviewStageIndex;
                const wasExchanged = exchangedLineIds.includes(line.id);
                const isItemCancelled = ordered > 0 && cancelled >= ordered;
                const isItemComplete = ordered > 0 && remaining === 0 && !wasExchanged && !isItemCancelled;
                return <article key={line.id} className={itemNeedsReview ? 'has-item-review' : ''}>
                  <div className={`kb-order-line-main ${itemNeedsReview ? 'needs-review' : ''} ${isItemComplete ? 'is-complete' : ''}`}><div><strong>{line.item_name}</strong><span>{ordered} unidades</span></div><span className={`kb-order-stage ${stageId === 'em_producao' ? 'is-producing' : ''} ${isItemComplete ? 'is-complete' : ''}`}>{isItemCancelled ? 'Cancelado' : isItemComplete ? 'Pronto' : stage}</span><div className={`kb-order-line-progress ${isItemComplete ? 'is-complete' : ''}`}><div className={`kb-order-progress ${isItemComplete ? 'is-complete' : ''}`} role="progressbar" aria-label={`Progresso de ${line.item_name}`} aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${progress}%` }} /></div><p><strong>Feitos: {completed}</strong><span>Pendentes: {remaining}</span></p></div><small className="kb-order-cancelled">Cancelados: {cancelled} {remove}</small>{itemNeedsReview && <div className="kb-order-review-warning" role="status">Revisar com cuidado. Restam {remaining} unidade(s) pendente(s); confirme que o item está pronto ou atualize as quantidades.</div>}</div>
                </article>;
              }} />
            </section>
            <OrderTechnicalPanel hidden={activeOrderTab !== 'Ficha técnica'} key={`technical-${assetOrder.id}`} order={assetOrder} responsibleLabel={listOperators.find((person) => person.id === assetOrder.responsible_id)?.nome} />
            <section hidden={activeOrderTab !== 'Produção'} className="kb-item-production">
              <h4>Produção</h4>
              {assetOrder.op_stage === 'recebido' && <button type="button" className="btn" disabled={assetBusy} onClick={() => void deleteIncorrectOrder(assetOrder)}>Excluir pedido incorreto</button>}
              {view === 'kanban' && assetOrder.production?.mode !== 'item' && (
                <button type="button" className="btn" disabled={assetBusy} onClick={setItemProductionMode}>Controlar etapas por item</button>
              )}
              {assetOrder.production?.lines?.filter(line => !exchangedLineIds.includes(line.id)).map((line) => (
                <div key={line.id}>
                  <div><strong>{line.item_name}</strong><small>{line.ordered_qty > 0 && (line.cancelled_qty ?? 0) >= line.ordered_qty ? "Cancelado" : line.ordered_qty > 0 && line.remaining_qty === 0 ? <span className="kb-order-stage is-complete">Pronto</span> : <>{line.remaining_qty ?? line.ordered_qty} pendentes de {line.ordered_qty}</>}</small></div>
                  {view === 'kanban' && assetOrder.production?.mode === 'item' && (line.remaining_qty ?? (line.ordered_qty - (line.completed_qty ?? 0) - (line.cancelled_qty ?? 0))) > 0 && <select title="Etapa no Kanban" aria-label={`Etapa de produção de ${line.item_name}`} value={line.production_stage} disabled={assetBusy || assetOrder.op_stage === 'cancelado' || productionBusyLine === line.id} onChange={(e) => void moveProductionLine(line.id, e.target.value)}>
                    {operationalStages.filter((stage) => stage.id !== 'cancelado' && stage.enabled !== false).map((stage) => <option key={stage.id} value={stage.id}>{stage.label}</option>)}
                  </select>}
                  {view === 'kanban' ? <form className="kb-production-quantity-form" key={`${line.completed_qty}-${line.cancelled_qty}`} onSubmit={(e) => {
                    e.preventDefault();
                    const values = new FormData(e.currentTarget);
                    void productionMutation(`/api/production/orders/${assetOrder.id}/progress`, 'POST', {
                      lineId: line.id, completedQty: Number(values.get('completed')), cancelledQty: Number(values.get('cancelled')), expectedVersion: assetOrder.production?.aggregate_version,
                    });
                  }}>
                    {(['completed', 'cancelled'] as const).map((field) => {
                      const label = field === 'completed' ? 'Produzidos' : 'Cancelados';
                      const other = field === 'completed' ? 'cancelled' : 'completed';
                      const adjust = (button: HTMLButtonElement, delta: number) => {
                        const form = button.closest('form');
                        const input = form?.elements.namedItem(field) as HTMLInputElement | null;
                        const otherInput = form?.elements.namedItem(other) as HTMLInputElement | null;
                        if (!input) return;
                        const max = Math.max(0, Number(line.ordered_qty) - Number(otherInput?.value || 0));
                        const current = Number(input.value || 0);
                        input.value = String(Math.max(0, Math.min(max, current + delta)));
                        input.dispatchEvent(new Event('input', { bubbles: true }));
                      };
                      const inputId = `production-${line.id}-${field}`;
                      return <div className="kb-production-quantity-control" key={field}><label htmlFor={inputId}>{label}</label><span className="kb-production-stepper"><button type="button" aria-label={`Diminuir ${label.toLowerCase()} de ${line.item_name}`} disabled={assetBusy || assetOrder.op_stage === 'cancelado'} onClick={(e) => adjust(e.currentTarget, -1)}>−</button><input id={inputId} name={field} type="number" min={0} max={line.ordered_qty} step="any" defaultValue={line[field === 'completed' ? 'completed_qty' : 'cancelled_qty'] ?? 0} required disabled={assetBusy || assetOrder.op_stage === 'cancelado'} /><button type="button" aria-label={`Aumentar ${label.toLowerCase()} de ${line.item_name}`} disabled={assetBusy || assetOrder.op_stage === 'cancelado'} onClick={(e) => adjust(e.currentTarget, 1)}>+</button></span></div>;
                    })}
                    <Button type="submit" disabled={assetBusy || assetOrder.op_stage === 'cancelado'}>Salvar quantidades</Button>
                  </form> : <div><span>Produzidos: {line.completed_qty ?? 0}</span> · <span>Cancelados: {line.cancelled_qty ?? 0}</span>{assetOrder.production?.mode === 'item' && <p>Etapa: {operationalStages.find(stage=>stage.id===line.production_stage)?.label || line.production_stage}</p>}</div>}
                  {line.checklist?.map((checklist) => (
                    <fieldset key={checklist.id}>
                      <legend>{checklist.template_name}</legend>
                      {checklist.items.map((task, index) => (
                        <label key={index}><input type="checkbox" checked={task.done} disabled={view !== 'kanban' || assetBusy} onChange={(e) => void productionMutation(`/api/production/orders/${assetOrder.id}/checklists/${checklist.id}`, 'PATCH', { index, done: e.target.checked })} />{task.text}</label>
                      ))}
                    </fieldset>
                  ))}
                </div>
              ))}
              {view === 'kanban' && <button type="button" className="btn" disabled={assetBusy} onClick={() => {
                const reason = window.prompt('Motivo do bloqueio')?.trim();
                if (reason) void productionMutation(`/api/production/orders/${assetOrder.id}/blockers`, 'POST', { reason });
              }}>Registrar bloqueio</button>}
              {assetOrder.production?.blockers.map((blocker) => (
                <div key={blocker.id}><span>{blocker.reason}</span> {view === 'kanban' && <button type="button" className="btn" disabled={assetBusy} onClick={() => void productionMutation(`/api/production/blockers/${blocker.id}`, 'PATCH', {})}>Resolver bloqueio</button>}</div>
              ))}
            </section>
            <div hidden={activeOrderTab !== 'Financeiro'}><OrderFinancialPanel key={assetOrder.id} orderId={assetOrder.id} active={activeOrderTab === 'Financeiro'} /></div>
            <section hidden={activeOrderTab !== 'Arquivos e arte'} className="kb-order-assets" aria-label="Arquivos e arte">
              <h3>Arquivos e arte</h3>
              <div className="kb-order-assets-controls">
            <label>Item <select aria-label="Item dos arquivos" value={assetLineId} onChange={(event) => { setAssetLineId(event.target.value); setAssetPersonalizationId(''); setAssetUnit(1); }}>
              {assetOrder.items?.map((line) => <option key={line.id} value={line.id}>{line.item_name}</option>)}
            </select></label>
            <label>Destino da arte <select value={assetPersonalizationId} onChange={(event) => setAssetPersonalizationId(event.target.value)}>
              <option value="">Item inteiro</option>
              {assetState.personalizations.filter((p) => p.order_line_id === assetLineId).map((p) => <option key={p.id} value={p.id}>Unidade {p.unit_index} · {p.specs.texto?.trim?.() || p.specs.name?.trim?.() || p.specs.nome?.trim?.()}</option>)}
            </select></label>
            <label className="btn btn-acao">Anexar arquivo<input hidden type="file" accept="image/png,image/jpeg,application/pdf" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadOrderAsset(f, 'attachment'); e.currentTarget.value = ''; }} /></label>
            <label className="btn">Enviar nova arte<input hidden type="file" accept="image/png,image/jpeg,application/pdf" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadOrderAsset(f, 'artwork'); e.currentTarget.value = ''; }} /></label>
            <h4>Anexos</h4>{assetState.attachments.map((a) => <p key={a.id}><a href={`/api/orders/${assetOrder.id}/attachments/${a.id}`} target="_blank" rel="noreferrer">{a.filename}</a> · {a.mime}</p>)}
            {pixStatus && pixStatus !== 'not_applicable' && pixStatus !== 'unavailable' && assetLine && assetState.attachments.filter(a => a.order_line_id === assetLineId && !assetState.artwork.some(v => v.attachment_id === a.id)).map(a => <p key={'art-' + a.id}><button type="button" className="btn" disabled={assetBusy} onClick={() => void mutateAsset(async order => {
              const response = await fetch(`/api/orders/${order.id}/lines/${assetLine.id}/artwork-versions`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({attachmentId:a.id,personalizationId:assetPersonalizationId || null})});
              const result=await response.json(); if (!response.ok || !result.ok) throw new Error(result.error || 'Versão não confirmada.');
            })}>Usar anexo como arte: {a.filename}</button></p>)}
            <h4>Personalizações</h4>
            {assetLine && <form onSubmit={async (event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const texto = String(new FormData(form).get('texto') ?? '').trim();
              if (!texto) { toast('Informe o nome da unidade personalizada.'); return; }
              try {
                const saved = await fetch(`/api/orders/${assetOrder.id}/lines/${assetLine.id}/personalizations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ unitIndex: assetUnit, specs: { texto } }) }).then((r) => r.json());
                if (!saved.ok) throw new Error(saved.error);
                form.reset();
                await openOrderAssets(assetOrder);
              } catch (error) { toast(error instanceof Error ? error.message : 'Falha ao salvar personalização.'); }
            }}>
              <label>Unidade <input type="number" min={1} max={assetLine.ordered_qty} value={assetUnit} onChange={(event) => setAssetUnit(Number(event.target.value))} required /></label>
              <label>Texto <input name="texto" required /></label>
              <button type="submit" className="btn">Adicionar personalização</button>
            </form>}
            {assetState.personalizations.filter((p) => p.order_line_id === assetLineId).map((p) => <p key={p.id}>Unidade {p.unit_index}: {JSON.stringify(p.specs)}</p>)}
            {pixStatus && pixStatus !== 'not_applicable' && <section aria-label="Sinal Pix da Clara">
              <h4>Sinal Pix</h4>
              <p role="status">{claraPixLabels[pixStatus]}</p>
              {pixStatus === 'ready' && <button type="button" className="btn btn-acao" disabled={assetBusy || !veValores} onClick={() => void mutateAsset(requestClaraPix)}>Solicitar sinal via Pix</button>}
            </section>}
            <h4>Histórico de arte</h4>{assetState.artwork.filter((v) => v.order_line_id === assetLineId).map((v) => {
              const pending = v.status === 'pending' && !assetState.artwork.some((newer) => newer.order_line_id === v.order_line_id && newer.personalization_id === v.personalization_id && newer.version_no > v.version_no);
              const source = approvalSources[v.id];
              return <div key={v.id} className="card-row"><span>{v.personalization_id ? `Unidade ${assetState.personalizations.find((p) => p.id === v.personalization_id)?.unit_index ?? '?'}` : 'Item inteiro'} / v{v.version_no} · {artworkStatusLabel[v.status] || v.status}</span>
                {pending && <div>
                  {v.attachment_id && <ArtworkReviewDelivery key={assetOrder.id + ':' + v.id} orderId={assetOrder.id} versionId={v.id} disabled={assetBusy} />}
                  {pixStatus === 'not_applicable' ? <button type="button" className="btn" disabled={assetBusy} onClick={() => void reviewArtwork(v.id, 'approved')}>Aprovar</button>
                    : pixStatus && pixStatus !== 'unavailable' && <><label>Confirmação humana <select aria-label="Origem da aprovação da arte" value={source || ''} onChange={e => setApprovalSources(prev => ({...prev, [v.id]: e.target.value as ArtApprovalSource | ''}))}>
                      <option value="">Selecione a confirmação</option><option value="supplied_ready">Arte enviada pelo cliente, pronta para produção</option><option value="customer_approved">Cliente aprovou a arte criada pela equipe</option>
                    </select></label>
                    <button type="button" className="btn" disabled={assetBusy || !source || !v.attachment_id} onClick={() => source && void reviewArtwork(v.id, 'approved', source)}>Aprovar arte</button>
                    {pixStatus === 'awaiting_art' && <button type="button" className="btn btn-acao" disabled={assetBusy || !source || !v.attachment_id || !veValores} onClick={() => source && void reviewArtwork(v.id, 'approved', source, true)}>Aprovar e solicitar sinal via Pix</button>}
                    </>}
                  <button type="button" className="btn" disabled={assetBusy} onClick={() => void reviewArtwork(v.id, 'rejected')}>Rejeitar</button>
                  <button type="button" className="btn" disabled={assetBusy} onClick={() => void reviewArtwork(v.id, 'revision_requested')}>Pedir revisão</button>
                </div>}
              </div>;
            })}
              </div>
            </section>
            </div>
          </section>
        </div>
      ), document.body)}

      {/* Drawer de Histórico de Movimentações do Kanban */}
      {historyOpen && (
        <aside className="proposal-drawer-backdrop" role="dialog" aria-modal="true" aria-label="Histórico do Kanban" onClick={() => setHistoryOpen(false)}>
          <section className="proposal-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="proposal-drawer-head">
              <div>
                <span className="proposal-kicker">AUDITORIA DO FUNIL</span>
                <h3>Histórico de movimentações</h3>
              </div>
              <button type="button" className="btn btn-quieto" aria-label="Fechar" onClick={() => setHistoryOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="proposal-fields">
              {historyLoading ? (
                <p className="cli-d-muted">Carregando histórico...</p>
              ) : historyItems.length === 0 ? (
                <p className="cli-d-muted">Nenhuma movimentação registrada ainda neste quadro.</p>
              ) : (
                <div className="trk-flat-list">
                  {historyItems.map((h) => (
                    <div key={h.id} className="trk-flat-item" style={{ alignItems: 'flex-start' }}>
                      <div className="trk-flat-main">
                        <strong>{h.entity_name}</strong>
                        <span>
                          {h.from_stage ? `${h.from_stage} → ${h.to_stage}` : `Criado em ${h.to_stage}`} · {h.actor}
                        </span>
                        {h.note && <span style={{ color: 'var(--tinta-2)' }}>{h.note}</span>}
                      </div>
                      <span className="mono" style={{ fontSize: 11.5, color: 'var(--tinta-3)', whiteSpace: 'nowrap' }}>
                        {fmtDateTime(h.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </aside>
      )}
    </div>
  );
}
