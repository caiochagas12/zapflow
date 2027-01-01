import crypto from 'node:crypto';
import {db,uid,aoAbrirUnidade,unidadeAtualId} from './db.mjs';
import {reviewedPixOrder} from './clara-production-notice.mjs';
import {buildReviewedClaraPixRequest} from './clara-pix-request.mjs';
import './clara-private-pix-delivery.mjs';
import {approvedClaraArtwork} from './order-assets.mjs';
import {readClaraPixIntent} from './clara-pix-homologation.mjs';
import {generatePixCharge} from './pix.mjs';
import {receptionAuthority} from './clara-pilot-authority.mjs';
import {operationalGuardrailBlock} from './operational-guardrails.mjs';
import {receptionEmergencyStopped} from './clara-pilot.mjs';
import {readGuardrailConfiguration} from './guardrail-config.mjs';
import {sendSafely,recordSendResult} from './inbound.mjs';

aoAbrirUnidade(()=>db.exec(`CREATE TABLE IF NOT EXISTS clara_artwork_pix_delivery (
  order_id TEXT PRIMARY KEY, message_id TEXT NOT NULL, actor_id TEXT NOT NULL,
  approval TEXT NOT NULL, draft_hash TEXT NOT NULL, txid TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('sending','sent','blocked','uncertain')),
  created_at TEXT NOT NULL
)`));
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const read=id=>db.prepare('SELECT * FROM clara_artwork_pix_delivery WHERE order_id=?').get(id);
export function claraArtworkSignalStatus(orderId) {
  const order=db.prepare("SELECT id FROM orders WHERE id=? AND customer_origin='WhatsApp' AND substr(client_request_id,1,6)='clara_'").get(orderId);
  if(!order){
    const simulatedOrder=db.prepare("SELECT 1 FROM orders WHERE id=? AND customer_origin='Homologação Clara' AND substr(client_request_id,1,6)='clara_'").get(orderId);
    const intent=simulatedOrder&&readClaraPixIntent(orderId);
    if(intent?.billingType!=='PIX')return 'not_applicable';
    return intent.status==='confirmed'?'homologation_confirmed':intent.artworkPending?'homologation_awaiting_art':'homologation_ready';
  }
  const row=read(orderId);
  if(row)return row.status==='sending'?'uncertain':row.status;
  const previous=db.prepare("SELECT status FROM clara_private_pix_requests WHERE order_id=?").get(orderId);
  if(previous)return previous.status==='sending'||previous.status==='pending'?'uncertain':previous.status;
  const state=reviewedPixOrder(orderId);
  if(state===undefined)return 'not_applicable';
  if(!state)return 'unavailable';
  if(!approvedClaraArtwork(orderId))return 'awaiting_art';
  return buildReviewedClaraPixRequest(orderId)?'ready':'unavailable';
}

// Operator-authorized order effect, never an autonomous revival of an expired lease.
// One durable attempt; no blind retry after an uncertain send.
export async function sendApprovedClaraSignal(orderId,{actorId,actorSessionId,verifiedBinding,send}) {
  const unit=unidadeAtualId(), authority=receptionAuthority(actorId,actorSessionId,unit);
  if(!authority)return {status:'blocked'};
  const initial=claraArtworkSignalStatus(orderId);
  if(initial!=='ready')return {status:initial};
  const state=reviewedPixOrder(orderId), draft=buildReviewedClaraPixRequest(orderId);
  if(!state||!draft)return {status:'blocked'};
  const {order,numeroId}=state;
  const contact=db.prepare('SELECT * FROM contacts WHERE id=?').get(order.contact_id);
  const binding=contact&&verifiedBinding(contact.id,numeroId);
  if(!contact||contact.wa_numero_id!==numeroId||!binding||operationalGuardrailBlock(contact))return {status:'blocked'};
  const fingerprint=hash(draft), guardFingerprint=hash(readGuardrailConfiguration());
  const pix=await generatePixCharge({key:draft.key,merchantName:draft.merchantName,city:draft.city,amount:draft.amountCents/100});
  if(!pix.ok||!pix.qrDataUrl?.startsWith('data:image/png;base64,'))return {status:'blocked'};
  const caption='Arte aprovada! Para iniciar a produção, o sinal de 50% é de '+new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(draft.amountCents/100)+'.\nConfira o favorecido no seu aplicativo bancário antes de pagar. O código Pix copia e cola segue em mensagem separada.';
  const current=()=>{
    const latest=db.prepare('SELECT * FROM contacts WHERE id=?').get(contact.id);
    return !receptionEmergencyStopped()&&hash(readGuardrailConfiguration())===guardFingerprint&&unidadeAtualId()===unit&&receptionAuthority(actorId,actorSessionId,unit)===authority&&latest?.phone===contact.phone&&latest?.wa_numero_id===numeroId&&verifiedBinding(contact.id,numeroId)===binding&&hash(buildReviewedClaraPixRequest(orderId))===fingerprint;
  };
  if(!current()||claraArtworkSignalStatus(orderId)!=='ready')return {status:'blocked'};
  const messageId=uid('msg'), now=new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try{
    if(!current()||claraArtworkSignalStatus(orderId)!=='ready'){db.exec('ROLLBACK');return {status:'blocked'};}
    db.prepare("INSERT INTO clara_artwork_pix_delivery(order_id,message_id,actor_id,approval,draft_hash,txid,status,created_at) VALUES(?,?,?,?,?,?,'sending',?)").run(orderId,messageId,actorId,draft.approval,fingerprint,pix.txid,now);
    db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'human','Cobrança Pix',?,?,?)").run(messageId,contact.id,caption,JSON.stringify({sent:false,numeroId,orderId,claraPaymentRequest:true,pix}),now);
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  const stillAuthorized=()=>read(orderId)?.status==='sending'&&current();
  const sendPart=async(id,text,image,previousWaId=null)=>{
    let result;
    try{
      result=await sendSafely((body,options)=>send({phone:contact.phone,numeroId,text:body,image,receptionCheck:options?.receptionCheck}),text,contact,{ai:false,messageId:id,numeroId,reception:{current:stillAuthorized}});
    }catch{result={sent:false,ambiguous:true,reason:'Resultado de envio incerto.'};}
    const confirmed=result?.sent===true&&typeof result.waId==='string'&&Boolean(result.waId)&&result.waId!==previousWaId&&!result.ambiguous;
    if(!confirmed&&result?.sent)result={...result,sent:false,ambiguous:true,reason:'Entrega sem confirmação verificável.'};
    recordSendResult(id,result);
    return {confirmed,result};
  };
  const finish=status=>{
    db.prepare("UPDATE clara_artwork_pix_delivery SET status=? WHERE order_id=? AND status='sending'").run(status,orderId);
    return {status};
  };
  const qr=await sendPart(messageId,caption,Buffer.from(pix.qrDataUrl.split(',')[1],'base64'));
  if(!qr.confirmed)return finish(qr.result?.blockedBy?'blocked':'uncertain');
  // The outbound image already exists. After any interruption we require human review,
  // never replay either message, create another Pix, or claim both parts were delivered.
  if(!stillAuthorized())return finish('uncertain');
  const copyId=uid('msg');
  db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'human','Cobrança Pix',?,?,?)").run(copyId,contact.id,pix.brCode,JSON.stringify({sent:false,numeroId,orderId,claraPaymentCopy:true,qrMessageId:messageId}),new Date().toISOString());
  const copy=await sendPart(copyId,pix.brCode,null,qr.result.waId);
  return finish(copy.confirmed?'sent':'uncertain');
}
