import crypto from 'node:crypto';
import { readGuardrailConfiguration } from './guardrail-config.mjs';
import { db, getSettingDaUnidade, setSettingDaUnidade, unidadeAtualId } from './db.mjs';
import { receptionAuthority } from './clara-pilot-authority.mjs';
import { recordClaraPrivateReviewPendingNotice } from './clara-order-review-notice.mjs';

const key = id => `clara_pilot_number:${id}`;
const sessionKey = id => `clara_private_reception_session:${id}`;
export const invalidateReceptionGrant = id => setSettingDaUnidade(sessionKey(id),null);
const boot = crypto.randomUUID();
const grantMs = 15 * 60_000;
const sessionMs = 15 * 60_000;
export const claraPilotMode = id => id ? getSettingDaUnidade(key(id), null) : null;
export function setClaraPilotMode(id, mode) {
  if (!['off','assisted','order_review','isolated_reception'].includes(mode)) throw new Error('Modo de piloto invalido.');
  if(mode==='isolated_reception'){
    if(db.prepare('SELECT provedor FROM wa_numeros WHERE id=?').get(id)?.provedor!=='baileys')throw new Error('Recepção isolada exige número QR.');
    db.prepare('UPDATE wa_numeros SET resposta_automatica=0 WHERE id=?').run(id);
  }else{
    if(claraPilotMode(id)==='isolated_reception')db.prepare('UPDATE wa_numeros SET resposta_automatica=0 WHERE id=?').run(id);
    invalidateReceptionGrant(id);
  }
  setSettingDaUnidade(key(id), mode);
}
export function numberAutomationAllowed(contactId, numeroId = null) {
  const id = numeroId || db.prepare('SELECT wa_numero_id FROM contacts WHERE id=?').get(contactId)?.wa_numero_id;
  if (!id) return true;
  const mode = claraPilotMode(id);
  if (mode === 'off' || (mode !== null && !['assisted','order_review'].includes(mode))) return false;
  const number = db.prepare('SELECT resposta_automatica, ativo FROM wa_numeros WHERE id=?').get(id);
  return number ? Boolean(number.ativo && number.resposta_automatica) : mode === null;
}
export function receptionBinding(route) {
  if(route?.kind!=='phone'||!route.identity||!route.peer||!route.unitId||!route.numeroId||!route.account||!route.generation)return null;
  return crypto.createHash('sha256').update(JSON.stringify([route.identity,route.peer,route.unitId,route.numeroId,route.account,route.generation])).digest('hex');
}
export function receptionEmergencyStopped(){
  const state=readGuardrailConfiguration();
  return !state.valid || state.paused;
}
export function invalidateAllReceptionGrants(){
  for(const {key} of db.prepare("SELECT key FROM settings WHERE key LIKE 'clara_private_reception_session:%'").all())invalidateReceptionGrant(key.slice('clara_private_reception_session:'.length));
}
function validNumberContact(contactId,numeroId){
  if(receptionEmergencyStopped())return null;
  if(claraPilotMode(numeroId)!=='isolated_reception')return null;
  const contact=db.prepare('SELECT * FROM contacts WHERE id=?').get(contactId);
  const number=db.prepare('SELECT ativo,provedor FROM wa_numeros WHERE id=?').get(numeroId);
  return contact?.wa_numero_id===numeroId && !contact.transferido_para && number?.ativo && number.provedor==='baileys' ? contact : null;
}
function stateOf(numeroId){
  try {
    const state=getSettingDaUnidade(sessionKey(numeroId),null),grant=state?.grant,unitId=unidadeAtualId();
    if(grant?.boot!==boot||grant.numeroId!==numeroId||grant.unitId!==unitId||!grant.authority)return null;
    return receptionAuthority(grant.actorId,grant.actorSessionId,unitId)===grant.authority ? state : null;
  } catch { return null; }
}
const aliveGrant=state=>Boolean(state?.grant&&!state.grant.revoked&&Number.isFinite(state.grant.expiresAt)&&state.grant.expiresAt>Date.now());
const aliveSession=(state,sessionId)=>Boolean(aliveGrant(state)&&state.session?.id&&state.session.id===sessionId&&!state.session.revoked&&Number.isSafeInteger(state.session.boundary)&&Number.isSafeInteger(state.session.openedAt)&&Array.isArray(state.session.excludedIds)&&Number.isFinite(state.session.expiresAt)&&state.session.expiresAt>Date.now()&&state.session.expiresAt<=state.grant.expiresAt);
const globalPause=contact=>contact?.ai_paused_until || null;
const globalChanged=(contact,session)=>globalPause(contact)!==session.globalPause && Boolean(Date.parse(globalPause(contact))>Date.now());
const error=(message,statusCode=409)=>Object.assign(new Error(message),{statusCode});
function save(numeroId,state){setSettingDaUnidade(sessionKey(numeroId),state);}
export function invalidateReceptionOrigin(contactId,numeroId,route){
  for(const row of db.prepare("SELECT key FROM settings WHERE key LIKE 'clara_private_reception_session:%'").all()){
    const id=row.key.slice('clara_private_reception_session:'.length),state=stateOf(id);
    if(aliveGrant(state)&&state.grant.contactId===contactId&&(numeroId!==id||receptionBinding(route)!==state.grant.binding))invalidateReceptionGrant(id);
  }
}
export function receptionStatus(contactId,numeroId,binding,operator=null){
  const state=stateOf(numeroId);
  const contact=validNumberContact(contactId,numeroId);
  const own=state?.grant.contactId===contactId;
  const authorized=Boolean(own&&aliveGrant(state));
  const eligible=Boolean(contact&&binding&&(!aliveGrant(state)||own));
  const valid=authorized&&eligible&&state.grant.binding===binding;
  const existing=own&&state.session&&Number.isFinite(state.session.expiresAt)?state.session:null;
  const session=existing?{id:existing.id,status:existing.revoked?'revoked':!aliveSession(state,existing.id)||!valid?'expired':existing.paused||globalChanged(contact,existing)?'paused':'active',expiresAt:new Date(existing.expiresAt).toISOString(),reviewRequired:Boolean(existing.reviewRow),...(existing.purpose==='mug_order_review'?{purpose:existing.purpose}:{})}:null;
  const ownOperator=!operator||(state?.grant.actorId===operator.actorId&&state?.grant.actorSessionId===operator.actorSessionId);
  return {eligible,canStart:Boolean(valid&&!existing&&ownOperator),authorized,authorizedUntil:authorized?new Date(state.grant.expiresAt).toISOString():null,...(authorized&&state.grant.purpose==='mug_order_review'?{grantedPurpose:'mug_order_review'}:{}),reason:eligible&&(!authorized||valid)?null:'Vínculo do destinatário ou autorização indisponível. Confira no WhatsApp original e na configuração do número.',session};
}
export function authorizedReceptionSession(contactId,numeroId,binding,{allowPaused=false}={}){
  const state=stateOf(numeroId);
  return currentReceptionSession(contactId,numeroId,state?.session?.id,binding,{allowPaused});
}
export function currentReceptionSession(contactId,numeroId,sessionId,binding,{allowPaused=false}={}){
  const state=stateOf(numeroId);
  const contact=validNumberContact(contactId,numeroId);
  if(!contact||!binding||state?.grant.contactId!==contactId||state.grant.binding!==binding||!aliveSession(state,sessionId))return null;
  if(!allowPaused&&(state.session.paused||globalChanged(contact,state.session)))return null;
  return state.session;
}
export function privatePaidNoticeAuthority(contactId,numeroId,binding,actorId,actorSessionId){
  const state=stateOf(numeroId);
  if(state?.grant?.actorId!==actorId||state.grant.actorSessionId!==actorSessionId)return null;
  const session=currentReceptionSession(contactId,numeroId,state.session?.id,binding);
  return session?.purpose==='mug_order_review'?session.id:null;
}
export function privateCommercialReviewAuthority(contactId,numeroId,sessionId,binding,actorId,actorSessionId){
  const state=stateOf(numeroId);
  const session=currentReceptionSession(contactId,numeroId,sessionId,binding,{allowPaused:true});
  if(!session||session.purpose!=='mug_order_review'||!session.paused||!session.reviewRow||globalChanged(validNumberContact(contactId,numeroId),session)||state?.grant.actorId!==actorId||state.grant.actorSessionId!==actorSessionId)return null;
  return session;
}

export function changeReceptionSession(contactId,numeroId,{action,sessionId,binding,actorId,actorSessionId,purpose='reception'}){
  const authority=receptionAuthority(actorId,actorSessionId,unidadeAtualId());
  if(!authority)throw error('Operador autorizado necessário.',403);
  const state=stateOf(numeroId),contact=validNumberContact(contactId,numeroId);
  const own=state?.grant.contactId===contactId;
  if(action==='revoke'){
    if(!own){if(aliveGrant(state))throw error('Autorização indisponível.');return receptionStatus(contactId,numeroId,binding);}
    if(state.session&&!state.session.revoked&&state.session.id!==sessionId)throw error('Sessão mudou; atualize a conversa.');
    save(numeroId,{grant:{...state.grant,revoked:true},session:state.session?{...state.session,revoked:true}:null});
    return receptionStatus(contactId,numeroId,binding);
  }
  if(!contact||!binding)throw error('Vínculo verificado do destinatário necessário.');
  if(aliveGrant(state)&&(state.grant.actorId!==actorId||state.grant.actorSessionId!==actorSessionId))throw error('Autorização pertence a outra sessão administrativa. Revogue antes de iniciar.',403);
  if(action==='authorize'){
    if(!['reception','mug_order_review'].includes(purpose))throw error('Finalidade de sessao invalida.',400);
    if(aliveGrant(state)){
      if((state.grant.purpose||'reception')!==purpose)throw error('Revogue a autorizacao anterior antes de mudar a finalidade.');
      if(!own||state.grant.binding!==binding)throw error('Autorização existente precisa ser revogada antes de continuar.');
    }else save(numeroId,{grant:{boot,unitId:unidadeAtualId(),numeroId,contactId,binding,actorId,actorSessionId,authority,purpose,expiresAt:Date.now()+grantMs},session:null});
    return receptionStatus(contactId,numeroId,binding);
  }
  if(!own||!aliveGrant(state)||state.grant.binding!==binding)throw error('Autorize o contato novamente.');
  const existing=state.session;
  if(action==='start'){
    if(existing)throw error('Sessão ativa; atualize a conversa.');
  }else if(!aliveSession(state,sessionId))throw error('Sessão ausente, expirada ou alterada.');
  if(action==='start'||action==='reset'){
    const boundary=db.prepare('SELECT COALESCE(MAX(rowid),0) n FROM messages WHERE contact_id=?').get(contactId).n;
    const expiry=action==='reset'?existing.expiresAt:Math.min(Date.now()+sessionMs,state.grant.expiresAt);
    save(numeroId,{...state,session:{id:crypto.randomUUID(),boundary,openedAt:Date.now(),expiresAt:expiry,paused:Boolean(Date.parse(globalPause(contact))>Date.now()),globalPause:globalPause(contact),reviewRow:null,excludedIds:[],...(state.grant.purpose==='mug_order_review'?{purpose:'mug_order_review',commercialState:null}:{})}});
  }else if(action==='pause')save(numeroId,{...state,session:{...existing,paused:true}});
  else if(action!=='resume')throw error('Ação de sessão inválida.',400);
  return receptionStatus(contactId,numeroId,binding);
}
export function updateReceptionSession(contactId,numeroId,sessionId,binding,change){
  const state=stateOf(numeroId);
  const session=currentReceptionSession(contactId,numeroId,sessionId,binding,{allowPaused:true});
  if(!session)return null;
  const next={...session,...change};
  save(numeroId,{...state,session:next});
  return next;
}
export function pauseReceptionReview(contactId,numeroId,sessionId,binding,reason,sourceRow,meta={}){
  const session=currentReceptionSession(contactId,numeroId,sessionId,binding,{allowPaused:true});
  if(!session)return {paused:true,replyText:null};
  updateReceptionSession(contactId,numeroId,sessionId,binding,{paused:true,reviewRow:Math.max(sourceRow||0,session.reviewRow||0,session.boundary)});
  db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'note','Clara',?,?,?)")
    .run(crypto.randomUUID(),contactId,reason,JSON.stringify({internal:true,isolatedReceptionSessionId:sessionId,...meta}),new Date().toISOString());
  if (meta.claraOrderReview?.privateSessionId===sessionId && meta.claraOrderReview.numeroId===numeroId) recordClaraPrivateReviewPendingNotice(contactId,meta.claraOrderReview);
  return {paused:true,reviewRequired:true,replyText:null};
}
