// Metadados legados de setor e atendimento permanecem somente para ACL e leitura.
import { db, getSetting, inicioDoDiaLocal, naUnidade } from './db.mjs';
import { redeDb, obterUnidade, unidadesPermitidas } from './rede.mjs';
import { permissoesNaUnidade, pode, temEspecial } from './permissoes.mjs';
import { listarNumeros, formatarNumero } from './wa-numeros.mjs';
import { unidadeFormatada } from './mapa.mjs';

const JANELA_DIAS = 7;
export const CORES_SETOR = ['#16a34a', '#2563eb', '#ea580c', '#ca8a04', '#9333ea', '#0891b2', '#db2777', '#64748b'];

db.exec(`
  CREATE TABLE IF NOT EXISTS wa_setores (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    cor TEXT NOT NULL DEFAULT '#64748b',
    ordem INTEGER NOT NULL DEFAULT 0,
    criado_em TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS wa_setor_membros (
    setor_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (setor_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS wa_presenca (
    user_id TEXT PRIMARY KEY,
    disponivel INTEGER NOT NULL DEFAULT 1,
    visto_em TEXT NOT NULL
  );
`);
try {
  db.exec('ALTER TABLE wa_presenca ADD COLUMN ultima_entrega TEXT');
} catch {}
for (const col of ['setor_id TEXT', 'finalizada_em TEXT']) {
  try {
    db.exec(`ALTER TABLE contacts ADD COLUMN ${col}`);
  } catch {}
}

function ehDono(userId) {
  return Boolean(redeDb.prepare('SELECT dono FROM auth_users WHERE id = ?').get(userId)?.dono);
}

/** Pessoas que podem atender nesta unidade (ativas, com acesso a Conversas). */
export function atendentesDaUnidade(unidadeId) {
  return redeDb
    .prepare('SELECT id, name, dono FROM auth_users WHERE ativo = 1 ORDER BY name')
    .all()
    .filter((u) => u.dono || pode(permissoesNaUnidade(u.id, unidadeId), 'conversas', 'ver'))
    .map((u) => ({ id: u.id, nome: u.name }));
}

export function listarSetores() {
  const membros = db.prepare('SELECT setor_id, user_id FROM wa_setor_membros').all();
  return db
    .prepare('SELECT * FROM wa_setores ORDER BY ordem, criado_em')
    .all()
    .map((s) => ({ id: s.id, nome: s.nome, cor: s.cor, membros: membros.filter((m) => m.setor_id === s.id).map((m) => m.user_id) }));
}

/** O setor da conversa deixa esta pessoa pegá-la da fila? */
export function setorLiberaPara(setorId, userId) {
  if (!setorId) return true;
  const membros = db.prepare('SELECT user_id FROM wa_setor_membros WHERE setor_id = ?').all(setorId).map((m) => m.user_id);
  return membros.length === 0 || membros.includes(userId);
}

/** Conversas abertas da unidade, com quem falou por último. */
function conversasAbertas() {
  const desde = new Date(Date.now() - JANELA_DIAS * 86400_000).toISOString();
  return db
    .prepare(
      `SELECT c.id, c.name, c.atendente_id, c.atendente_nome, c.setor_id, c.finalizada_em, m.sender, m.body, m.created_at,
              (SELECT MAX(created_at) FROM messages WHERE contact_id = c.id AND sender = 'client') ult_cliente
       FROM contacts c
       JOIN (SELECT contact_id, MAX(created_at) ult FROM messages GROUP BY contact_id) x ON x.contact_id = c.id
       JOIN messages m ON m.contact_id = c.id AND m.created_at = x.ult
       WHERE x.ult >= ?
       GROUP BY c.id`
    )
    .all(desde)
    .filter((c) => c.ult_cliente && (!c.finalizada_em || c.ult_cliente > c.finalizada_em));
}

export const DISTRIBUICAO_PADRAO = { ligada: false, limite: 0, voltaParaQuem: true };
export function lerDistribuicao() {
  return {...DISTRIBUICAO_PADRAO};
}
export function lerEncerramento() {
  const c = getSetting('atendimento_encerramento', {}) || {};
  const texto = String(c.texto ?? '').trim();
  return {ligada:false,texto:texto || 'Obrigado pelo contato.'};
}

export function centralDaUnidade(unidadeId, userId, veTodas) {
  const setores = listarSetores();
  const equipe = atendentesDaUnidade(unidadeId);
  const pessoa = (id) => {
    const p = equipe.find((e) => e.id === id);
    return p ? { id: p.id, nome: p.nome, online: false } : null;
  };
  const visiveis = conversasAbertas().filter((c) => {
    if (veTodas) return true;
    if (c.atendente_id) return c.atendente_id === userId;
    return setorLiberaPara(c.setor_id, userId);
  });
  const existe = new Set(setores.map((s) => s.id));
  const grupo = (lista) => {
    const esperando = lista.filter((c) => c.sender === 'client').sort((a, b) => a.created_at.localeCompare(b.created_at));
    return {
      esperando: esperando.length,
      emAtendimento: lista.filter((c) => c.atendente_id).length,
      naFila: lista.filter((c) => !c.atendente_id).length,
      maiorEspera: esperando[0]?.created_at || null,
      lista: esperando.slice(0, 6).map((c) => ({
        id: c.id,
        nome: c.name,
        trecho: String(c.body || '').replace(/\s+/g, ' ').slice(0, 90),
        desde: c.created_at,
        atendente: c.atendente_id === userId ? 'você' : c.atendente_nome || null,
      })),
    };
  };
  const cartoes = setores.map((s) => {
    const membros = (s.membros.length ? s.membros : equipe.map((e) => e.id)).map(pessoa).filter(Boolean);
    return { id: s.id, nome: s.nome, cor: s.cor, todos: s.membros.length === 0, membros, ...grupo(visiveis.filter((c) => c.setor_id === s.id)) };
  });
  const sem = visiveis.filter((c) => !c.setor_id || !existe.has(c.setor_id));
  if (sem.length || !setores.length) cartoes.push({ id: null, nome: 'Sem setor', cor: '#94a3b8', todos: true, membros: equipe.map((e) => pessoa(e.id)), ...grupo(sem) });
  const geral = grupo(visiveis);
  return {
    ...geral,
    lista: undefined,
    finalizadasHoje: db.prepare('SELECT COUNT(*) n FROM contacts WHERE finalizada_em >= ?').get(inicioDoDiaLocal()).n,
    equipe: equipe.map((e) => pessoa(e.id)),
    eu: {
      id: userId,
      disponivel: false,
      setores: setores.filter((s) => s.membros.includes(userId)).map((s) => s.id),
      // Conversas abertas comigo (para avisar quando chega uma nova).
      minhas: visiveis.filter((c) => c.atendente_id === userId).map((c) => ({ id: c.id, nome: c.name })),
    },
    distribuicao: lerDistribuicao(),
    setores: cartoes,
  };
}

function veTodas(req) {
  if (req.authType !== 'session') return true;
  return ehDono(req.authUser.id) || temEspecial(req.permissoes || permissoesNaUnidade(req.authUser.id, req.unidadeId), 'ver_todas_conversas');
}

export function registerSetoresRoutes(app) {
  const logado = (req, res) => {
    if (req.authType === 'session' && req.authUser) return true;
    res.status(403).json({ error: 'Disponível só para quem está logado.' });
    return false;
  };
  const retired = (req,res) => {
    if (!logado(req,res)) return;
    res.status(410).json({error:'Distribuição de atendimento removida.',code:'ATENDIMENTO_REMOVIDO'});
  };

  app.post('/api/conversas/presenca',retired);
  app.patch('/api/conversas/distribuicao',retired);
  app.patch('/api/conversas/encerramento',retired);
  app.post('/api/conversas/setores',retired);
  app.patch('/api/conversas/setores/:id',retired);
  app.delete('/api/conversas/setores/:id',retired);

  app.get('/api/conversas/central', (req,res) => {
    if (!logado(req,res)) return;
    res.json({ok:true,...centralDaUnidade(req.unidadeId,req.authUser.id,veTodas(req)),cores:CORES_SETOR,podeOrganizar:false});
  });
  app.get('/api/conversas/distribuicao', (req,res) => {
    if (!logado(req,res)) return;
    res.json({ok:true,distribuicao:lerDistribuicao()});
  });
  app.get('/api/conversas/encerramento', (req,res) => {
    if (!logado(req,res)) return;
    res.json({ok:true,encerramento:lerEncerramento()});
  });
  app.get('/api/conversas/setores', (req,res) => {
    if (!logado(req,res)) return;
    res.json({ok:true,setores:listarSetores(),cores:CORES_SETOR});
  });

  // Central da rede: o WhatsApp de cada unidade (números, fila e quem está online).
  app.get('/api/rede/whatsapp', (req, res) => {
    if (!logado(req, res)) return;
    const unidades = [];
    for (const id of unidadesPermitidas(req.authUser)) {
      const perm = permissoesNaUnidade(req.authUser.id, id);
      if (!pode(perm, 'conversas')) continue;
      const u = obterUnidade(id);
      if (!u) continue;
      const todas = ehDono(req.authUser.id) || temEspecial(perm, 'ver_todas_conversas');
      const dados = naUnidade(id, () => {
        const c = centralDaUnidade(id, req.authUser.id, todas);
        const numeros = listarNumeros().map((n) => {
          const f = formatarNumero(n);
          return { id: f.id, nome: f.nome, cor: f.cor, telefone: f.telefone, status: f.status, provedor: f.provedorNome, oficial: f.oficial, padrao: f.padrao };
        });
        return {
          numeros,
          esperando: c.esperando,
          emAtendimento: c.emAtendimento,
          naFila: c.naFila,
          maiorEspera: c.maiorEspera,
          finalizadasHoje: c.finalizadasHoje,
          distribuicao: c.distribuicao.ligada,
          equipe: c.equipe,
          setores: c.setores.map((s) => ({ id: s.id, nome: s.nome, cor: s.cor, esperando: s.esperando, naFila: s.naFila })),
        };
      });
      unidades.push({ ...unidadeFormatada(u), ...dados });
    }
    res.json({ ok: true, unidades });
  });
}
