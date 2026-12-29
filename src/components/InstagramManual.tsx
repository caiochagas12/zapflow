import { useEffect, useRef, useState } from 'react';
import { Instagram, RefreshCw, ExternalLink, Send, AlertCircle } from 'lucide-react';
import { CABECALHO_UNIDADE } from '../lib/unidade-da-aba';
import './instagram-manual.css';

type Scope = { unitId: string; actorId: string };
type Connection = { accountId: string; username: string; status: string; expiresAt: number | null };
type Status = { enabled: boolean; connection: Connection | null };
type Account = { id: string; username: string };
type Conversation = { id: string; accountId: string; senderId: string; lastInboundMs: number; lastMessageMs: number; canSend: boolean };
type Message = { id: string; direction: 'inbound' | 'outbound'; body: string; status: string; timestampMs: number; actorId: string | null };

async function api<T>(unitId: string, path: string, method = 'GET', body?: object): Promise<T> {
  const response = await fetch('/api/instagram' + path, {
    method, headers: { [CABECALHO_UNIDADE]: unitId, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(response.status === 403 ? 'Sem acesso ao Instagram nesta unidade.' : 'Não foi possível concluir a operação. Atualize o estado.');
  return result as T;
}
function date(ms: number) { return ms > 0 ? new Date(ms).toLocaleString('pt-BR') : '—'; }
function label(connection: Connection | null, enabled: boolean) {
  if (!enabled) return 'Não configurado';
  switch (connection?.status) {
    case 'connected': return 'Conectado';
    case 'reconnect': return 'Reconexão necessária';
    case 'pending': return 'Conexão pendente';
    default: return 'Não conectado';
  }
}
function officialOAuth(value: string) {
  const url = new URL(value);
  if (url.origin !== 'https://www.facebook.com' || url.pathname !== '/dialog/oauth' || url.username || url.password) throw new Error('Endereço de autorização inválido.');
  return url.href;
}

export function InstagramChannelSwitcher(props: Scope & {selected: boolean; blocked: boolean; onSelect:(selected:boolean)=>void}) {
  return <ChannelSwitcher key={props.unitId+':'+props.actorId} {...props}/>;
}
function ChannelSwitcher({unitId,selected,blocked,onSelect}: Scope & {selected:boolean;blocked:boolean;onSelect:(selected:boolean)=>void}) {
  const [status,setStatus]=useState<Status|null>(null);
  useEffect(()=>{
    let active=true;
    api<Status>(unitId,'/status').then(value=>{if(active)setStatus(value)}).catch(()=>{if(active)setStatus(null)});
    return ()=>{active=false};
  },[unitId]);
  const available=status?.enabled===true;
  return <div className="ig-channel-switcher" role="group" aria-label="Canal de conversas">
    <button type="button" aria-pressed={!selected} onClick={()=>onSelect(false)}>WhatsApp</button>
    <button type="button" aria-pressed={selected} disabled={blocked||!available} title={status?label(status.connection,status.enabled):'Estado indisponível'} onClick={()=>onSelect(true)}><Instagram size={16} aria-hidden/> Instagram</button>
    {!available&&<small role="status">{status?'Instagram não configurado':'Instagram: estado indisponível'}</small>}
  </div>;
}

export function InstagramConnectionCard(props: Scope & { canConnect: boolean }) {
  return props.unitId && props.actorId ? <ConnectionCard key={props.unitId + ':' + props.actorId} {...props}/> : null;
}
function ConnectionCard({ unitId, canConnect }: Scope & { canConnect: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [request, setRequest] = useState<{ id: string; url: string } | null>(null);
  const [phase, setPhase] = useState('');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selected, setSelected] = useState('');
  const lock = useRef(false);
  const load = async () => { setStatus(null); setStatus(await api<Status>(unitId, '/status')); };
  const action = async (work: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await work(); } catch (e) { setError((e as Error).message); }
    finally { lock.current = false; setBusy(false); }
  };
  useEffect(() => { void action(load); }, []);
  function reset() { setRequest(null); setPhase(''); setAccounts([]); setSelected(''); }
  const connect = () => action(async () => {
    reset();
    const next = await api<{requestId: string; url: string}>(unitId, '/connect/start', 'POST');
    setRequest({id: next.requestId, url: officialOAuth(next.url)}); setPhase('waiting');
  });
  const check = () => action(async () => {
    if (!request) return;
    const result = await api<{phase: string}>(unitId, '/connect/' + encodeURIComponent(request.id));
    setPhase(result.phase);
  });
  const exchange = () => action(async () => {
    if (!request) return;
    const result = await api<{accounts: Account[]}>(unitId, '/connect/' + encodeURIComponent(request.id) + '/exchange', 'POST');
    setAccounts(result.accounts); setPhase('select');
  });
  const select = () => action(async () => {
    if (!request || !selected) return;
    await api<Connection>(unitId, '/connect/' + encodeURIComponent(request.id) + '/select', 'POST', {accountId: selected});
    reset(); await load();
  });
  const disconnect = () => action(async () => {
    const result = await api<{remoteCleanupPending?: boolean}>(unitId, '/disconnect', 'POST');
    reset(); await load();
    if (result.remoteCleanupPending) setError('Desconectado localmente. A limpeza junto à Meta está pendente.');
  });
  return <section className="ig-manual-card" aria-label="Integração Instagram">
    <header><span className="ig-channel"><Instagram size={20}/> Instagram</span><span role="status" className="ig-status">{status ? label(status.connection, status.enabled) : busy ? 'Consultando…' : 'Estado indisponível'}</span></header>
    <p>Mensagens diretas de uma conta profissional. Atendimento manual; a Clara não responde por este canal.</p>
    {status?.connection && <p><strong>{status.connection.username || status.connection.accountId}</strong>{status.connection.expiresAt ? ' · Expira em ' + date(status.connection.expiresAt) : ''}</p>}
    {!status?.enabled && status && <p>É necessária configuração no servidor e habilitação da integração oficial Meta. Nenhuma senha ou chave deve ser inserida aqui.</p>}
    {status?.enabled && !canConnect && <p>Somente o proprietário pode conectar ou desconectar.</p>}
    {canConnect && status?.enabled && status.connection?.status !== 'connected' && <button className="btn" disabled={busy} onClick={connect}>Conectar Instagram</button>}
    {canConnect && status?.connection && status.connection.status !== 'disconnected' && <button className="btn" disabled={busy} onClick={disconnect}>Desconectar Instagram</button>}
    {!status?.enabled && <button className="btn" disabled>Conectar Instagram</button>}
    <button className="btn ig-refresh" disabled={busy} onClick={() => action(load)}><RefreshCw size={14}/> Atualizar estado</button>
    {canConnect && status?.enabled && request && <div className="ig-flow">
      <a href={request.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Autorizar na Meta <ExternalLink size={14}/></a>
      <p>{phase === 'received' ? 'Autorização recebida. Continue para consultar as contas.' : phase === 'select' ? 'Selecione a conta profissional desta unidade.' : 'Após autorizar no site oficial, volte e consulte o estado.'}</p>
      {phase !== 'select' && <button className="btn" disabled={busy} onClick={check}>Consultar autorização</button>}
      {phase === 'received' && <button className="btn" disabled={busy} onClick={exchange}>Consultar contas</button>}
      {phase === 'select' && <><label>Conta profissional<select value={selected} onChange={e => setSelected(e.target.value)} disabled={busy}><option value="">Selecione uma conta</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.username || a.id}</option>)}</select></label><button className="btn" disabled={busy || !selected} onClick={select}>Confirmar conta</button></>}
      <button className="btn" disabled={busy} onClick={reset}>Fechar configuração</button>
    </div>}
    {error && <p role="alert" className="ig-error"><AlertCircle size={15}/>{error}</p>}
  </section>;
}

export function InstagramManualInbox(props: Scope & { canEdit: boolean }) {
  return props.unitId && props.actorId ? <Inbox key={props.unitId + ':' + props.actorId} {...props}/> : null;
}
function Inbox({unitId, canEdit}: Scope & {canEdit: boolean}) {
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [chosen, setChosen] = useState('');
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [clock, setClock] = useState(Date.now);
  const lock = useRef(false);
  const chosenRef = useRef('');
  const active = conversations?.find(c => c.id === chosen);
  const permitted = !!(active?.canSend && clock - active.lastInboundMs < 86400000 && clock >= active.lastInboundMs && canEdit);
  const validText = !!text.trim() && [...text.trim()].length < 1000 && new TextEncoder().encode(text.trim()).length <= 1000;
  const loadList = async () => {
    const result = await api<{conversations: Conversation[]}>(unitId, '/conversations');
    setConversations(result.conversations);
    if (!result.conversations.some(c => c.id === chosenRef.current)) { chosenRef.current = ''; setChosen(''); setMessages(null); setText(''); }
  };
  const loadThread = async (id: string) => {
    const result = await api<{messages: Message[]}>(unitId, '/conversations/' + encodeURIComponent(id) + '/messages');
    if (chosenRef.current === id) setMessages(result.messages);
  };
  const action = async (work: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await work(); } catch(e) { setError((e as Error).message); }
    finally { lock.current = false; setBusy(false); }
  };
  const refresh = () => action(async () => {
    setConversations(null); setMessages(null);
    await loadList(); if (chosenRef.current) await loadThread(chosenRef.current);
    setClock(Date.now());
  });
  useEffect(() => { void refresh(); const timer = window.setInterval(() => setClock(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const open = (id: string) => action(async () => {
    chosenRef.current = id; setChosen(id); setMessages(null); setText(''); await loadThread(id);
  });
  const send = () => action(async () => {
    if (!permitted || !validText || !chosenRef.current || !active || Date.now() - active.lastInboundMs >= 86400000 || Date.now() < active.lastInboundMs) return;
    const id = chosenRef.current, draft = text.trim(), requestId = crypto.randomUUID();
    setText('');
    try {
      const result = await api<{ok: boolean; message: Message}>(unitId, '/conversations/' + encodeURIComponent(id) + '/send', 'POST', {text:draft, requestId});
      if (!result.ok || result.message.status !== 'sent') throw new Error('Envio não confirmado.');
    } catch { setError('Envio não confirmado. Confira o histórico antes de enviar outra mensagem. Não haverá reenvio automático.'); }
    try { await loadList(); if (chosenRef.current === id) await loadThread(id); }
    catch { setConversations(null); setMessages(null); setError('Não foi possível atualizar o histórico. Atualize antes de enviar outra mensagem.'); }
  });
  const statuses: Record<string,string> = {sent:'Enviada',received:'Recebida',pending:'Pendente',failed:'Falha no envio',uncertain:'Envio não confirmado',deleted:'Removida'};
  return <section className="ig-manual-inbox" aria-label="Conversas Instagram">
    <header><span className="ig-channel"><Instagram size={20}/> Instagram · Manual</span><button className="btn" disabled={busy} onClick={refresh}><RefreshCw size={15}/> Atualizar conversas</button></header>
    <p>Somente mensagens diretas. Sem respostas automáticas, campanhas ou vínculo automático de clientes.</p>
    {error && <p role="alert" className="ig-error"><AlertCircle size={15}/>{error}</p>}
    <div className="ig-inbox-grid">
      <aside aria-label="Lista Instagram">
        {conversations === null ? <p>{busy ? 'Carregando…' : 'Conversas indisponíveis'}</p> : !conversations.length ? <p>Nenhuma conversa recebida.</p> : conversations.map(c => <button key={c.id} className="ig-list-item" disabled={busy} aria-pressed={chosen === c.id} onClick={() => open(c.id)}><strong>Instagram · {c.senderId}</strong><small>{date(c.lastMessageMs)}</small></button>)}
      </aside>
      <div className="ig-thread" aria-label="Mensagens Instagram">
        {active ? <><h3>Instagram · {active.senderId}</h3><p role="status">{!canEdit ? 'Somente leitura' : permitted ? 'Resposta manual disponível' : 'Envio indisponível: conexão ou janela de 24 horas'}</p>
          <div className="ig-messages">{messages === null ? <p>{busy ? 'Carregando…' : 'Histórico indisponível'}</p> : !messages.length ? <p>Sem mensagens.</p> : messages.map(m => <article className={'ig-message ' + (m.direction === 'outbound' ? 'ig-outbound' : '')} key={m.id}><small>{m.direction === 'outbound' ? 'Equipe' : 'Instagram'} · {date(m.timestampMs)}</small><p>{m.body}</p><small>{statuses[m.status] || 'Estado não reconhecido'}</small></article>)}</div>
          <label>Mensagem manual<textarea value={text} onChange={e => setText(e.target.value)} disabled={busy || !permitted || messages === null} placeholder="Escreva uma mensagem"/></label>
          <div className="ig-compose"><small>{new TextEncoder().encode(text.trim()).length}/1000 bytes</small><button className="btn btn-acao" disabled={busy || !permitted || !validText || messages === null} onClick={send}><Send size={16}/> Enviar mensagem</button></div>
        </> : <p>Selecione uma conversa.</p>}
      </div>
    </div>
  </section>;
}
