import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Mail, MailOpen, Pencil, Plus, Star, X } from 'lucide-react';
import type { ChatMessage } from '../types';

export type InboxFilter = 'all' | 'unread' | 'resolved';
export type InboxMetadata = {
  contactId: string; latestInboundId: string | null; unread: boolean; resolved: boolean;
  starred: boolean; tags: string[];
};
type MetadataPatch = { read?: boolean; resolved?: boolean; starred?: boolean; tags?: string[]; latestInboundId?: string | null };
type QuickReply = { label: string; text: string };
type QuickReplies = { items: QuickReply[]; revision: number };
type Profile = { notes: ChatMessage[]; ordersAvailable: boolean; recentOrders: { id: string; itemName: string; createdAt: string }[] };

export function useInboxOrganization(scope: string, enabled: boolean) {
  const [current, setCurrent] = useState<{ scope: string; items: InboxMetadata[] } | null>(null);
  const [failure, setFailure] = useState('');
  const [saving, setSaving] = useState(false);
  const serial = useRef(0);
  const pending = useRef(false);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const refresh = useCallback(async () => {
    if (!enabled || pending.current) return;
    const token = ++serial.current;
    try {
      const response = await fetch('/api/conversas/organizacao');
      if (!response.ok) throw new Error('Organização indisponível.');
      const result = await response.json();
      if (token !== serial.current || scopeRef.current !== scope) return;
      if (!Array.isArray(result.conversations)) throw new Error('Organização indisponível.');
      setCurrent({ scope, items: result.conversations });
      setFailure('');
    } catch {
      if (token === serial.current && scopeRef.current === scope) {
        setCurrent(null);
        setFailure('Não foi possível carregar a organização.');
      }
    }
  }, [scope, enabled]);
  useEffect(() => {
    serial.current++;
    pending.current = false;
    setSaving(false);
    setFailure('');
    setCurrent(null);
    if (!enabled) return;
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 4000);
    return () => { serial.current++; window.clearInterval(timer); };
  }, [enabled, refresh]);
  const patch = useCallback(async (contactId: string, body: MetadataPatch) => {
    if (!enabled || pending.current) return false;
    pending.current = true;
    const token = ++serial.current;
    setSaving(true);
    try {
      const response = await fetch('/api/conversas/' + encodeURIComponent(contactId) + '/organizacao', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({}));
      if (token !== serial.current || scopeRef.current !== scope) return false;
      if (!response.ok) {
        if (response.status === 409 && result.conversation) {
          setCurrent(prev => prev?.scope === scope ? { scope, items: prev.items.map(c => c.contactId === contactId ? result.conversation : c) } : prev);
        }
        throw new Error(response.status === 409 ? 'Chegou uma mensagem nova. Confira antes de tentar novamente.' : 'Não foi possível atualizar a organização.');
      }
      if (!result.conversation || result.conversation.contactId !== contactId) throw new Error('Não foi possível confirmar a atualização.');
      setCurrent(prev => prev?.scope === scope ? { scope, items: [...prev.items.filter(c => c.contactId !== contactId), result.conversation] } : prev);
      setFailure('');
      return true;
    } catch (error) {
      if (token === serial.current && scopeRef.current === scope) setFailure(error instanceof Error ? error.message : 'Não foi possível atualizar a organização.');
      return false;
    } finally {
      if (token === serial.current && scopeRef.current === scope) {
        pending.current = false;
        setSaving(false);
      }
    }
  }, [scope, enabled]);
  const items = enabled && current?.scope === scope ? current.items : null;
  return { items, failure, saving, refresh, patch };
}

export function InboxFilters({ value, onChange, counts }: { value: InboxFilter; onChange: (value: InboxFilter) => void; counts: Record<InboxFilter,number> }) {
  return <div className="atlas-inbox-filters" role="group" aria-label="Estado das conversas">
    {([['all','Todos'],['unread','Não lidas'],['resolved','Resolvidas']] as const).map(([id,label]) =>
      <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{label} <small>{counts[id]}</small></button>
    )}
  </div>;
}

export function InboxIndicators({ metadata }: { metadata?: InboxMetadata }) {
  if (!metadata) return null;
  return <span className="atlas-inbox-indicators">{metadata.starred && <Star size={13} fill="currentColor" aria-label="Favorita" />}{metadata.unread && <span role="img" className="atlas-inbox-unread-dot" aria-label="Não lida"/>}{metadata.resolved && <CheckCircle2 size={12} aria-label="Resolvida"/>}</span>;
}

export function InboxActions({ metadata, canEdit, saving, observed, onPatch }: {
  metadata: InboxMetadata; canEdit: boolean; saving: boolean; observed: boolean; onPatch: (body: MetadataPatch) => void;
}) {
  return <div className="atlas-inbox-actions" aria-label="Organização da conversa">
    <button className="composer-mode-pill" type="button" aria-label={metadata.starred ? 'Remover favorita' : 'Marcar como favorita'} aria-pressed={metadata.starred} disabled={!canEdit || saving} onClick={() => onPatch({starred:!metadata.starred})}><Star size={13} fill={metadata.starred?'currentColor':'none'}/>{metadata.starred?'Favorita':'Favoritar'}</button>
    <button className="composer-mode-pill" type="button" disabled={!canEdit || saving || (metadata.unread && !observed)} onClick={() => onPatch(metadata.unread?{read:true,latestInboundId:metadata.latestInboundId}:{read:false})}>{metadata.unread ? <MailOpen size={13}/> : <Mail size={13}/>} {metadata.unread?'Marcar como lida':'Marcar como não lida'}</button>
    <button className="composer-mode-pill" type="button" aria-pressed={metadata.resolved} disabled={!canEdit || saving || (!metadata.resolved && !observed)} onClick={() => onPatch(metadata.resolved?{resolved:false}:{resolved:true,latestInboundId:metadata.latestInboundId})}><CheckCircle2 size={13}/>{metadata.resolved?'Reabrir conversa':'Resolver conversa'}</button>
  </div>;
}

export function InboxTags({ metadata, canEdit, saving, onPatch }: { metadata: InboxMetadata; canEdit: boolean; saving: boolean; onPatch: (body: MetadataPatch)=>Promise<boolean> }) {
  const [tag, setTag] = useState('');
  const [tagError, setTagError] = useState(false);
  const patchTags = async (tags: string[]) => {
    const ok = await onPatch({tags});
    setTagError(!ok);
    return ok;
  };
  const add = async () => {
    const value = tag.trim();
    if (!value || metadata.tags.some(t => t.toLocaleLowerCase('pt-BR') === value.toLocaleLowerCase('pt-BR'))) return;
    if(await patchTags([...metadata.tags,value])) setTag('');
  };
  return <section className="atlas-inbox-profile-section" aria-label="Tags da conversa">
    <strong>Tags</strong>
    <div className="atlas-inbox-tag-list">
      {metadata.tags.map(t=><span key={t} className="atlas-inbox-tag">{t}{canEdit && <button type="button" aria-label={'Remover tag '+t} disabled={saving} onClick={()=>void patchTags(metadata.tags.filter(x=>x!==t))}><X size={12}/></button>}</span>)}
      {!metadata.tags.length && <small>Sem tags</small>}
    </div>
    {tagError && <small role="alert">Não foi possível salvar as tags.</small>}
    {canEdit && <form className="atlas-inbox-tag-form" onSubmit={e=>{e.preventDefault();void add();}}><input className="input" aria-label="Nova tag" placeholder="Nova tag" maxLength={40} value={tag} onChange={e=>setTag(e.target.value)}/><button className="btn" type="submit" aria-label="Adicionar tag" disabled={saving||!tag.trim()||metadata.tags.length>=12}><Plus size={14}/></button></form>}
  </section>;
}

export function InboxQuickReplies({ canEdit, canDraft, onInsert }: { canEdit: boolean; canDraft: boolean; onInsert: (text: string)=>void }) {
  const [saved, setSaved] = useState<QuickReplies | null>(null);
  const [draft, setDraft] = useState<QuickReply[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const load = async () => {
    try {
      const res = await fetch('/api/conversas/respostas-rapidas');
      if(!res.ok) throw new Error();
      const data = await res.json();
      if(mounted.current){setSaved(data);setError('');}
    } catch { if(mounted.current) setError('Respostas rápidas indisponíveis.'); }
  };
  useEffect(()=>{mounted.current=true;void load();return()=>{mounted.current=false;};},[]);
  const save = async () => {
    if (!draft || !saved || busy || !canEdit) return;
    setBusy(true);
    try {
      const res=await fetch('/api/conversas/respostas-rapidas',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({items:draft,revision:saved.revision})});
      const json=await res.json().catch(()=>({}));
      if(!mounted.current)return;
      if(!res.ok){setError(res.status===409?'Modelos alterados em outra sessão. Cancele e recarregue antes de editar.':'Confira os modelos: título e texto obrigatórios, sem títulos repetidos.');return;}
      setSaved(json);setDraft(null);setError('');
    } catch { if(mounted.current)setError('Não foi possível salvar os modelos.');}
    finally{if(mounted.current)setBusy(false);}
  };
  const update=(i:number,key:keyof QuickReply,value:string)=>setDraft(prev=>prev?.map((reply,index)=>index===i?{...reply,[key]:value}:reply)??null);
  if(!saved && !error)return null;
  return <div className="atlas-inbox-quick" aria-label="Respostas rápidas">
    <div className="atlas-inbox-quick-chips">
      {saved?.items.map(item=><button className="composer-mode-pill" key={item.label} type="button" disabled={!canDraft} onClick={()=>onInsert(item.text)} title="Preencher rascunho sem enviar">{item.label}</button>)}
      {canEdit && saved && draft===null&&<button className="composer-mode-pill" type="button" onClick={()=>setDraft(saved.items.map(item=>({...item})))}><Pencil size={12}/> Editar respostas rápidas</button>}
      {!saved && error&&<button className="composer-mode-pill" type="button" onClick={()=>void load()}>Recarregar respostas rápidas</button>}
    </div>
    {error && <small role="alert">{error}</small>}
    {draft!==null && <div className="atlas-inbox-quick-editor" aria-label="Editar respostas rápidas">
      {draft.map((item,index)=><div className="atlas-inbox-quick-edit-row" key={index}><input aria-label={'Título da resposta '+(index+1)} className="input" maxLength={80} value={item.label} onChange={e=>update(index,'label',e.target.value)}/><textarea aria-label={'Texto da resposta '+(index+1)} className="input" maxLength={1500} rows={2} value={item.text} onChange={e=>update(index,'text',e.target.value)}/><button type="button" className="btn" aria-label={'Remover resposta '+(index+1)} disabled={busy} onClick={()=>setDraft(p=>p?.filter((_,i)=>i!==index)??null)}><X size={14}/></button></div>)}
      <div className="atlas-inbox-quick-tools">
        <button className="btn" type="button" disabled={busy||draft.length>=30} onClick={()=>setDraft(p=>[...(p??[]),{label:'',text:''}])}>Adicionar resposta</button>
        <button className="btn" type="button" disabled={busy} onClick={()=>{setDraft(null);void load();}}>Cancelar</button>
        <button className="btn btn-acao" type="button" disabled={busy||draft.some(item=>!item.label.trim()||!item.text.trim())} onClick={()=>void save()}>{busy?'Salvando...':'Salvar respostas'}</button>
      </div>
    </div>}
  </div>;
}

export function InboxProfileContext({ contactId }: { contactId: string }) {
  const [profile,setProfile]=useState<Profile | null>(null);
  const [error,setError]=useState(false);
  useEffect(()=>{
    let current=true;
    let busy=false;
    const load=async()=>{
      if(busy)return;
      busy=true;
      try{
        const res=await fetch('/api/conversas/'+encodeURIComponent(contactId)+'/perfil');
        if(!res.ok)throw new Error();
        const data=await res.json();
        if(current){setProfile(data);setError(false);}
      }catch{if(current){setProfile(null);setError(true);}}
      finally{busy=false;}
    };
    void load();
    const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void load();},4000);
    return()=>{current=false;window.clearInterval(timer);};
  },[contactId]);
  if(error)return <small role="status">Contexto do cliente indisponível.</small>;
  if(!profile)return null;
  return <>
    <section className="atlas-inbox-profile-section" aria-label="Notas privadas">
      <strong>Notas privadas</strong>
      {profile.notes.length?profile.notes.slice(-5).reverse().map(note=><div className="atlas-inbox-context-row" key={note.id}><span>{note.body}</span><small>{note.agent_name || 'Equipe'}</small></div>):<small>Nenhuma nota interna.</small>}
    </section>
    {profile.ordersAvailable && <section className="atlas-inbox-profile-section" aria-label="Pedidos recentes">
      <strong>Pedidos recentes</strong>
      {profile.recentOrders.length?profile.recentOrders.map(order=><div className="atlas-inbox-context-row" key={order.id}><span>{order.itemName}</span><small>{order.id} · {new Date(order.createdAt).toLocaleDateString('pt-BR')}</small></div>):<small>Nenhum pedido vinculado.</small>}
    </section>}
  </>;
}
