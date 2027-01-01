import { useEffect, useRef, useState } from 'react';
import { CABECALHO_UNIDADE } from '../lib/unidade-da-aba';
import { podeNoCargo, temEspecialNoCargo, type EstadoEu } from '../lib/rede';

export function canManageClaraPilot(eu: EstadoEu, unitId: string | undefined) {
  return !!unitId && eu.carregado && !eu.verComo && eu.unidadeId === unitId && (eu.dono || (!!eu.catalogo && eu.catalogo.modulos.every(m => podeNoCargo(eu,m.id,'ver')) && temEspecialNoCargo(eu,'ver_todas_conversas') && podeNoCargo(eu,'configuracoes','editar')));
}

type Action = 'authorize' | 'start' | 'reset' | 'pause' | 'resume' | 'revoke';
type Purpose = 'reception' | 'mug_order_review';
type Session = { purpose?: Purpose; id: string; status: 'active' | 'paused' | 'expired' | 'revoked' | 'inactive'; expiresAt: string; reviewRequired: boolean };
type SessionState = { grantedPurpose?: Purpose; eligible: boolean; authorized: boolean; canStart: boolean; authorizedUntil: string | null; session: Session | null };

const ACTIONS: Record<Action, { label: string; description: string }> = {
  authorize: { label: 'Autorizar este contato', description: 'Autoriza somente este contato verificado, por até 15 minutos. Não inicia a Clara nem ativa respostas automáticas gerais.' },
  start: { label: 'Iniciar sessão de teste', description: 'Inicia a recepção isolada por até 15 minutos, limitada à autorização. O histórico anterior permanece e o contexto da Clara começa de novo.' },
  reset: { label: 'Nova sessão de teste', description: 'Reinicia o contexto da Clara sem apagar o histórico da conversa. Não prolonga o prazo nem concede nova autorização.' },
  pause: { label: 'Pausar sessão de teste', description: 'Pausa somente este piloto. A pausa geral da conversa não será alterada.' },
  resume: { label: 'Retomar sessão de teste', description: 'Retoma somente este piloto, quando autorizado. A pausa geral da conversa não será alterada.' },
  revoke: { label: 'Revogar autorização', description: 'Encerra a autorização e a sessão de teste deste contato. O histórico permanece.' },
};

const STATUS: Record<Session['status'], string> = { active: 'Sessão ativa', paused: 'Sessão pausada', expired: 'Sessão expirada', revoked: 'Sessão revogada', inactive: 'Sessão inativa' };

function parseState(value: unknown): SessionState {
  if (!value || typeof value !== 'object') throw new Error('Estado indisponível.');
  const state = value as SessionState;
  if (typeof state.eligible !== 'boolean' || typeof state.authorized !== 'boolean' || typeof state.canStart !== 'boolean' ||
      (state.authorizedUntil !== null && typeof state.authorizedUntil !== 'string') ||
      (state.session !== null && (!state.session || typeof state.session.id !== 'string' || !Object.hasOwn(STATUS, state.session.status) || typeof state.session.expiresAt !== 'string' || typeof state.session.reviewRequired !== 'boolean'))) {
    throw new Error('Estado indisponível.');
  }
  return state;
}

function availableActions(state: SessionState): Action[] {
  if (!state.eligible) return state.authorized ? ['revoke'] : [];
  if (!state.authorized) return ['authorize'];
  const session = state.session;
  if (session?.status === 'active') return ['reset', 'pause', 'revoke'];
  if (session?.status === 'paused') return ['reset', 'resume', 'revoke'];
  return [...(state.canStart ? ['start' as const] : []), 'revoke'];
}

function actionConfirmed(action: Action, before: SessionState, after: SessionState) {
  const old = before.session, next = after.session;
  if (action === 'authorize') return after.authorized && !!after.authorizedUntil && (!next || (next.id === old?.id && next.status === old.status));
  if (action === 'start') return after.authorized && !!next && (next.purpose || 'reception') === (before.grantedPurpose || 'reception') && next.id !== old?.id && (next.status === 'active' || next.status === 'paused');
  if (action === 'reset') return after.authorized && !!old && !!next && (next.purpose || 'reception') === (old.purpose || 'reception') && next.id !== old.id && next.expiresAt === old.expiresAt && (next.status === 'active' || next.status === 'paused');
  if (action === 'pause' || action === 'resume') return after.authorized && !!old && next?.id === old.id && next.expiresAt === old.expiresAt && next.status === (action === 'pause' ? 'paused' : 'active');
  return !after.authorized && (!next || !['active', 'paused'].includes(next.status));
}

function deadline(value: string | null) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
}

export function ClaraReceptionSession({ contactId, contactName, numeroId, unitId }: { contactId: string; contactName: string; numeroId: string; unitId: string }) {
  const [state, setState] = useState<SessionState | null>(null);
  const [visible, setVisible] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [purpose, setPurpose] = useState<Purpose>('reception');
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  const sending = useRef(false);
  const generation = useRef(0);
  const path = '/api/contacts/' + encodeURIComponent(contactId) + '/clara-reception-session';

  async function read() {
    const res = await fetch(path + '?numeroId=' + encodeURIComponent(numeroId), { cache: 'no-store', headers: { [CABECALHO_UNIDADE]: unitId } });
    if (!res.ok) throw new Error('Não foi possível consultar a autorização.');
    return parseState(await res.json());
  }

  async function refresh() {
    if (sending.current || dialog.current?.open) return;
    const request = ++generation.current;
    try {
      const next = await read();
      if (mounted.current && request === generation.current) { setState(next); setVisible(next.eligible || next.authorized); setError(''); }
    } catch {
      if (mounted.current && request === generation.current) { setState(null); setError('Não foi possível consultar a autorização.'); }
    }
  }

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30000);
    return () => { mounted.current = false; ++generation.current; window.clearInterval(timer); };
  }, [path, numeroId, unitId]);

  useEffect(() => {
    if (action && dialog.current && !dialog.current.open) {
      dialog.current.showModal();
      cancel.current?.focus();
    }
  }, [action]);

  function close() {
    if (sending.current) return;
    dialog.current?.close();
    setAction(null);
    setError('');
  }

  async function confirm() {
    if (!action || !state || sending.current || !availableActions(state).includes(action)) return;
    sending.current = true;
    ++generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    const currentAction = action;
    let accepted = false;
    try {
      const body = { action: currentAction, numeroId, ...(currentAction === 'authorize' && purpose === 'mug_order_review' ? { purpose } : {}), ...(state.session?.id && currentAction !== 'authorize' && currentAction !== 'start' ? { sessionId: state.session.id } : {}) };
      const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', [CABECALHO_UNIDADE]: unitId }, body: JSON.stringify(body) });
      if (!mounted.current) return;
      if (!response.ok) {
        setError(response.status === 409 ? 'A autorização ou sessão mudou. Atualize o estado antes de tentar novamente.' : 'Não foi possível confirmar a ação. Atualize o estado antes de tentar novamente.');
        setState(null);
        return;
      }
      accepted = true;
      const next = await read();
      if (!mounted.current) return;
      if (!actionConfirmed(currentAction,state,next) || (currentAction === 'authorize' && (next.grantedPurpose || 'reception') !== purpose)) {
        setState(null);
        setError('O servidor não confirmou o estado esperado. Consulte a autorização novamente.');
        return;
      }
      setState(next);
      setVisible(next.eligible || next.authorized);
      dialog.current?.close();
      setAction(null);
      setNotice('Estado do piloto atualizado.');
    } catch {
      if (!mounted.current) return;
      setState(null);
      setError(accepted ? 'A solicitação foi aceita, mas não foi possível confirmar o estado atualizado. Consulte novamente.' : 'Não foi possível confirmar a ação. Consulte o estado antes de tentar novamente.');
    } finally {
      sending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  if (!visible) return null;
  const actions = state ? availableActions(state) : [];
  return (
    <section className="atlas-clara-test-session" aria-label="Recepção isolada da Clara">
      <strong>{state?.grantedPurpose === 'mug_order_review' ? 'Piloto comercial privado' : 'Recepção isolada'}</strong>
      {state && <p role="status">{state.session ? STATUS[state.session.status] : state.authorized ? 'Contato autorizado' : 'Contato não autorizado'}{state.session?.reviewRequired ? ' · Revisão humana necessária' : ''}{deadline(state.session?.expiresAt || state.authorizedUntil) ? ' · Até ' + deadline(state.session?.expiresAt || state.authorizedUntil) : ''}</p>}
      {notice && <p role="status">{notice}</p>}
      {!action && error && <p role="alert">{error}</p>}
      <div className="atlas-clara-test-actions">
        {actions.map(a => <button key={a} type="button" className="btn btn-quieto" disabled={busy || !!action} onClick={() => { setError(''); setNotice(''); setPurpose('reception'); setAction(a); }}>{ACTIONS[a].label}</button>)}
        {!state && <button type="button" className="btn btn-quieto" disabled={busy || !!action} onClick={() => void refresh()}>Consultar estado</button>}
      </div>
      {action && (
        <dialog ref={dialog} className="atlas-clara-test-dialog" aria-labelledby="clara-test-dialog-title" aria-describedby="clara-test-dialog-description" aria-busy={busy} onCancel={event => { event.preventDefault(); close(); }}>
          <h3 id="clara-test-dialog-title">{ACTIONS[action].label}?</h3>
          <p id="clara-test-dialog-description"><strong>{contactName}</strong> — {ACTIONS[action].description}</p>
          {action === 'authorize' && <label>
            Finalidade
            <select value={purpose} disabled={busy} onChange={event=>setPurpose(event.target.value as Purpose)}>
              <option value="reception">Somente recepção</option>
              <option value="mug_order_review">Canecas e pedido sob revisão humana</option>
            </select>
            {purpose === 'mug_order_review' && <p>O piloto poderá preparar um pedido para aprovação humana. Não ativa respostas gerais, não registra pedido sem aprovação e não confirma pagamento.</p>}
          </label>}
          {error && <p role="alert">{error}</p>}
          <div className="atlas-clara-test-actions">
            <button ref={cancel} type="button" className="btn btn-quieto" disabled={busy} onClick={close}>Cancelar</button>
            <button type="button" className="btn btn-acao" disabled={busy || !actions.includes(action)} onClick={() => void confirm()}>{busy ? 'Aguardando confirmação…' : 'Confirmar'}</button>
          </div>
        </dialog>
      )}
    </section>
  );
}
