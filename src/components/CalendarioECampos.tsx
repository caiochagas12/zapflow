import React, { useCallback, useEffect, useState } from 'react';
import { Archive, ArchiveRestore, Building2, CalendarDays, ChevronDown, ChevronUp, Pencil, Plus, Store, X } from 'lucide-react';
import { chamar, dataBr } from '../lib/processos';
import { AtlasOrderSegments } from './AtlasNavigation';
import type { Campo } from './CamposProprios';

type Aba = 'calendario' | 'campos';

export function CalendarioECampos({ onToast }: { onToast?: (m: string) => void }) {
  const [aba, setAba] = useState<Aba>('calendario');
  return (
    <div className="rdt ctr atlas-calendar-fields">
      <div className="cab-cabeca">
        <p className="prc-explica">
          Configure os dias de trabalho e os campos próprios da sua empresa.
        </p>
        <AtlasOrderSegments label="Calendário e campos" tabs selected={aba} onSelect={id=>setAba(id as Aba)} items={[{id:'calendario',label:'Calendário'},{id:'campos',label:'Campos'}]}/>

      </div>
      {aba === 'calendario' && <Calendario onToast={onToast} />}
      {aba === 'campos' && <Campos onToast={onToast} />}
    </div>
  );
}

const msg = (e: unknown, p = 'Não foi possível salvar.') => (e instanceof Error ? e.message : p);

// ── Calendário ─────────────────────────────────────────────────────────
type Folga = { de: string; ate: string; nome: string; origem?: 'nacional' | 'empresa' | 'unidade' };
type Cal = { empresa: { semana: number[]; nacionais: boolean; folgas: Folga[] }; unidade: { folgas: Folga[] }; proximas: Folga[]; podeEmpresa: boolean; dias: string[]; processosRecalculados?: number };
const ORIGEM_FOLGA = { nacional: 'Nacional', empresa: 'Empresa', unidade: 'Esta unidade' };
const periodo = (f: Folga) => (f.ate && f.ate !== f.de ? `${dataBr(f.de)} a ${dataBr(f.ate)}` : dataBr(f.de));

function Calendario({ onToast }: { onToast?: (m: string) => void }) {
  const [c, setC] = useState<Cal | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    chamar<Cal>('/api/calendario').then(setC, (e) => setErro(msg(e, 'Falha ao carregar.')));
  }, []);
  if (!c) return <p className="cab-vazio">{erro || 'Carregando…'}</p>;

  const salvar = async (url: string, body: unknown) => {
    setErro('');
    try {
      const r = await chamar<Cal>(url, { method: 'PUT', body });
      setC(r);
      onToast?.(r.processosRecalculados ? `Calendário salvo. ${r.processosRecalculados} processo(s) recalculado(s).` : 'Calendário salvo.');
    } catch (e) {
      setErro(msg(e));
    }
  };
  const empresa = (mudar: Partial<Cal['empresa']>) => salvar('/api/calendario/empresa', { ...c.empresa, ...mudar });
  const unidade = (folgas: Folga[]) => salvar('/api/calendario/unidade', { folgas });

  return (
    <>
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
      <section className="cab-bloco">
        <h3><Building2 size={15} /> Semana de trabalho da empresa</h3>
        <p className="cmp-ajuda">Os prazos em dias úteis só contam estes dias. Mudou aqui: as previsões dos processos abertos andam; o planejado nunca muda.</p>
        <div className="ctr-semana" role="group" aria-label="Dias de trabalho">
          {c.dias.map((d, i) => {
            const on = c.empresa.semana.includes(i);
            return (
              <button key={d} type="button" className={`ctr-dia${on ? ' on' : ''}`} aria-pressed={on} disabled={!c.podeEmpresa} onClick={() => empresa({ semana: on ? c.empresa.semana.filter((x) => x !== i) : [...c.empresa.semana, i] })}>
                {d.slice(0, 3)}
              </button>
            );
          })}
        </div>
        <label className="pp-check">
          <input type="checkbox" disabled={!c.podeEmpresa} checked={c.empresa.nacionais} onChange={(e) => empresa({ nacionais: e.target.checked })} />
          Para nos feriados nacionais
        </label>
        {!c.podeEmpresa && <small className="cmp-ajuda">Só o dono ou o gestor da empresa muda a semana e os recessos da empresa.</small>}
      </section>
      <div className="ctr-duas">
        <ListaDeFolgas titulo="Recessos da empresa" icone={<Building2 size={15} />} dica="Ex.: Férias coletivas, Recesso de fim de ano. Vale em todas as unidades." folgas={c.empresa.folgas} pode={c.podeEmpresa} onSalvar={(folgas) => empresa({ folgas })} />
        <ListaDeFolgas titulo="Feriados desta unidade" icone={<Store size={15} />} dica="Ex.: Aniversário da cidade, feriado estadual." folgas={c.unidade.folgas} pode onSalvar={unidade} />
      </div>
      <section className="cab-bloco">
        <h3><CalendarDays size={15} /> Próximas folgas</h3>
        {c.proximas.length ? (
          <ul className="ctr-proximas">
            {c.proximas.map((f, i) => (
              <li key={i}><strong>{periodo(f)}</strong><span>{f.nome}</span><small className={`ctr-origem ${f.origem}`}>{ORIGEM_FOLGA[f.origem || 'unidade']}</small></li>
            ))}
          </ul>
        ) : (
          <p className="cab-vazio">Nenhuma folga pela frente.</p>
        )}
      </section>
    </>
  );
}

function ListaDeFolgas({ titulo, icone, dica, folgas, pode, onSalvar }: { titulo: string; icone: React.ReactNode; dica: string; folgas: Folga[]; pode: boolean; onSalvar: (f: Folga[]) => void }) {
  const [nova, setNova] = useState<Folga | null>(null);
  return (
    <section className="cab-bloco">
      <h3>{icone} {titulo}</h3>
      {folgas.length ? (
        <ul className="ctr-folgas">
          {folgas.map((f, i) => (
            <li key={`${f.de}-${i}`}>
              <span><strong>{periodo(f)}</strong> {f.nome}</span>
              {pode && <button type="button" className="btn btn-quieto rdt-mini" aria-label={`Tirar ${f.nome}`} onClick={() => onSalvar(folgas.filter((_, j) => j !== i))}><X size={13} /></button>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="cab-vazio">Nenhuma ainda.</p>
      )}
      {pode && !nova && <button type="button" className="btn rdt-mini ctr-add" onClick={() => setNova({ de: '', ate: '', nome: '' })}><Plus size={13} /> Adicionar</button>}
      {nova && (
        <form
          className="ctr-folga-form"
          onSubmit={(e) => {
            e.preventDefault();
            onSalvar([...folgas, { ...nova, ate: nova.ate || nova.de }].sort((a, b) => a.de.localeCompare(b.de)));
            setNova(null);
          }}
        >
          <label className="pn-campo ctr-largo"><span>Nome</span><input className="input" required autoFocus value={nova.nome} placeholder={dica} onChange={(e) => setNova({ ...nova, nome: e.target.value })} /></label>
          <label className="pn-campo"><span>De</span><input className="input" type="date" required value={nova.de} onChange={(e) => setNova({ ...nova, de: e.target.value })} /></label>
          <label className="pn-campo"><span>Até <small>(opcional)</small></span><input className="input" type="date" min={nova.de} value={nova.ate} onChange={(e) => setNova({ ...nova, ate: e.target.value })} /></label>
          <div className="pp-nova-botoes">
            <button type="button" className="btn" onClick={() => setNova(null)}>Cancelar</button>
            <button type="submit" className="btn btn-acao">Salvar</button>
          </div>
        </form>
      )}
    </section>
  );
}

// ── Campos ─────────────────────────────────────────────────────────────
type CamposResp = { campos: Campo[]; tipos: Record<string, string>; entidades: Record<string, string> };

function Campos({ onToast }: { onToast?: (m: string) => void }) {
  const [r, setR] = useState<CamposResp | null>(null);
  const [erro, setErro] = useState('');
  const [opcoes, setOpcoes] = useState<{ id: string; texto: string } | null>(null);
  const [novo, setNovo] = useState<{ entidade: string; nome: string; tipo: string; opcoes: string; ajuda: string; obrigatorio: boolean } | null>(null);
  const carregar = useCallback(() => chamar<CamposResp>('/api/construtor/campos').then(setR, (e) => setErro(msg(e, 'Falha ao carregar.'))), []);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  if (!r) return <p className="cab-vazio">{erro || 'Carregando…'}</p>;

  const agir = async (fn: () => Promise<unknown>, ok: string) => {
    setErro('');
    try {
      await fn();
      await carregar();
      onToast?.(ok);
      return true;
    } catch (e) {
      setErro(msg(e));
      return false;
    }
  };
  const editar = (c: Campo, body: Record<string, unknown>, ok: string) => agir(() => chamar(`/api/construtor/campos/${c.id}`, { method: 'PUT', body }), ok);
  const mover = (ent: string, lista: Campo[], i: number, d: number) => {
    const ids = lista.map((c) => c.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    void agir(() => chamar('/api/construtor/campos-ordem', { method: 'POST', body: { entidade: ent, ordem: ids } }), 'Ordem salva.');
  };

  return (
    <>
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
      {Object.entries(r.entidades).map(([ent, nomeEnt]) => {
        const ativos = r.campos.filter((c) => c.entidade === ent && !c.arquivado);
        const arquivados = r.campos.filter((c) => c.entidade === ent && c.arquivado);
        return (
          <section key={ent} className="cab-bloco">
            <div className="cab-cabeca">
              <h3>No {nomeEnt.toLowerCase()}</h3>
              <button type="button" className="btn rdt-mini" onClick={() => setNovo({ entidade: ent, nome: '', tipo: 'texto', opcoes: '', ajuda: '', obrigatorio: false })}><Plus size={13} /> Campo</button>
            </div>
            {novo?.entidade === ent && (
              <form
                className="ctr-campo-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const body = { ...novo, opcoes: novo.opcoes.split(',').map((o) => o.trim()).filter(Boolean) };
                  if (await agir(() => chamar('/api/construtor/campos', { method: 'POST', body }), `Campo "${novo.nome}" criado.`)) setNovo(null);
                }}
              >
                <label className="pn-campo"><span>Nome</span><input className="input" required autoFocus value={novo.nome} placeholder={ent === 'cliente' ? 'Ex.: Plano, Quem aprova' : ent === 'processo' ? 'Ex.: Metragem, Endereço da obra' : 'Ex.: Índice de reajuste'} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} /></label>
                <label className="pn-campo"><span>Tipo</span>
                  <select className="input" value={novo.tipo} onChange={(e) => setNovo({ ...novo, tipo: e.target.value })}>
                    {Object.entries(r.tipos).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
                {novo.tipo === 'lista' && <label className="pn-campo ctr-largo"><span>Opções <small>(separe por vírgula)</small></span><input className="input" required value={novo.opcoes} placeholder="Básico, Premium, Ouro" onChange={(e) => setNovo({ ...novo, opcoes: e.target.value })} /></label>}
                <label className="pn-campo ctr-largo"><span>Ajuda <small>(opcional, aparece embaixo do campo)</small></span><input className="input" value={novo.ajuda} onChange={(e) => setNovo({ ...novo, ajuda: e.target.value })} /></label>
                <label className="pp-check"><input type="checkbox" checked={novo.obrigatorio} onChange={(e) => setNovo({ ...novo, obrigatorio: e.target.checked })} /> Obrigatório (avisa quando estiver vazio)</label>
                <div className="pp-nova-botoes">
                  <button type="button" className="btn" onClick={() => setNovo(null)}>Cancelar</button>
                  <button type="submit" className="btn btn-acao">Criar campo</button>
                </div>
              </form>
            )}
            {ativos.length ? (
              <ul className="rdt-lista">
                {ativos.map((c, i) => (
                  <li key={c.id}>
                    <div className="rdt-texto">
                      <strong>{c.nome}{c.obrigatorio && <span className="cmp-obr"> *</span>}</strong>
                      {opcoes?.id === c.id ? (
                        <form
                          className="ctr-opcoes"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            if (await editar(c, { opcoes: opcoes.texto.split(',').map((o) => o.trim()).filter(Boolean) }, 'Opções salvas.')) setOpcoes(null);
                          }}
                        >
                          <input className="input" autoFocus aria-label="Opções, separadas por vírgula" value={opcoes.texto} onChange={(e) => setOpcoes({ ...opcoes, texto: e.target.value })} />
                          <button type="submit" className="btn btn-acao rdt-mini">Salvar</button>
                          <button type="button" className="btn btn-quieto rdt-mini" onClick={() => setOpcoes(null)}>Cancelar</button>
                        </form>
                      ) : (
                        <small>{r.tipos[c.tipo]}{c.tipo === 'lista' ? `: ${c.opcoes.join(', ')}` : ''}{c.ajuda ? ` · ${c.ajuda}` : ''}</small>
                      )}
                    </div>
                    <div className="rdt-controle">
                      <label className="pp-check"><input type="checkbox" checked={c.obrigatorio} onChange={(e) => editar(c, { obrigatorio: e.target.checked }, e.target.checked ? 'Agora é obrigatório.' : 'Deixou de ser obrigatório.')} /> obrigatório</label>
                      {c.tipo === 'lista' && opcoes?.id !== c.id && (
                        <button type="button" className="btn btn-quieto rdt-mini" onClick={() => setOpcoes({ id: c.id, texto: c.opcoes.join(', ') })}><Pencil size={13} /> opções</button>
                      )}
                      <button type="button" className="btn btn-quieto rdt-mini" disabled={i === 0} aria-label="Subir" onClick={() => mover(ent, ativos, i, -1)}><ChevronUp size={13} /></button>
                      <button type="button" className="btn btn-quieto rdt-mini" disabled={i === ativos.length - 1} aria-label="Descer" onClick={() => mover(ent, ativos, i, 1)}><ChevronDown size={13} /></button>
                      <button type="button" className="btn btn-quieto rdt-mini" title="Arquivar: sai do formulário; o que já foi preenchido fica no histórico" onClick={() => editar(c, { arquivado: true }, `"${c.nome}" arquivado.`)}><Archive size={13} /> arquivar</button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="cab-vazio">Nenhum campo ainda.</p>
            )}
            {arquivados.length > 0 && (
              <p className="cmp-ajuda">
                Arquivados:{' '}
                {arquivados.map((c) => (
                  <button key={c.id} type="button" className="pp-link" title="Voltar a usar" onClick={() => editar(c, { arquivado: false }, `"${c.nome}" voltou.`)}><ArchiveRestore size={12} /> {c.nome}</button>
                ))}
              </p>
            )}
          </section>
        );
      })}
    </>
  );
}
