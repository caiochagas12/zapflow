import { db } from './db.mjs';
import { registerEntryPayment } from './finance-v3.mjs';
import {stageReviewedClaraPaidNotice,scheduleReviewedClaraPaidNotice} from './clara-paid-queue.mjs';
import { recordReviewedClaraProductionNotice, recordClaraSignalReceivedNotice, authorizedOperatorPixReceipt } from './clara-production-notice.mjs';

export function registerOperatorPayment(entryId, details, sessionActor = null, actorSessionId = null) {
  db.exec('SAVEPOINT operator_payment');
  try {
    let customerNotice=null;
    const result=registerEntryPayment(entryId,details);
    const explicitAmount=details.amount_cents!==undefined ? Number(details.amount_cents) : Number(details.amount)*100;
    if (sessionActor && details.actor===sessionActor && details.method==='pix' && Number.isFinite(explicitAmount) && explicitAmount>0 && result.entry.origin_type==='order' && result.entry.order_id) {
      const p=db.prepare("SELECT id FROM fin_entry_payments WHERE entry_id=? ORDER BY rowid DESC LIMIT 1").get(entryId);
      if (p && authorizedOperatorPixReceipt(result.entry,p.id,sessionActor)) {
        customerNotice=stageReviewedClaraPaidNotice(result.entry.order_id,sessionActor);
        recordClaraSignalReceivedNotice(result.entry.order_id);
        recordReviewedClaraProductionNotice(result.entry.order_id);
      }
    }
    db.exec('RELEASE operator_payment');
    if(customerNotice)scheduleReviewedClaraPaidNotice(result.entry.order_id,sessionActor,actorSessionId);
    return result;
  } catch(error) {
    db.exec('ROLLBACK TO operator_payment');
    db.exec('RELEASE operator_payment');
    throw error;
  }
}