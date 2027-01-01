import {db,getSettingDaUnidade} from './db.mjs';
import {reviewedPixOrder} from './clara-production-notice.mjs';
import {normalizePixKey} from './pix.mjs';
import {approvedClaraArtwork} from './order-assets.mjs';

// No bank/provider call, payment confirmation, or send. Only an explicit unit Pix
// destination and the reviewed order ledger can supply a customer-facing draft.
export function buildReviewedClaraPixRequest(orderId) {
  const state=reviewedPixOrder(orderId);
  if(!state||!['recebido','preparo','aprovacao'].includes(state.order.op_stage))return null;
  const approval=approvedClaraArtwork(orderId);
  if(!approval)return null;
  const {order,deposit,total}=state;
  const entry=db.prepare("SELECT * FROM fin_entries WHERE origin_type='order' AND origin_ref_id=? AND order_id=?").get(orderId,orderId);
  if(!entry||entry.currency!=='BRL'||!['pending','overdue'].includes(entry.status)||entry.paid_cents!==0||entry.refunded_cents!==0||entry.amount_cents-entry.discount_cents!==total)return null;
  if(db.prepare('SELECT 1 FROM fin_entry_payments WHERE entry_id=?').get(entry.id)||db.prepare('SELECT 1 FROM fin_pix_charges WHERE order_id=? OR entry_id=?').get(orderId,entry.id))return null;
  const cfg=getSettingDaUnidade('pix_config',null);
  const raw=typeof cfg?.key==='string'?cfg.key.trim():'';
  const merchant=typeof cfg?.merchantName==='string'?cfg.merchantName.trim():'';
  if(!raw||raw.length>77||/[^\x20-\x7e]/.test(raw)||!merchant||merchant.length>100||/[\r\n\x00-\x1f]/.test(merchant))return null;
  if(!(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)||/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)||/^[+\d().\s-]+$/.test(raw)))return null;
  const key=normalizePixKey(raw);
  if(!(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key)||/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)||/^(?:\d{11}|\d{14}|\+55\d{10,11})$/.test(key)))return null;
  const city=String(cfg?.city||'').trim();
  if(!city||city.length>100||/[\r\n\x00-\x1f]/.test(city))return null;
  const amount=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(deposit/100);
  return {orderId:order.id,amountCents:deposit,key,merchantName:merchant,city,approval,text:'Pedido registrado! Para iniciar, o sinal é de '+amount+'.\nChave Pix: '+key+'\nFavorecido cadastrado: '+merchant+'.\nConfira o favorecido no seu aplicativo bancário antes de pagar.'};
}