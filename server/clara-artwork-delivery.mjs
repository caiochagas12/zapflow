import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, aoAbrirUnidade, db, unidadeAtualId, uid } from './db.mjs';
import { artworkTasks } from './order-assets.mjs';
import { reviewedPixOrder } from './clara-production-notice.mjs';
import { receptionAuthority } from './clara-pilot-authority.mjs';
import { receptionEmergencyStopped, receptionBinding } from './clara-pilot.mjs';
import { operationalGuardrailBlock } from './operational-guardrails.mjs';
import { claraHomologationUnitSelected, claraHomologationAllowed } from './clara-order-runtime.mjs';
import { simulatedArtworkDelivery } from './clara-artwork-feedback.mjs';
import { sendSafely, recordSendResult, pauseAutomation } from './inbound.mjs';

aoAbrirUnidade(()=>db.exec(`CREATE TABLE IF NOT EXISTS clara_artwork_deliveries (
  version_id TEXT PRIMARY KEY, order_id TEXT NOT NULL, attachment_id TEXT NOT NULL, sha256 TEXT NOT NULL,
  contact_id TEXT NOT NULL, unit_id TEXT NOT NULL, numero_id TEXT NOT NULL, route_binding TEXT NOT NULL,
  actor_id TEXT NOT NULL, message_id TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('sending','sent','blocked','uncertain')),
  wa_id TEXT UNIQUE, created_at TEXT NOT NULL)`));
const read=versionId=>db.prepare('SELECT * FROM clara_artwork_deliveries WHERE version_id=?').get(versionId);
const artworkImageUrl=(orderId,attachmentId,unit)=>'/api/orders/'+encodeURIComponent(orderId)+'/attachments/'+encodeURIComponent(attachmentId)+'?u='+encodeURIComponent(unit);
const publicStatus=row=>row.status==='sending'?'uncertain':row.status;

// Only an exact current pending attachment of a reviewed pilot order is eligible.
function eligible(orderId,versionId) {
  const simulated=claraHomologationUnitSelected();
  const order=simulated&&claraHomologationAllowed()?db.prepare("SELECT * FROM orders WHERE id=? AND customer_origin='Homologação Clara' AND substr(client_request_id,1,6)='clara_'").get(orderId):null;
  const reviewed=simulated?(order?{order,numeroId:'simulated'}:null):reviewedPixOrder(orderId);
  if(!reviewed||!['recebido','preparo','aprovacao'].includes(reviewed.order.op_stage))return null;
  const attachment=db.prepare(`SELECT a.* FROM (${artworkTasks}) t JOIN artwork_versions v ON v.id=t.versionId
    JOIN order_attachments a ON a.id=v.attachment_id AND a.order_id=t.orderId
    WHERE t.orderId=? AND t.versionId=? AND t.status='pending' AND (a.order_line_id IS NULL OR a.order_line_id=t.lineId)`).get(orderId,versionId);
  // Deliberately limit first release to supported validated PNG previews.
  if(!attachment||attachment.mime!=='image/png'||attachment.size_bytes>10*1024*1024)return null;
  const dir=path.resolve(DATA_DIR,'media','orders',unidadeAtualId(),orderId), file=path.resolve(DATA_DIR,'media','orders',attachment.storage_relpath);
  try {
    if(path.dirname(file)!==dir||!fs.lstatSync(file).isFile())return null;
    const bytes=fs.readFileSync(file);
    if(bytes.length!==attachment.size_bytes||!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||crypto.createHash('sha256').update(bytes).digest('hex')!==attachment.sha256)return null;
    if(simulated&&simulatedArtworkDelivery(reviewed.order.contact_id,bytes,'eligibility')?.versionId!==versionId)return null;
    return {attachment,bytes,order:reviewed.order,numeroId:reviewed.numeroId};
  }catch{return null;}
}
export function artworkDeliveryStatus(orderId,versionId){
  const previous=read(versionId);
  if(previous)return previous.order_id===orderId?publicStatus(previous):'unavailable';
  return eligible(orderId,versionId)?'ready':'unavailable';
}
export async function deliverArtworkForReview(orderId,versionId,{actorId,actorSessionId,verifiedBinding,send}){
  const unit=unidadeAtualId(),authority=receptionAuthority(actorId,actorSessionId,unit);
  if(!authority||receptionEmergencyStopped())return {status:'blocked'};
  const previous=read(versionId);
  if(previous)return {status:previous.order_id===orderId?publicStatus(previous):'unavailable'};
  const initial=eligible(orderId,versionId);
  if(!initial)return {status:'unavailable'};
  const {order,numeroId,attachment,bytes}=initial,contact=db.prepare('SELECT * FROM contacts WHERE id=?').get(order.contact_id);
  if(claraHomologationUnitSelected()){
    const delivery=contact&&simulatedArtworkDelivery(contact.id,bytes,actorId);
    if(!delivery||delivery.versionId!==versionId)return {status:'blocked',simulated:true};
    const mid=uid('msg'),now=new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try{
      if(read(versionId)){db.exec('ROLLBACK');return {status:'blocked',simulated:true};}
      db.prepare("INSERT INTO clara_artwork_deliveries VALUES (?,?,?,?,?,?,?,?,?,?,'sent',NULL,?)").run(versionId,orderId,attachment.id,attachment.sha256,contact.id,unit,numeroId,'simulated',actorId,mid,now);
      db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'human','Arte',?,?,?)").run(mid,contact.id,'Segue a arte para aprovação.',JSON.stringify({simulated:true,imageUrl:artworkImageUrl(orderId,attachment.id,unit),claraArtworkReviewDelivery:delivery}),now);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    return {status:'sent',simulated:true};
  }
  const binding=contact&&verifiedBinding(contact.id,numeroId);
  if(!binding||contact.wa_numero_id!==numeroId||contact.transferido_para||operationalGuardrailBlock(contact))return {status:'blocked'};
  const current=()=>{
    const next=eligible(orderId,versionId),c=db.prepare('SELECT * FROM contacts WHERE id=?').get(contact.id);
    return Boolean(!receptionEmergencyStopped()&&unidadeAtualId()===unit&&receptionAuthority(actorId,actorSessionId,unit)===authority&&next?.attachment.id===attachment.id&&next.attachment.sha256===attachment.sha256&&next.numeroId===numeroId&&c?.phone===contact.phone&&c.wa_numero_id===numeroId&&!c.transferido_para&&verifiedBinding(contact.id,numeroId)===binding&&!operationalGuardrailBlock(c));
  };
  const messageId=uid('msg'),now=new Date().toISOString(),text='Segue a arte para aprovação. Confira e nos informe se está tudo certo ou se prefere algum ajuste.';
  db.exec('BEGIN IMMEDIATE');
  try{
    if(!current()||read(versionId)){db.exec('ROLLBACK');return {status:'blocked'};}
    db.prepare("INSERT INTO clara_artwork_deliveries VALUES (?,?,?,?,?,?,?,?,?,?,'sending',NULL,?)").run(versionId,orderId,attachment.id,attachment.sha256,contact.id,unit,numeroId,binding,actorId,messageId,now);
    db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'human','Arte',?,?,?)").run(messageId,contact.id,text,JSON.stringify({claraArtworkDelivery:true,versionId,numeroId,orderId,sent:false,imageUrl:artworkImageUrl(orderId,attachment.id,unit)}),now);
    if(!(Date.parse(contact.ai_paused_until)>Date.now()))pauseAutomation(contact.id);
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  const stillAuthorized=()=>read(versionId)?.status==='sending'&&current();
  let result;
  try{result=await sendSafely((body,options)=>send({phone:contact.phone,numeroId,text:body,image:bytes,receptionCheck:options?.receptionCheck}),text,contact,{ai:false,messageId,numeroId,reception:{current:stillAuthorized}});}catch{result={sent:false,ambiguous:true};}
  const confirmed=result?.sent===true&&typeof result.waId==='string'&&Boolean(result.waId)&&!result.ambiguous&&!db.prepare('SELECT 1 FROM clara_artwork_deliveries WHERE wa_id=?').get(result.waId);
  const status=confirmed&&stillAuthorized()?'sent':result?.blockedBy&&!confirmed?'blocked':'uncertain';
  recordSendResult(messageId,confirmed?result:{...result,sent:false,ambiguous:status==='uncertain'});
  db.prepare("UPDATE clara_artwork_deliveries SET status=?,wa_id=? WHERE version_id=? AND status='sending'").run(status,confirmed?result.waId:null,versionId);
  return {status};
}

// Inbound observation consumes only provider-confirmed deliveries, not upload metadata.
export function realArtworkDeliveryForFeedback(contactId,numeroId,route,verifyBinding){
  if(!numeroId||!route||typeof verifyBinding!=='function'||receptionEmergencyStopped()||claraHomologationUnitSelected())return null;
  const binding=receptionBinding(route);
  if(!binding||verifyBinding(contactId)!==binding)return null;
  const row=db.prepare(`SELECT d.* FROM clara_artwork_deliveries d JOIN messages m ON m.id=d.message_id
    WHERE d.contact_id=? AND d.unit_id=? AND d.numero_id=? AND d.route_binding=? AND d.status='sent' AND d.wa_id IS NOT NULL
      AND m.sender='human' AND m.contact_id=d.contact_id AND json_extract(m.meta_json,'$.sent')=1 AND json_extract(m.meta_json,'$.waId')=d.wa_id
    ORDER BY m.rowid DESC LIMIT 1`).get(contactId,unidadeAtualId(),numeroId,binding);
  if(!row)return null;
  const valid=eligible(row.order_id,row.version_id);
  if(!valid||valid.attachment.id!==row.attachment_id||valid.attachment.sha256!==row.sha256||valid.numeroId!==numeroId)return null;
  return {deliveryMessageId:row.message_id,versionId:row.version_id,orderId:row.order_id,attachmentId:row.attachment_id,sha256:row.sha256,operatorId:row.actor_id,numeroId,simulated:false};
}