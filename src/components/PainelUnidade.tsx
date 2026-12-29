import React from 'react';
import { AtlasRiseTitle } from './AtlasNavigation';
import { AlertTriangle, ArrowUpRight, Calendar, MessageSquare, Package, Clock } from 'lucide-react';
import type { BootstrapData, Contact } from '../types';

type Etapa = { id: string; label: string };
export type IrDoPainel = { aba: (tab: string) => void; conversa: (contactId: string) => void; estoque: () => void };

const brl = (v: number) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const curto = (v: number) => {
  const n = Math.abs(v || 0);
  if (n >= 1_000_000) return `R$ ${(v / 1_000_000).toFixed(1).replace('.', ',')} mi`;
  if (n >= 10_000) return `R$ ${Math.round(v / 1000)} mil`;
  return brl(v);
};
const iniciais = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
const porcentagem = (n: number | null) => n == null ? '—' : n.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
const limite = (n: number | null) => Math.max(0, Math.min(100, n ?? 0));

function MiniBarras({ valores, rotulo }: { valores: number[]; rotulo: string }) {
  const max = Math.max(1, ...valores.map(n => Math.abs(n)));
  return <div className="atlas-mini-barras" role="img" aria-label={rotulo}>{valores.map((v, i) => <span key={i}><i style={{ height: `${Math.abs(v) / max * 100}%` }} /></span>)}</div>;
}

function MiniLinha({ valores, rotulo }: { valores: number[]; rotulo: string }) {
  if (!valores.length) return null;
  const max = Math.max(1, ...valores);
  const pontos = valores.map((v, i) => `${3 + i * 74 / Math.max(1, valores.length - 1)},${39 - v / max * 34}`).join(' ');
  return <svg className="atlas-mini-linha" viewBox="0 0 80 42" role="img" aria-label={rotulo}><polyline points={pontos} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

function Anel({ valor, centro, rotulo }: { valor: number | null; centro?: string; rotulo: string }) {
  return <svg className="atlas-anel" viewBox="0 0 100 100" role="img" aria-label={rotulo}>
    <circle cx="50" cy="50" r="40" stroke="currentColor" opacity=".15" strokeWidth="12" fill="none" />
    <circle cx="50" cy="50" r="40" stroke="currentColor" strokeWidth="12" fill="none" strokeLinecap="round" pathLength="100" strokeDasharray={`${limite(valor)} 100`} transform="rotate(-90 50 50)" />
    {centro && <text x="50" y="54" fill="currentColor" textAnchor="middle" fontSize="20" fontWeight="600">{centro}</text>}
  </svg>;
}

function Tile({ titulo, valor, detalhe, acao, ir, tom, grafico }: { titulo: string; valor: React.ReactNode; detalhe: React.ReactNode; acao: string; ir: () => void; tom: string; grafico?: React.ReactNode }) {
  return <article className={`atlas-tile atlas-${tom}`}>
    <h3>{titulo}</h3>
    <div className="atlas-tile-corpo"><div><strong className="atlas-metric num">{valor}</strong><p className="atlas-meta">{detalhe}</p></div>{grafico && <div className="atlas-mini">{grafico}</div>}</div>
    <button type="button" className="atlas-link" onClick={ir} aria-label={`Abrir ${titulo}`}><span>{acao}</span><ArrowUpRight size={16} aria-hidden /></button>
  </article>;
}

function PainelBloco({ titulo, children, classe = '', ir }: { titulo: string; children: React.ReactNode; classe?: string; ir?: () => void }) {
  return <section className={`atlas-pane ${classe}`}><header className="atlas-pane-head"><h3>{titulo}</h3>{ir && <button className="atlas-icon" type="button" aria-label={`Abrir ${titulo}`} onClick={ir}><ArrowUpRight size={17} aria-hidden /></button>}</header>{children}</section>;
}

export function PainelUnidade({ data, dias, onDias, pode, veValores, atendeFila, ehDono, etapas, ir, acoes }: {
  data: BootstrapData; dias: number; onDias: (d: number) => void; pode: (modulo: string) => boolean;
  veValores: boolean; atendeFila: boolean; ehDono: boolean; etapas: Etapa[]; ir: IrDoPainel; acoes?: React.ReactNode;
}) {
  const um = data.unifiedMetrics;
  const fin = um?.finance;
  const sys = um?.system;
  const financeiro = pode('financeiro') && veValores;
  const margem = fin?.operatingMarginPct ?? null;
  const serie = fin?.activitySeries7d || [];
  const esperando = um?.conversations.awaitingReplyCount ?? 0;
  const mensagens = um?.conversations.messagesToday ?? 0;
  const ativos = um?.orders.activeCount ?? 0;
  const cartoes: React.ReactNode[] = [];
  if (financeiro) {
    cartoes.push(<Tile key="receita-faturada" titulo="Receita" valor={fin ? curto(fin.billedBrl) : 'Indisponível'} detalhe={<>Faturado em {dias} dias</>} acao="Financeiro" ir={() => ir.aba('cash')} tom="carvao" grafico={fin && <MiniBarras valores={[fin.billedBrl,fin.receivedBrl]} rotulo={`Faturado ${brl(fin.billedBrl)}; recebido ${brl(fin.receivedBrl)}`} />} />);
    cartoes.push(<Tile key="receita" titulo={`Recebido em ${dias} dias`} valor={curto(fin?.receivedBrl ?? 0)} detalhe={<>A receber <b>{curto(fin?.arOpenBrl ?? 0)}</b></>} acao="Financeiro" ir={() => ir.aba('cash')} tom="branco" grafico={<MiniLinha valores={serie.map(d => Math.max(0, d.receivedBrl))} rotulo="Recebimentos nos últimos 7 dias" />} />);
  }
  if (financeiro) cartoes.push(<Tile key="ia" titulo="Consumo de IA" valor={fin?.aiCostBrl != null ? fin.aiCostBrl.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 4 }) : 'Indisponível'} detalhe={<>Custo apurado em {dias} dias</>} acao="Financeiro" ir={() => ir.aba('cash')} tom="cinza-claro" grafico={fin?.aiCostBrl != null && fin.expensesBrl > 0 && fin.aiCostBrl >= 0 && fin.aiCostBrl <= fin.expensesBrl ? <Anel valor={fin.aiCostBrl / fin.expensesBrl * 100} rotulo="Participação do custo de IA nas despesas do período" centro={porcentagem(fin.aiCostBrl / fin.expensesBrl * 100)} /> : undefined} />);
  if (pode('conversas')) cartoes.push(<Tile key="atendimento" titulo="Atendimento" valor={esperando} detalhe={<>Aguardando resposta<br />{mensagens} mensagens hoje</>} acao="Abrir conversas" ir={() => ir.aba('inbox')} tom="cinza" grafico={<MiniBarras valores={[esperando, ativos, mensagens]} rotulo={`${esperando} aguardando, ${ativos} pedidos ativos, ${mensagens} mensagens hoje`} />} />);
  if (pode('agenda') && cartoes.length < 4) {
    const agenda = um?.agenda;
    const feitos = agenda?.total ? Math.round(((agenda.doneCount || 0) / Math.max(1, agenda.total - (agenda.canceledCount || 0))) * 100) : null;
    cartoes.push(<Tile key="agenda" titulo="Agenda" valor={agenda?.todayCount ?? 0} detalhe={<>Hoje · {agenda?.upcomingCount ?? 0} nos próximos dias<br />{agenda?.doneCount ?? 0} feitos no período</>} acao="Abrir agenda" ir={() => ir.aba('meetings')} tom="branco" grafico={<Anel valor={feitos} centro={String(agenda?.doneCount ?? 0)} rotulo="Compromissos feitos no período" />} />);
  }

  const fila: Contact[] = pode('conversas') ? [...data.contacts].sort((a, b) => String(b.last_message_at || b.created_at || '').localeCompare(String(a.last_message_at || a.created_at || ''))).slice(0, 7) : [];
  const nomeEtapa = (id: string) => etapas.find(e => e.id === id)?.label || id;
  const pendencias: { id: string; icone: React.ReactNode; titulo: string; sub: string; onClick: () => void }[] = [];
  if (pode('financeiro') && (fin?.arOverdueCount || 0) > 0) pendencias.push({ id:'venc', icone:<AlertTriangle size={15}/>, titulo:`${fin!.arOverdueCount} ${fin!.arOverdueCount === 1 ? 'cobrança vencida' : 'cobranças vencidas'}`, sub:veValores ? curto(fin!.arOverdueBrl) : 'no Financeiro', onClick:() => ir.aba('cash') });
  if ((pode('catalogo') || pode('financeiro')) && (um?.catalog.lowStockCount || 0) > 0) pendencias.push({ id:'estoque', icone:<Package size={15}/>, titulo:`${um!.catalog.lowStockCount} ${um!.catalog.lowStockCount === 1 ? 'item com estoque baixo' : 'itens com estoque baixo'}`, sub:'Catálogo e estoque', onClick:ir.estoque });
  if (pode('conversas') && esperando > 0) pendencias.push({ id:'resp', icone:<MessageSquare size={15}/>, titulo:`${esperando} ${esperando === 1 ? 'conversa esperando' : 'conversas esperando'}`, sub:'Responder agora', onClick:() => ir.aba('inbox') });
  if (pode('agenda') && (um?.agenda.todayCount || 0) > 0) pendencias.push({ id:'agenda', icone:<Calendar size={15}/>, titulo:`${um!.agenda.todayCount} ${um!.agenda.todayCount === 1 ? 'compromisso hoje' : 'compromissos hoje'}`, sub:'Agenda', onClick:() => ir.aba('meetings') });

  const maxRecebido = Math.max(1, ...serie.map(d => Math.max(0, d.receivedBrl)));
  const eixoMax = Math.ceil(maxRecebido / 100) * 100;
  const idGradiente = React.useId();
  const estadoMargem = { ['--atlas-gauge-pct' as string]: limite(margem), ['--atlas-gauge-angulo' as string]: `${limite(margem) * 1.8}deg` };

  return <section className="atlas-painel" aria-label="Painel da unidade">
    <div className="atlas-titulo"><AtlasRiseTitle text="Painel da unidade"/></div>
    <div className="atlas-toolbar">
      <div className="atlas-segment" role="group" aria-label="Período">{[7,30,90].map(d => <button key={d} type="button" aria-pressed={dias === d} className={dias === d ? 'is-on' : ''} onClick={() => onDias(d)}>{d} dias</button>)}</div>
      <span className="atlas-data"><Clock size={15} aria-hidden />{new Date().toLocaleDateString('pt-BR', {day:'2-digit',month:'long',year:'numeric'})} · Últimos {dias} dias</span>
      {acoes}
    </div>
    {cartoes.length > 0 && <div className="atlas-kpis" style={{ ['--atlas-n' as string]: cartoes.length }}>{cartoes}</div>}
    <div className="atlas-grid">
      {financeiro && <>
        <PainelBloco titulo="Margem operacional" classe="atlas-gauge">
          <div className="atlas-gauge-corpo">
            <svg viewBox="0 0 240 136" role="img" aria-label={`Margem operacional ${porcentagem(margem)}`}>
              <defs><linearGradient id={idGradiente} x1="0" x2="1" y1="0" y2="0"><stop stopColor="#858580"/><stop offset="55%" stopColor="#d0d0cc"/><stop offset="100%" stopColor="#f6f6f4"/></linearGradient></defs>
              {Array.from({length:31},(_,i) => { const a=Math.PI-i*Math.PI/30; const r=i%5===0?113:109; return <line key={i} x1={120+104*Math.cos(a)} y1={125-104*Math.sin(a)} x2={120+r*Math.cos(a)} y2={125-r*Math.sin(a)} stroke="#d4d4d1" strokeWidth={1.6} strokeLinecap="round" opacity={margem != null && limite(margem)>0 && i<=Math.round(limite(margem)*.3) ? .85 : .2}/>; })}
              <path d="M30 125 A90 90 0 0 1 210 125" stroke="#343434" strokeWidth="16" fill="none" strokeLinecap="round"/>
              {margem != null && <g key={margem} style={estadoMargem}><path className="atlas-gauge-progress" d="M30 125 A90 90 0 0 1 210 125" stroke={`url(#${idGradiente})`} strokeWidth="16" fill="none" strokeLinecap="round" pathLength={100} strokeDasharray={`${limite(margem)} 100`}/><g className="atlas-gauge-marker"><circle cx={30} cy={125} r={10} fill="#f3f3ef" stroke="#8b8b86" strokeWidth={3}/><circle cx={30} cy={125} r={4} fill="#6a6a66"/></g></g>}
            </svg>
            <div className="atlas-gauge-valor"><strong>{porcentagem(margem)}</strong><span>Margem no período</span></div>
          </div>
          <h4>Resultado operacional</h4><p>{curto(fin?.operatingResultBrl ?? 0)} no período selecionado. Saldo disponível de {curto(fin?.accountsBalanceBrl ?? 0)}.</p>
          <button className="atlas-link" type="button" onClick={() => ir.aba('cash')}>Abrir financeiro <ArrowUpRight size={16} aria-hidden/></button>
        </PainelBloco>
        <PainelBloco titulo="Recebimentos" classe="atlas-chart">
          <div className="atlas-chart-legenda">Últimos 7 dias</div>
          {serie.length > 0 && serie.every(d => d.receivedBrl === 0) && <p className="atlas-vazio">Sem valores informados na série de recebimentos.</p>}
          {serie.length ? <div className="atlas-plot" role="img" aria-label={serie.map(d => `${d.label}: ${brl(d.receivedBrl)}`).join('; ')} style={{['--atlas-dias' as string]:serie.length}}>
            {[1,.75,.5,.25].map((percent,i) => <React.Fragment key={percent}><span className="atlas-y" style={{gridRow:i+1}}>{brl(eixoMax * percent)}</span><i className="atlas-linha" style={{gridRow:i+1}}/></React.Fragment>)}
            <i className="atlas-baseline"/>
            {serie.map((d,i) => <React.Fragment key={i}><div className="atlas-bar-slot" style={{gridColumn:i+2}} title={`${d.label}: ${brl(d.receivedBrl)}`}><div className={`atlas-bar ${i === serie.length-1 ? 'is-atual' : ''}`} style={{height:`${Math.max(0,d.receivedBrl)/eixoMax*100}%`}}/></div><span className="atlas-x" style={{gridColumn:i+2}}>{d.label}</span></React.Fragment>)}
          </div> : <p className="atlas-vazio">Nenhum recebimento na série de 7 dias.</p>}
        </PainelBloco>
      </>}
      {fila.length > 0 && <PainelBloco titulo={atendeFila ? 'Conversas recentes da unidade' : 'Suas conversas recentes'} classe="atlas-recentes" ir={() => ir.aba('inbox')}><ul className="atlas-lista">{fila.map(c => <li key={c.id}><button type="button" onClick={() => ir.conversa(c.id)}><span className="atlas-avatar">{iniciais(c.name)}</span><span className="atlas-lista-texto"><strong>{c.name}</strong><small>{c.dossier?.pain || c.phone}</small></span><em>{nomeEtapa(c.stage)}</em>{veValores && (c.deal_value || 0)>0 && <em className="num">{curto(c.deal_value || 0)}</em>}</button></li>)}</ul></PainelBloco>}
      <PainelBloco titulo="Pede atenção" classe="atlas-atencao">{pendencias.length ? <ul className="atlas-lista">{pendencias.map(p => <li key={p.id}><button type="button" onClick={p.onClick}><span className="atlas-avatar">{p.icone}</span><span className="atlas-lista-texto"><strong>{p.titulo}</strong><small>{p.sub}</small></span><ArrowUpRight size={16} aria-hidden/></button></li>)}</ul> : <p className="atlas-vazio">Nada pendente no que o seu cargo vê. Tudo em dia.</p>}</PainelBloco>
      {ehDono && sys && <PainelBloco titulo="Saúde do sistema" classe="atlas-saude" ir={() => ir.aba('connections')}><dl>{([['WhatsApp',sys.whatsappConnected,'conectado','desconectado'],['IA',sys.aiConfigured,'ativa','sem chave'],['Voz',sys.voiceReady,'pronta','indisponível'],['Agenda',sys.googleCalendarConnected,'Google','local']] as const).map(([nome,ok,sim,nao]) => <div key={nome}><dt><i className={ok ? 'is-ok' : ''}/>{nome}</dt><dd>{ok ? sim : nao}</dd></div>)}</dl></PainelBloco>}
    </div>
  </section>;
}
