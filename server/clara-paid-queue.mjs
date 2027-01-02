import {db,uid,unidadeAtualId,naUnidade,getSettingDaUnidade} from './db.mjs';
import {redeDb,podeAbrirUnidade} from './rede.mjs';
import {permissoesNaUnidade,pode} from './permissoes.mjs';
import {claraHomologationAllowed,claraHomologationUnitSelected} from './clara-order-runtime.mjs';
import {reviewedPixOrder,reviewedClaraPixSignalState} from './clara-production-notice.mjs';
import {claraSignalConfirmed} from './clara-pix-homologation.mjs';
import {approvedClaraArtwork} from './order-assets.mjs';
import {assertProductionAuthorized} from './order-financial-workflow.mjs';
import {moveKanbanCard} from './kanban.mjs';
import {productionSummary} from './production-workflow.mjs';
import {receptionAuthority} from './clara-pilot-authority.mjs';
import {receptionEmergencyStopped,claraPilotMode,numberAutomationAllowed,privatePaidNoticeAuthority} from './clara-pilot.mjs';
import {operationalGuardrailBlock} from './operational-guardrails.mjs';
import {readGuardrailConfiguration} from './guardrail-config.mjs';
import {sendSafely,recordSendResult} from './inbound.mjs';
import {deferBackground} from './shutdown.mjs';

const early=['recebido','preparo','aprovacao','fila_producao'];
const money=cents=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents/100);
const orderFor=id=>db.prepare('SELECT * FROM orders WHERE id=?').get(id);

// The caller already persisted the receipt. Never roll it back solely because
// a production transition is blocked; rollback only the attempted queue move.
export function queueClaraPaidOrder(orderId,actor,{simulated=false}={}){
  const order=orderFor(orderId);
  const operator=actor&&redeDb.prepare('SELECT id,ativo,dono FROM auth_users WHERE id=?').get(actor);
  if(!operator||operator.ativo!==1||!podeAbrirUnidade(operator,unidadeAtualId())||!pode(permissoesNaUnidade(actor,unidadeAtualId()),'funil','editar'))return false;
  if(!order||!early.includes(order.op_stage)||!actor||!approvedClaraArtwork(orderId))return false;
  if(simulated){
    if(!claraHomologationAllowed()||order.customer_origin!=='Homologação Clara'||claraSignalConfirmed(orderId)!==true)return false;
    const intent=db.prepare("SELECT billing_type,provider FROM clara_pix_intents WHERE order_id=?").get(orderId);
    if(intent?.billing_type!=='PIX'||intent.provider!=='simulated')return false;
  }else if(claraHomologationUnitSelected()||reviewedClaraPixSignalState(orderId)!==true)return false;
  const production=productionSummary(orderId);
  if(production.blockers.length||production.mode!=='order'||production.complete||production.remaining_qty!==production.total_qty)return false;
  try { assertProductionAuthorized(orderId,'em_producao'); } catch { return false; }
  if(order.op_stage==='fila_producao')return production.order_stage==='fila_producao';
  db.exec('SAVEPOINT clara_paid_queue');
  try {
    moveKanbanCard({board:'operational',entityId:orderId,toStage:'fila_producao',actor,note:'Sinal conciliado e arte vigente aprovada.',expectedVersion:order.aggregate_version,skipTransaction:true});
    if(orderFor(orderId)?.op_stage!=='fila_producao'||productionSummary(orderId).order_stage!=='fila_producao')throw new Error('Fila não persistida');
    db.exec('RELEASE clara_paid_queue');
    return true;
  }catch{
    db.exec('ROLLBACK TO clara_paid_queue');db.exec('RELEASE clara_paid_queue');
    return false;
  }
}

const findMessage=orderId=>db.prepare("SELECT id,contact_id,body,meta_json FROM messages WHERE json_extract(meta_json,'$.claraCustomerPaidNotice')=1 AND json_extract(meta_json,'$.orderId')=? ORDER BY rowid LIMIT 1").get(orderId);

// Scoped operation staged once in the same savepoint as the operator receipt.
// A pending row is not an external send. It stays pending across restart.
export function stageReviewedClaraPaidNotice(orderId,actor) {
  const state=reviewedPixOrder(orderId);
  if(!state||reviewedClaraPixSignalState(orderId)!==true||!early.includes(state.order.op_stage))return null;
  const prior=findMessage(orderId);
  if(prior)return null;
  const queued=queueClaraPaidOrder(orderId,actor);
  const body='Sinal Pix de '+money(state.deposit)+' confirmado.'+(queued?' Seu pedido está na fila de produção.':' O pedido aguarda liberação pela equipe.');
  const id=uid('msg');
  db.prepare("INSERT INTO messages(id,contact_id,sender,agent_name,body,meta_json,created_at) VALUES (?,?,'ai','Clara',?,?,?)")
    .run(id,state.order.contact_id,body,JSON.stringify({claraCustomerPaidNotice:true,orderId,numeroId:state.numeroId,operatorId:actor,status:'pending',queued,sent:false}),new Date().toISOString());
  return id;
}

export async function deliverReviewedClaraPaidNotice(orderId,{actorId,actorSessionId,verifiedBinding,send}){
  const row=findMessage(orderId);
  if(!row)return {status:'unavailable'};
  const meta=JSON.parse(row.meta_json||'{}');
  if(meta.status!=='pending')return {status:meta.status==='sending'?'uncertain':meta.status};
  const unit=unidadeAtualId(),authority=receptionAuthority(actorId,actorSessionId,unit);
  if(!authority||meta.operatorId!==actorId||claraHomologationUnitSelected())return {status:'pending'};
  const contact=db.prepare('SELECT * FROM contacts WHERE id=?').get(row.contact_id);
  const binding=contact&&verifiedBinding(contact.id,meta.numeroId), guardSnapshot=JSON.stringify(readGuardrailConfiguration());
  if(!binding||!contact||contact.wa_numero_id!==meta.numeroId)return {status:'pending'};
  const summaryId=orderFor(orderId)?.client_request_id?.slice('clara_'.length);
  const summary=db.prepare("SELECT meta_json FROM messages WHERE id=? AND contact_id=? AND sender='ai'").get(summaryId||'',contact.id);
  const privateOrder=Boolean(JSON.parse(summary?.meta_json||'{}').claraQuote?.privateSessionId);
  const permittedLane=()=>{
    if(privateOrder)return privatePaidNoticeAuthority(contact.id,meta.numeroId,binding,actorId,actorSessionId);
    const rule=getSettingDaUnidade('auto_reply_rules',{});
    return claraPilotMode(meta.numeroId)==='order_review'&&numberAutomationAllowed(contact.id,meta.numeroId)&&rule?.enabled===true&&rule.aiFallback===true?'order_review':null;
  };
  const lane=permittedLane();
  if(!lane)return {status:'pending'};
  const current=(status)=>{
    const latest=findMessage(orderId),scope=reviewedPixOrder(orderId),c=db.prepare('SELECT * FROM contacts WHERE id=?').get(contact.id);
    if(!latest||latest.id!==row.id||latest.body!==row.body||JSON.parse(latest.meta_json).status!==status||!scope||scope.order.contact_id!==contact.id||scope.numeroId!==meta.numeroId||reviewedClaraPixSignalState(orderId)!==true||!early.includes(scope.order.op_stage))return false;
    const production=productionSummary(orderId);
    if(meta.queued&&(!approvedClaraArtwork(orderId)||scope.order.op_stage!=='fila_producao'||production.order_stage!=='fila_producao'||production.blockers.length))return false;
    if(!meta.queued&&scope.order.op_stage==='fila_producao')return false;
    return permittedLane()===lane&&JSON.stringify(readGuardrailConfiguration())===guardSnapshot&&unidadeAtualId()===unit&&receptionAuthority(actorId,actorSessionId,unit)===authority&&!receptionEmergencyStopped()&&c?.phone===contact.phone&&c?.wa_numero_id===meta.numeroId&&!(Date.parse(c.ai_paused_until)>Date.now())&&verifiedBinding(contact.id,meta.numeroId)===binding;
  };
  if(!current('pending')||operationalGuardrailBlock(contact))return {status:'pending'};
  if(db.prepare("UPDATE messages SET meta_json=json_set(meta_json,'$.status','sending') WHERE id=? AND json_extract(meta_json,'$.status')='pending'").run(row.id).changes!==1)return {status:'uncertain'};
  const result=await sendSafely((body,options)=>send({phone:contact.phone,numeroId:meta.numeroId,text:body,receptionCheck:options?.receptionCheck}),row.body,contact,{ai:false,messageId:row.id,numeroId:meta.numeroId,reception:{current:()=>current('sending')}});
  const confirmed=result?.sent===true&&typeof result.waId==='string'&&Boolean(result.waId)&&!result.ambiguous;
  const receipt=confirmed?result:{...result,sent:false,ambiguous:!result?.blockedBy};
  recordSendResult(row.id,receipt);
  const status=confirmed?'sent':result?.blockedBy?'blocked':'uncertain';
  db.prepare("UPDATE messages SET meta_json=json_set(meta_json,'$.status',?) WHERE id=? AND json_extract(meta_json,'$.status')='sending'").run(status,row.id);
  return {status};
}

export function scheduleReviewedClaraPaidNotice(orderId,actorId,actorSessionId){
  if(!actorSessionId)return;
  const unit=unidadeAtualId();
  deferBackground(()=>naUnidade(unit,async()=>{
    const {verifiedOrderPaymentBinding,lerNumero,enviarTexto}=await import('./wa-numeros.mjs');
    return deliverReviewedClaraPaidNotice(orderId,{actorId,actorSessionId,verifiedBinding:verifiedOrderPaymentBinding,send:({phone,numeroId,text,receptionCheck})=>enviarTexto(lerNumero(numeroId),phone,text,{typing:false,receptionCheck})});
  }));
}
