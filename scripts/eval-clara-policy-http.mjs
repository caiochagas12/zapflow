import assert from 'node:assert/strict';
import fs from 'node:fs';
if(process.env.NODE_ENV!=='test'||process.env.ZAPFLOW_TEST_MEMORY!=='0'||!fs.existsSync('/.dockerenv')||!/^\/tmp\/clara-review-eval-[\w-]+$/.test(process.env.ZAPFLOW_DATA_DIR||''))throw new Error('isolated container only');
const {db,DATA_DIR}=await import('../server/db.mjs');
const {startTestServer}=await import('./lib/servidor-de-teste.mjs');
const orders=db.prepare('SELECT * FROM orders ORDER BY total_amount DESC').all();
assert.equal(orders.length,2);
const t=await startTestServer({env:{ZAPFLOW_TEST_MEMORY:'0',ZAPFLOW_DATA_DIR:DATA_DIR,ZAPFLOW_SEED_EXAMPLES:'0',NODE_OPTIONS:''}});
try{
  const call=async(route,method,body,status=200)=>{const result=await t.api(route,{method,body});assert.equal(result.status,status,result.text);return result.json;};
  const state=id=>db.prepare('SELECT op_stage FROM orders WHERE id=?').get(id).op_stage;
  const amount=id=>db.prepare("SELECT paid_cents FROM fin_entries WHERE origin_type='order' AND order_id=?").get(id).paid_cents;
  const move=(id,stage,status=200)=>call('/api/orders/'+id,'PATCH',{op_stage:stage},status);
  const pay=(id,cents)=>call('/api/orders/'+id+'/payment','POST',{amount_cents:cents,method:'pix'});
  const createArt=async id=>{
    const line=db.prepare('SELECT id FROM order_lines WHERE order_id=?').get(id);
    const attachment=db.prepare('SELECT id FROM order_attachments WHERE order_id=?').get(id);
    const r=await t.api('/api/orders/'+id+'/lines/'+line.id+'/artwork-versions',{method:'POST',body:{attachmentId:attachment.id}});
    assert.ok([200,201].includes(r.status),r.text);return r.json.artwork.id;
  };
  const approveArt=(id,version)=>call('/api/orders/'+id+'/artwork/'+version+'/review','POST',{action:'approved'});
  const [first,second]=orders;assert.equal(first.deposit_required_cents,13750);assert.equal(second.deposit_required_cents,2550);
  for(const o of orders){assert.equal(state(o.id),'recebido');assert.equal(amount(o.id),0);await move(o.id,'preparo');await move(o.id,'aprovacao');assert.equal(state(o.id),'aprovacao');}
  const firstArt=await createArt(first.id),secondArt=await createArt(second.id);
  await move(first.id,'fila_producao',409);assert.equal(state(first.id),'aprovacao');
  await approveArt(first.id,firstArt);await move(first.id,'fila_producao');
  await pay(first.id,13749);assert.equal(amount(first.id),13749);
  await move(first.id,'em_producao',409);assert.equal(state(first.id),'fila_producao');
  await pay(first.id,1);assert.equal(amount(first.id),13750);
  await move(first.id,'em_producao');assert.equal(state(first.id),'em_producao');
  console.log('PASS_HTTP_ART_FIRST pending art denied; 1 cent short denied; exact verified signal plus approved art allowed');
  await pay(second.id,2550);assert.equal(amount(second.id),2550);
  await move(second.id,'fila_producao',409);assert.equal(state(second.id),'aprovacao');
  await approveArt(second.id,secondArt);await move(second.id,'fila_producao');await move(second.id,'em_producao');assert.equal(state(second.id),'em_producao');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM fin_pix_charges').get().n,0);
  console.log('PASS_HTTP_SIGNAL_FIRST verified signal alone denied; art approval then allowed; no created order or bank charge');
}finally{t.stop();}
