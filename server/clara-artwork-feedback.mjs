import crypto from 'node:crypto';
import { db, uid } from './db.mjs';
import { artworkTasks, approvedClaraArtwork } from './order-assets.mjs';
import { claraHomologationAllowed } from './clara-order-runtime.mjs';
import { receptionEmergencyStopped } from './clara-pilot.mjs';

// This is evidence of simulated operator delivery, never an artwork approval.
function currentPendingVersions(contactId) {
  return db.prepare(`SELECT t.orderId,t.versionId,a.id attachmentId,a.sha256
    FROM (${artworkTasks}) t JOIN orders o ON o.id=t.orderId
    JOIN artwork_versions v ON v.id=t.versionId
    JOIN order_attachments a ON a.id=v.attachment_id AND a.order_id=o.id
    WHERE o.contact_id=? AND substr(o.client_request_id,1,6)='clara_'
    AND o.op_stage IN ('recebido','preparo','aprovacao') AND t.status='pending'
    AND (a.order_line_id IS NULL OR a.order_line_id=t.lineId)
    AND EXISTS (SELECT 1 FROM messages m WHERE m.contact_id=o.contact_id AND m.sender='note'
      AND json_extract(m.meta_json,'$.claraOrderReview.homologation')=1
      AND json_extract(m.meta_json,'$.claraOrderDecision.action')='approve'
      AND json_extract(m.meta_json,'$.claraOrderDecision.orderId')=o.id)`).all(contactId);
}
export function simulatedArtworkDelivery(contactId,bytes,operatorId) {
  if (!operatorId || !claraHomologationAllowed() || receptionEmergencyStopped()) return null;
  const sha256=crypto.createHash('sha256').update(bytes).digest('hex');
  const matches=currentPendingVersions(contactId).filter(v=>v.sha256===sha256);
  if(matches.length!==1)return null;
  return {...matches[0],operatorId,simulated:true};
}

export function classifyArtworkFeedback(value) {
  const text=String(value||'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();
  if (/\b(?:nao gostei|nao aprovei|nao aprovado|nao esta (?:bom|boa|certo|certa|aprovad[oa])|nao pode|troca[re]?|muda[re]?|alter(?:a|ar|e|acao)|ajust(?:a|ar|e)|corrig(?:e|ir)|refaz(?:er)?|reprovad[oa]|reprovei|prefiro)\b/.test(text))return 'negative';
  if (/\?|\b(?:mas|porem|talvez|acho|se|quase|nao|duvida)\b/.test(text))return 'ambiguous';
  const normalized=text.replace(/[.!]+$/,'').trim();
  if (/^(?:(?:gostei|amei|ficou (?:otim[oa]|perfeit[oa]|lind[oa])|esta (?:aprovad[oa]|perfeit[oa]))(?:,? (?:pode (?:fazer|produzir) assim|esta aprovad[oa]))?|pode (?:fazer|produzir) assim|aprovad[oa]|aprovo|sim,? esta aprovad[oa])$/.test(normalized))return 'positive';
  return 'ambiguous';
}

export function observeSimulatedArtworkFeedback(contactId,messageId,text) {
  if (!claraHomologationAllowed())return false;
  // A newer operator image without an exact binding invalidates the older one.
  const delivery=db.prepare(`SELECT id,meta_json FROM messages WHERE contact_id=? AND sender='human'
    AND json_extract(meta_json,'$.imageUrl') IS NOT NULL ORDER BY rowid DESC LIMIT 1`).get(contactId);
  const binding=JSON.parse(delivery?.meta_json||'{}').claraArtworkReviewDelivery;
  if(!binding?.simulated)return false;
  if(receptionEmergencyStopped())return true;
  const source=db.prepare(`SELECT 1 FROM messages WHERE id=? AND contact_id=? AND sender='client'
    AND json_extract(meta_json,'$.claraHomologation')=1 AND json_extract(meta_json,'$.simulated')=1`).get(messageId,contactId);
  if(!source)return true;
  // An unresolved security review is never treated as an approval cue.
  if(db.prepare(`SELECT 1 FROM messages WHERE contact_id=? AND rowid>(SELECT rowid FROM messages WHERE id=?)
    AND (json_extract(meta_json,'$.scopeReview')=1 OR json_extract(meta_json,'$.securityBlocked')=1 OR json_extract(meta_json,'$.claraCancellationReview')=1) LIMIT 1`).get(contactId,delivery.id))return true;
  const current=currentPendingVersions(contactId).filter(v=>v.versionId===binding.versionId&&v.orderId===binding.orderId&&v.attachmentId===binding.attachmentId&&v.sha256===binding.sha256);
  if(current.length!==1)return !approvedClaraArtwork(binding.orderId);
  if(db.prepare(`SELECT 1 FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraArtworkFeedback.feedbackMessageId')=? LIMIT 1`).get(contactId,messageId))return true;
  return recordArtworkFeedback(contactId,messageId,text,{...binding,deliveryMessageId:delivery.id});
}

export function recordArtworkFeedback(contactId,messageId,text,binding){
  const {deliveryMessageId}=binding;
  if(db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.claraArtworkFeedback.feedbackMessageId')=? LIMIT 1").get(contactId,messageId))return true;
  const classification=classifyArtworkFeedback(text);
  const note={positive:'Cliente sinalizou aprovação da arte. Confira e confirme manualmente a versão vigente.',negative:'Cliente solicitou ajuste ou recusou a arte. A equipe deve revisar e enviar uma nova versão.',ambiguous:'Retorno sobre a arte não conclusivo. A equipe deve conferir com o cliente.'}[classification];
  db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'note','Clara',?,?,?)")
    .run(uid('msg'),contactId,note,JSON.stringify({internal:true,claraArtworkFeedback:{...binding,deliveryMessageId,feedbackMessageId:messageId,classification}}),new Date().toISOString());
  return true;
}