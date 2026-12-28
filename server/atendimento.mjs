// Controle de alcance legado e autoria de mensagens; atribuição de atendimento desativada.
import { db } from './db.mjs';
import { redeDb } from './rede.mjs';
import { formatarNumero, listarNumeros } from './wa-numeros.mjs';
import { permissoesNaUnidade, temEspecial } from './permissoes.mjs';
import { atendeFila } from './alcance.mjs';
import { atendentesDaUnidade, listarSetores, setorLiberaPara } from './setores.mjs';

const ROTA_DE_CONVERSA = [
  /^\/api\/contacts\/([^/]+)\/(messages|send|send-audio|audio-upload|image-upload|pix|followup|automation|notas|ai-retry|approvals)(\/|$)/i,
  /^\/api\/conversas\/([^/]+)\/atendimento$/i,
];

function ehDonoDaRede(userId) {
  return Boolean(redeDb.prepare('SELECT dono FROM auth_users WHERE id = ?').get(userId)?.dono);
}

/** A pessoa vê as conversas de todos (dono, integração ou cargo com a ação especial)? */
export function veTodasAsConversas(req) {
  if (req.authType !== 'session') return true;
  if (!req.authUser) return false;
  if (ehDonoDaRede(req.authUser.id)) return true;
  return temEspecial(req.permissoes || permissoesNaUnidade(req.authUser.id, req.unidadeId), 'ver_todas_conversas');
}

/** Quem escreveu a mensagem, para mostrar na conversa e na auditoria. */
export function autorDaMensagem(req) {
  if (req.authType === 'session' && req.authUser) return { autorId: req.authUser.id, autorNome: req.authUser.name };
  return { autorId: null, autorNome: 'Integração' };
}

export function registerAtendimentoRoutes(app) {
  // Barra quem tenta abrir (ou responder) a conversa de outro atendente.
  app.use((req, res, next) => {
    if (req.authType !== 'session' || !req.authUser) return next();
    let id = null;
    for (const re of ROTA_DE_CONVERSA) {
      const m = req.path.replace(/\/+$/, '').match(re);
      if (m) {
        id = decodeURIComponent(m[1]);
        break;
      }
    }
    if (!id || veTodasAsConversas(req)) return next();
    const c = db.prepare('SELECT atendente_id, atendente_nome, setor_id, vendedor_id FROM contacts WHERE id = ?').get(id);
    // Conversa na fila (sem atendente e sem vendedor): só quem atende a fila pega.
    if (c && !c.atendente_id && !c.vendedor_id && !atendeFila(req)) {
      req.negadoPor = 'fila sem permissão';
      return res.status(403).json({ error: 'Esta conversa está na fila: quem pega é a equipe de atendimento.', code: 'CONVERSA_DA_FILA' });
    }
    if (c && !c.atendente_id && !setorLiberaPara(c.setor_id, req.authUser.id)) {
      req.negadoPor = 'conversa de outro setor';
      return res.status(403).json({ error: 'Esta conversa está na fila de um setor em que você não atende.', code: 'CONVERSA_DE_OUTRO_SETOR' });
    }
    if (!c || !c.atendente_id || c.atendente_id === req.authUser.id) return next();
    req.negadoPor = 'conversa de outro atendente';
    return res.status(403).json({ error: `Esta conversa está com ${c.atendente_nome || 'outro atendente'}.`, code: 'CONVERSA_DE_OUTRO' });
  });

  // Para a caixa de entrada: os números (sem configuração) e quem pode atender.
  app.get('/api/conversas/numeros', (_req, res) => {
    res.json({ ok: true, numeros: listarNumeros().map((n) => { const f = formatarNumero(n); return { id: f.id, nome: f.nome, cor: f.cor, telefone: f.telefone, status: f.status, padrao: f.padrao }; }) });
  });

  app.get('/api/conversas/atendentes', (req, res) => {
    res.json({ ok: true, atendentes: atendentesDaUnidade(req.unidadeId), setores: listarSetores(), eu: req.authUser?.id || null, veTodas: veTodasAsConversas(req) });
  });

  app.post('/api/conversas/:id/atendimento', (req,res) => {
    if (req.authType !== 'session' || !req.authUser) return res.status(403).json({error:'Disponível só para quem está logado.'});
    return res.status(410).json({error:'Distribuição de atendimento removida.',code:'ATENDIMENTO_REMOVIDO'});
  });
}
