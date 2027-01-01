import crypto from 'node:crypto';
import {db,uid,aoAbrirUnidade} from './db.mjs';
import {buildReviewedClaraPixRequest} from './clara-pix-request.mjs';
import {finalizeClaraOrderRegisteredNotice} from './clara-production-notice.mjs';
import {currentReceptionSession,privateCommercialReviewAuthority,updateReceptionSession,invalidateReceptionGrant} from './clara-pilot.mjs';
import {sendSafely,recordSendResult} from './inbound.mjs';
import {waitOperationalSpacing} from './operational-guardrails.mjs';

aoAbrirUnidade(()=>db.exec(
  "CREATE TABLE IF NOT EXISTS clara_private_pix_requests (order_id TEXT PRIMARY KEY, contact_id TEXT NOT NULL, numero_id TEXT NOT NULL, note_id TEXT NOT NULL, session_id TEXT NOT NULL, actor_id TEXT NOT NULL, actor_session_id TEXT NOT NULL, binding TEXT NOT NULL, expires_at INTEGER NOT NULL, text_hash TEXT NOT NULL, status TEXT NOT NULL, message_id TEXT, created_at TEXT NOT NULL)"
));
const hash=text=>crypto.createHash('sha256').update(text).digest('hex');
const read=id=>db.prepare('SELECT * FROM clara_private_pix_requests WHERE order_id=?').get(id);
function decisionMatches(r){
 const note=db.prepare("SELECT rowid,meta_json FROM messages WHERE id=? AND contact_id=? AND sender='note'").get(r.note_id,r.contact_id);
 const meta=JSON.parse(note?.meta_json||'{}'), review=meta.claraOrderReview, decision=meta.claraOrderDecision;
 if(!note||decision?.action!=='approve'||decision.orderId!==r.order_id||decision.actor!==r.actor_id||review?.numeroId!==r.numero_id||review.privateSessionId!==r.session_id)return false;
 return !db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND rowid>? AND id<>? AND sender IN ('client','human','ai','note') LIMIT 1").get(r.contact_id,note.rowid,r.message_id||'');
}
export function stagePrivatePixRequest({orderId,contactId,numeroId,noteId,sessionId,actorId,actorSessionId,binding}){
 const scope=privateCommercialReviewAuthority(contactId,numeroId,sessionId,binding,actorId,actorSessionId);
 const draft=buildReviewedClaraPixRequest(orderId);
 if(!scope||!draft)return false;
 const r={order_id:orderId,contact_id:contactId,numero_id:numeroId,note_id:noteId,session_id:sessionId,actor_id:actorId,actor_session_id:actorSessionId,binding};
 if(!decisionMatches(r))return false;
 if(!updateReceptionSession(contactId,numeroId,sessionId,binding,{commercialClosed:true,paused:true}))return false;
 return db.prepare("INSERT OR IGNORE INTO clara_private_pix_requests(order_id,contact_id,numero_id,note_id,session_id,actor_id,actor_session_id,binding,expires_at,text_hash,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?)")
   .run(orderId,contactId,numeroId,noteId,sessionId,actorId,actorSessionId,binding,scope.expiresAt,hash(draft.text),new Date().toISOString()).changes===1;
}

// Called only after order registration commits. A reserved attempt never retries;
// stale or uncertain delivery must be resolved manually, never marked as payment.
export async function deliverPrivatePixRequest(orderId,{actorId,actorSessionId,verifiedBinding,send}){
 let r=read(orderId);
 if(!r||r.actor_id!==actorId||r.actor_session_id!==actorSessionId)return {status:'blocked'};
 if(r.status!=='pending')return {status:r.status==='sending'?'uncertain':r.status};
 const contact=db.prepare('SELECT * FROM contacts WHERE id=?').get(r.contact_id);
 const draft=buildReviewedClaraPixRequest(orderId);
 const current=()=>{
   const state=read(orderId);
   return Boolean(state&&['pending','sending'].includes(state.status)&&Date.now()<r.expires_at&&contact&&verifiedBinding(r.contact_id,r.numero_id)===r.binding&&privateCommercialReviewAuthority(r.contact_id,r.numero_id,r.session_id,r.binding,actorId,actorSessionId)?.commercialClosed&&decisionMatches(state)&&draft&&hash(draft.text)===r.text_hash&&hash(buildReviewedClaraPixRequest(orderId)?.text||'')===r.text_hash);
 };
 const close=()=>{
   if(currentReceptionSession(r.contact_id,r.numero_id,r.session_id,r.binding,{allowPaused:true}))invalidateReceptionGrant(r.numero_id);
 };
 let claimed=false;
 const finish=status=>{
   const updated=db.prepare('UPDATE clara_private_pix_requests SET status=? WHERE order_id=? AND status=?').run(status,orderId,claimed?'sending':'pending');
   if(!updated.changes){const actual=read(orderId)?.status;return {status:actual==='sending'?'uncertain':actual||'blocked'};}
   close();
   try{finalizeClaraOrderRegisteredNotice(orderId);}catch(error){console.warn('[Clara] Aviso do pedido aguarda revisão:',error.message);}
   return {status};
 };
 if(!current())return finish('blocked');
 const spacing=await waitOperationalSpacing(contact,{ai:true});
 if(spacing||!current())return finish('blocked');
 const messageId=uid('msg');
 db.exec('BEGIN IMMEDIATE');
 try{
   if(db.prepare("UPDATE clara_private_pix_requests SET status='sending',message_id=? WHERE order_id=? AND status='pending'").run(messageId,orderId).changes!==1){db.exec('ROLLBACK');return {status:'uncertain'};}
   db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'ai','Clara',?,?,?)").run(messageId,r.contact_id,draft.text,JSON.stringify({sent:false,numeroId:r.numero_id,isolatedReceptionSessionId:r.session_id,claraPaymentRequest:true,orderId}),new Date().toISOString());
   db.exec('COMMIT');claimed=true;
 }catch(error){db.exec('ROLLBACK');throw error;}
 let result;
 try{
   result=await sendSafely((text,options)=>send({phone:contact.phone,numeroId:r.numero_id,text,receptionCheck:options?.receptionCheck}),draft.text,contact,{ai:true,messageId,numeroId:r.numero_id,reception:{current}});
 }catch{result={sent:false,ambiguous:true,reason:'Resultado de envio incerto.'};}
 const confirmed=result?.sent===true&&typeof result.waId==='string'&&Boolean(result.waId)&&!result.ambiguous;
 if(!confirmed&&result?.sent)result={...result,sent:false,ambiguous:true,reason:'Entrega sem identificador verificável.'};
 recordSendResult(messageId,result);
 return finish(confirmed?'sent':result?.blockedBy?'blocked':'uncertain');
}