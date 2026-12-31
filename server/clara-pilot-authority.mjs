import crypto from 'node:crypto';
import { redeDb, podeAbrirUnidade } from './rede.mjs';
import { permissoesNaUnidade, temAcessoTotal, pode } from './permissoes.mjs';

// Authority history is monotonic and scoped: no grant can revive after an ACL is lowered and restored.
// Each trigger stores only internal keys and a revision, not account or permission contents.
export function installReceptionAuthoritySchema() {
  const scopes=[
    {table:'auth_users',kind:()=>"'actor'",subject:'id',scope:()=>"''",watch:['id','ativo','dono','role','email','password_hash']},
    {table:'rede_acessos',kind:r=>`'access:'||${r}.tipo`,subject:'user_id',scope:r=>`${r}.alvo_id`,watch:['user_id','tipo','alvo_id','cargo_id']},
    {table:'rede_cargos',kind:()=>"'role'",subject:'id',scope:()=>"''",watch:['id','empresa_id','permissoes_json']},
    {table:'rede_unidades',kind:()=>"'unit'",subject:'id',scope:()=>"''",watch:['id','empresa_id','status']},
    {table:'rede_empresas',kind:()=>"'company'",subject:'id',scope:()=>"''",watch:['id','status']},
  ];
  redeDb.exec('SAVEPOINT clara_reception_authority_schema');
  try {
    redeDb.exec(`CREATE TABLE IF NOT EXISTS clara_reception_authority_epoch (
      kind TEXT NOT NULL, subject_id TEXT NOT NULL, scope_id TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(kind,subject_id,scope_id)
    )`);
    for(const {table,kind,subject,scope,watch} of scopes){
      const bump=ref=>`INSERT INTO clara_reception_authority_epoch(kind,subject_id,scope_id,revision)
        VALUES (${kind(ref)},${ref}.${subject},${scope(ref)},1)
        ON CONFLICT(kind,subject_id,scope_id) DO UPDATE SET revision=revision+1;`;
      redeDb.exec(`CREATE TRIGGER IF NOT EXISTS clara_reception_epoch_${table}_insert AFTER INSERT ON ${table} BEGIN ${bump('NEW')} END;
        CREATE TRIGGER IF NOT EXISTS clara_reception_epoch_${table}_delete AFTER DELETE ON ${table} BEGIN ${bump('OLD')} END;
        CREATE TRIGGER IF NOT EXISTS clara_reception_epoch_${table}_update AFTER UPDATE OF ${watch.join(',')} ON ${table}
        WHEN ${watch.map(c=>`OLD.${c} IS NOT NEW.${c}`).join(' OR ')} BEGIN ${bump('OLD')} ${bump('NEW')} END;`);
    }
    redeDb.exec('RELEASE clara_reception_authority_schema');
  } catch(error){
    redeDb.exec('ROLLBACK TO clara_reception_authority_schema');
    redeDb.exec('RELEASE clara_reception_authority_schema');
    throw error;
  }
}

// Shared authority contract for the HTTP operator and every subsequent use of a private grant.
// Nothing here grants new access, writes state, or returns a credential to the caller.
export function receptionAuthority(actorId,actorSessionId,unitId){
  if(!actorId||!actorSessionId||!unitId)return null;
  try {
    const actor=redeDb.prepare('SELECT id,dono,ativo FROM auth_users WHERE id=?').get(actorId);
    const session=redeDb.prepare('SELECT expires_at FROM auth_sessions WHERE id=? AND user_id=?').get(actorSessionId,actorId);
    if(actor?.ativo!==1||![0,1].includes(actor.dono)||!session||!(Date.parse(session.expires_at)>Date.now())||!podeAbrirUnidade(actor,unitId))return null;
    const unit=redeDb.prepare("SELECT u.empresa_id FROM rede_unidades u JOIN rede_empresas e ON e.id=u.empresa_id WHERE u.id=? AND u.status='ativa' AND e.status='ativa'").get(unitId);
    if(!unit)return null;
    const scopes=[['actor',actorId,''],['unit',unitId,''],['company',unit.empresa_id,'']];
    if(!actor.dono){
      const perm=permissoesNaUnidade(actorId,unitId);
      if(!temAcessoTotal(perm)||!pode(perm,'configuracoes','editar')||!pode(perm,'conversas','editar'))return null;
      scopes.push(['access:unidade',actorId,unitId],['access:empresa',actorId,unit.empresa_id]);
      const roles=redeDb.prepare(`SELECT DISTINCT cargo_id FROM rede_acessos WHERE user_id=?
        AND ((tipo='unidade' AND alvo_id=?) OR (tipo='empresa' AND alvo_id=?)) AND cargo_id IS NOT NULL ORDER BY cargo_id`).all(actorId,unitId,unit.empresa_id);
      for(const {cargo_id} of roles)scopes.push(['role',cargo_id,'']);
    }
    const epoch=redeDb.prepare('SELECT revision FROM clara_reception_authority_epoch WHERE kind=? AND subject_id=? AND scope_id=?');
    const revisions=scopes.map(key=>[...key,epoch.get(...key)?.revision??0]);
    if(revisions.some(row=>!Number.isSafeInteger(row[3])||row[3]<0))return null;
    return crypto.createHash('sha256').update(JSON.stringify([actorId,actorSessionId,unitId,Boolean(actor.dono),revisions])).digest('hex');
  } catch {return null;}
}
