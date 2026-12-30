import { useEffect, useState } from 'react';
import { CircleHelp, ShieldAlert } from 'lucide-react';
import { CABECALHO_UNIDADE } from '../lib/unidade-da-aba';

const CHECKS = {
  emergency: 'Pausa de emergência ligada',
  numberMode: 'Número em modo OFF',
  generalAutomation: 'Automação geral desligada',
  privateSession: 'Sem sessão privada ativa',
  inboundChannels: 'Canais de entrada verificados',
  backgroundAutomation: 'Rotinas verificadas',
  pendingWork: 'Filas verificadas',
  recipientBinding: 'Vínculo do destinatário',
} as const;
type CheckKey = keyof typeof CHECKS;
type Check = 'pass' | 'fail' | 'unknown';
type Status = 'blocked' | 'unknown';
type Snapshot = { status: Status; checkedAt: string; checks: Record<CheckKey, Check> };
const labels = { pass: 'Confirmado', fail: 'Impedido', unknown: 'Indeterminado' } as const;
const statusLabels = { blocked: 'Impedimentos identificados', unknown: 'Indeterminado' } as const;
const keys = Object.keys(CHECKS) as CheckKey[];

function parseSnapshot(value: unknown): Snapshot {
  if (!value || typeof value !== 'object') throw new Error();
  const raw = value as Snapshot;
  if (!Object.hasOwn(statusLabels, raw.status) || typeof raw.checkedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(raw.checkedAt) ||
      !Number.isFinite(Date.parse(raw.checkedAt)) || !raw.checks || typeof raw.checks !== 'object') throw new Error();
  const checks = {} as Snapshot['checks'];
  for (const key of keys) {
    const check = raw.checks[key];
    if (!Object.hasOwn(labels, check)) throw new Error();
    checks[key] = check;
  }
  const consistent = (raw.status === 'blocked') === keys.some(k => checks[k] === 'fail');
  if (!consistent || checks.recipientBinding !== 'unknown') throw new Error();
  return { status: raw.status, checkedAt: raw.checkedAt, checks };
}

export function ClaraPilotReadiness({ unitId }: { unitId: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    let current = true;
    fetch('/api/clara/pilot-readiness', {
      cache: 'no-store', headers: { [CABECALHO_UNIDADE]: unitId }, signal: controller.signal,
    }).then(async res => {
      if (!res.ok) throw new Error();
      return parseSnapshot(await res.json());
    }).then(result => { if (current) setSnapshot(result); })
      .catch(() => { if (current) setSnapshot(null); })
      .finally(() => { clearTimeout(timeout); if (current) setLoading(false); });
    return () => { current = false; clearTimeout(timeout); controller.abort(); };
  }, [unitId]);

  const status = snapshot?.status ?? 'unknown';
  const Icon = status === 'blocked' ? ShieldAlert : CircleHelp;
  return <section className="folha clara-readiness" aria-labelledby="clara-readiness-title">
    <div className="clara-readiness-heading">
      <div>
        <h2 id="clara-readiness-title">Prontidão do piloto</h2>
        <p>Consulta de configuração. <span>Não autoriza a ativação da Clara.</span></p>
      </div>
      <span className="clara-readiness-status" data-state={loading ? 'unknown' : status} role="status">
        <Icon aria-hidden="true" size={16} />{loading ? 'Consultando…' : statusLabels[status]}
      </span>
    </div>
    {snapshot ? <>
      <p className="clara-readiness-time">O piloto não está pronto.</p>
      <p className="clara-readiness-time">Verificado em <time dateTime={snapshot.checkedAt}>{new Date(snapshot.checkedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</time></p>
      <dl className="clara-readiness-checks">
        {keys.map(key => <div key={key}><dt>{CHECKS[key]}</dt><dd data-state={snapshot.checks[key]}>{labels[snapshot.checks[key]]}</dd></div>)}
      </dl>
    </> : <p className="clara-readiness-time">{loading ? 'Aguardando a verificação.' : 'Não foi possível comprovar o estado. O piloto não está pronto.'}</p>}
      <p className="clara-readiness-time">Vínculo do destinatário: conferir na ficha oficial da conversa; o painel não confirma este requisito.</p>
  </section>;
}