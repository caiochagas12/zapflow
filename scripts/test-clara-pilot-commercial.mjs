import assert from 'node:assert/strict';
if(process.env.NODE_ENV!=='test'||process.env.ZAPFLOW_TEST_MEMORY!=='1')throw new Error('isolated test only');
process.env.ZAPFLOW_SEED_EXAMPLES='0';
const {db,setSettingDaUnidade}=await import('../server/db.mjs');
const {handleInboundMessage,resumeAutomation}=await import('../server/inbound.mjs');
const {criarNumero,editarNumero}=await import('../server/wa-numeros.mjs');
const {criarNegociacao}=await import('../server/negociacoes.mjs');
await import('../server/cliente-no-loop.mjs');
setSettingDaUnidade('auto_reply_rules',{enabled:false,aiFallback:false});
let seq=0;
for(const [mode,phone] of [['assisted','556600004000'],['order_review','556600004001'],[null,'556600004002']]){
  const numeroId=criarNumero({nome:'Fixture',cor:'#123456',provedor:'baileys'}).numero.id;
  if(mode) editarNumero(numeroId,{claraPilotMode:mode});
  let sent=0;
  const incoming=text=>handleInboundMessage({phone,numeroId,text,waId:'fixture-commercial-'+(++seq),send:async()=>{sent++;return {sent:true};}});
  await incoming('Ola');
  const contact=db.prepare('SELECT id FROM contacts WHERE phone=?').get(phone);
  const n=criarNegociacao({cliente_id:contact.id,tipo:'servico_extra',titulo:'Papelaria',valor_cents:90000,vencimento:'2027-02-10'});
  db.prepare("UPDATE negociacoes SET status='enviada',enviada_em=? WHERE id=?").run(new Date().toISOString(),n.id);
  const count=()=>db.prepare("SELECT COUNT(*) n FROM fin_entries WHERE contact_id=?").get(contact.id).n;
  const before=count(), previousSends=sent;
  await incoming('Aceito');
  const current=db.prepare('SELECT status FROM negociacoes WHERE id=?').get(n.id).status;
  if(mode){
    assert.equal(current,'enviada',mode+' must not commit legacy commercial acceptance');
    assert.equal(count(),before,mode+' must not create receivable');
    assert.equal(sent,previousSends,mode+' must hand off silently');
    assert.ok(db.prepare("SELECT 1 FROM messages WHERE contact_id=? AND sender='note' AND json_extract(meta_json,'$.pilotCommercialReview')=1").get(contact.id));
    assert.equal(resumeAutomation(contact.id).scopeReviewBlocked,true);
  }else{
    assert.equal(current,'aceita','legacy acceptance still works');
    assert.equal(count(),before+1);
    assert.equal(sent,previousSends+1);
  }
}
console.log('PASS pilot commercial negotiation remains unchanged, silent review; legacy acceptance preserved');
