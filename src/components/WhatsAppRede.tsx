import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Smartphone } from 'lucide-react';
import { abrirUnidade } from '../lib/rede';
import { minutosDesde, tempoDeEspera } from './CentralAtendimento';

// Central da rede → WhatsApp: os números de cada unidade (no ar ou caídos),
// e as conversas aguardando resposta.

type Numero = { id: string; nome: string; cor: string; telefone: string | null; status: string; provedor: string; oficial: boolean; padrao: boolean };
type Unidade = {
  id: string;
  nome: string;
  empresaId: string;
  empresa: string;
  cor: string;
  cidade: string;
  uf: string;
  numeros: Numero[];
  esperando: number;
  maiorEspera: string | null;
};

const STATUS: Record<string, [string, string]> = {
  connected: ['No ar', 'is-ok'],
  connecting: ['Conectando…', 'is-aviso'],
  qr: ['Esperando o QR', 'is-aviso'],
  disconnected: ['Fora do ar', 'is-off'],
};

export function WhatsAppRede({ onToast }: { onToast: (m: string) => void }) {
  const [unidades, setUnidades] = useState<Unidade[] | null>(null);
  const [empresa, setEmpresa] = useState('');
  const [so, setSo] = useState<'todas' | 'problema'>('todas');
  useEffect(() => {
    let vivo = true;
    const ler = () =>
      fetch('/api/rede/whatsapp')
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => vivo && j && setUnidades(j.unidades))
        .catch(() => {});
    ler();
    const iv = setInterval(() => document.visibilityState === 'visible' && ler(), 20_000);
    return () => {
      vivo = false;
      clearInterval(iv);
    };
  }, []);

  const empresas = useMemo(() => {
    const m = new Map<string, { id: string; nome: string; cor: string }>();
    for (const u of unidades || []) m.set(u.empresaId, { id: u.empresaId, nome: u.empresa, cor: u.cor });
    return [...m.values()];
  }, [unidades]);
  const caida = (u: Unidade) => !u.numeros.length || u.numeros.some((n) => n.status !== 'connected');
  const lista = (unidades || [])
    .filter((u) => !empresa || u.empresaId === empresa)
    .filter((u) => so === 'todas' || caida(u))
    .sort((a, b) => Number(caida(b)) - Number(caida(a)) || b.esperando - a.esperando);

  if (!unidades) return <div className="pg-vazio">Carregando o WhatsApp das unidades…</div>;
  if (!unidades.length) return <div className="pg-vazio">Seu cargo não vê as conversas de nenhuma unidade.</div>;

  const todos = unidades.flatMap((u) => u.numeros);
  const noAr = todos.filter((n) => n.status === 'connected').length;
  const aguardando = unidades.reduce((total, u) => total + u.esperando, 0);
  const semNumero = unidades.filter((u) => !u.numeros.length).length;

  return (
    <div className="wr">
      <dl className="ct-kpis fr-kpis">
        <div>
          <dd className="num">
            {noAr}
            <small>/{todos.length}</small>
            {semNumero > 0 && <em className="ct-tag is-grave">{semNumero} sem número</em>}
          </dd>
          <dt>números no ar</dt>
        </div>
        <div>
          <dd className="num">{aguardando}</dd>
          <dt>Aguardando resposta</dt>
        </div>
      </dl>

      <div className="ct-barra">
        <div className="ct-pilulas is-filtro" role="radiogroup" aria-label="Empresa">
          <button type="button" role="radio" aria-checked={!empresa} className={!empresa ? 'is-on' : ''} onClick={() => setEmpresa('')}>
            Todas
          </button>
          {empresas.map((e) => (
            <button key={e.id} type="button" role="radio" aria-checked={empresa === e.id} className={empresa === e.id ? 'is-on' : ''} onClick={() => setEmpresa(e.id)}>
              <i style={{ background: e.cor }} aria-hidden /> {e.nome}
            </button>
          ))}
        </div>
        <div className="ct-pilulas is-filtro" role="radiogroup" aria-label="Mostrar">
          <button type="button" role="radio" aria-checked={so === 'todas'} className={so === 'todas' ? 'is-on' : ''} onClick={() => setSo('todas')}>
            Todas as unidades
          </button>
          <button type="button" role="radio" aria-checked={so === 'problema'} className={so === 'problema' ? 'is-on' : ''} onClick={() => setSo('problema')}>
            Só com número fora do ar
          </button>
        </div>
      </div>

      {!lista.length && <div className="pg-vazio">Todos os números destas unidades estão no ar. 🎉</div>}
      <div className="wr-grade">
        {lista.map((u) => {
          const maior = minutosDesde(u.maiorEspera);
          return (
            <section key={u.id} className={`wr-cartao ${caida(u) ? 'is-caida' : ''}`} style={{ '--cor': u.cor } as React.CSSProperties}>
              <header>
                <div>
                  <span className="wr-empresa">
                    <i aria-hidden /> {u.empresa}
                  </span>
                  <strong>{u.nome}</strong>
                  {u.cidade && <small>{[u.cidade, u.uf].filter(Boolean).join(' · ')}</small>}
                </div>
                <button type="button" className="ct-redondo" title="Abrir as conversas desta unidade" aria-label={`Abrir as conversas de ${u.nome}`} onClick={() => abrirUnidade(u.id, 'inbox').catch((e) => onToast((e as Error).message))}>
                  <ArrowUpRight size={16} />
                </button>
              </header>

              <ul className="wr-numeros">
                {u.numeros.length ? (
                  u.numeros.map((n) => {
                    const [rotulo, tom] = STATUS[n.status] || STATUS.disconnected;
                    return (
                      <li key={n.id}>
                        <span className="wr-num-icone" style={{ color: n.cor }}>
                          <Smartphone size={15} />
                        </span>
                        <div>
                          <strong>
                            {n.nome}
                            {n.padrao && <em>principal</em>}
                          </strong>
                          <small>
                            {n.telefone || 'sem telefone'} · {n.provedor}
                          </small>
                        </div>
                        <span className={`wr-status ${tom}`}>
                          <i aria-hidden /> {rotulo}
                        </span>
                      </li>
                    );
                  })
                ) : (
                  <li className="wr-sem">
                    Nenhum número nesta unidade.
                    <button type="button" className="ct-tag" onClick={() => abrirUnidade(u.id, 'connections').catch((e) => onToast((e as Error).message))}>
                      Conectar
                    </button>
                  </li>
                )}
              </ul>

              <footer className="wr-espera">
                <span className={u.esperando ? 'is-quente' : ''}>
                  <b>{u.esperando}</b>
                  <small>Aguardando resposta</small>
                </span>
                {maior !== null && u.esperando > 0 && <span className={maior >= 30 ? 'is-atraso' : maior >= 10 ? 'is-aviso' : ''}>espera {tempoDeEspera(maior)}</span>}
              </footer>
            </section>
          );
        })}
      </div>
    </div>
  );
}
