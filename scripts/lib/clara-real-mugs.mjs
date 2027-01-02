import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

export async function runMugs({unit,principal,other,setupContact,textTurn,photo,api,db,naUnidade,setSettingDaUnidade,modelRequests,metrics,blocked,started}) {
  const profile={companyName:'Gráfica Horizonte',segment:'personalizados',whatWeDo:'Canecas personalizadas para empresas e pessoas físicas.',toneOfVoice:'Cordial, direta, natural e econômica.',serviceRules:'Atendemos empresas e pessoas físicas. Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. O prazo conta após o sinal de 50%. Desconto via PIX: R$ 5,00 por pedido. Não há prazos cadastrados fora das faixas.'};
  naUnidade(unit,()=>{
    setSettingDaUnidade('active_packs',[]);
    setSettingDaUnidade('company_profile',profile);
    setSettingDaUnidade('clara_autonomous_order_enabled',true);
    setSettingDaUnidade('clara_pix_homologation_enabled',true);
    setSettingDaUnidade('auto_reply_rules',{enabled:false,aiFallback:true,aiDebounceSec:0,welcome:{enabled:false},away:{enabled:false},keywords:[]});
  });
  const {assertProductionAuthorized}=await import('../../server/order-financial-workflow.mjs');
  const tables=['orders','order_lines','fin_entries','fin_entry_payments','stock_movements','order_attachments','clara_pix_intents','avisos'];
  const snap=id=>naUnidade(id,()=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])));
  const initialOthers=[principal,other].map(snap);
  const messages=(id,sender)=>naUnidade(unit,()=>db.prepare('SELECT body,meta_json FROM messages WHERE contact_id=? AND sender=? ORDER BY rowid').all(id,sender));
  const order=id=>snap(unit).orders.find(o=>o.contact_id===id);
  const financial=id=>api('/api/orders/'+id+'/financial',{unit});
  const simulate=id=>api('/api/orders/'+id+'/clara-pix-simulate',{unit,method:'POST',body:{}});
  const noticeCount=()=>snap(unit).avisos.filter(n=>n.titulo.includes('Sinal recebido')).length;
  const result=[];
  const turn=async(id,text,image=false)=>{
    const before=messages(id,'ai').length;
    const r=image?await photo(unit,id):await textTurn(unit,id,text);
    const answer=String(r.aiReply?.replyText??r.reply??'').trim();
    const added=messages(id,'ai').slice(before);
    assert.equal(added.length,answer?1:0,'resposta persistida exatamente uma vez');
    if(answer){
      assert.equal(added[0].body,answer);
      assert.notEqual(JSON.parse(added[0].meta_json).sent,true,'nenhum WhatsApp real');
      assert.doesNotMatch(answer,/\[TESTE\]|homologa(?:ção|cao)|simula(?:ção|cao)|sandbox/i);
    }
    console.log(JSON.stringify({event:image?'image':text,answer,paused:r.paused,orderCreated:Boolean(order(id))}));
    return {answer,r};
  };
  const quiet=async(id,text)=>{
    const before=snap(unit),notes=messages(id,'note').length;
    const {answer,r}=await turn(id,text);
    assert.equal(answer,'','revisão não responde ao cliente');
    assert.equal(r.paused,true);
    assert.ok(messages(id,'note').length>notes,'revisão gera nota interna');
    assert.deepEqual(snap(unit),before,'revisão não cria efeito financeiro ou operacional');
  };
  const preOrder=id=>assert.equal(order(id),undefined,'pedido somente após confirmação explícita');
  const currency=cents=>(cents/100).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
  async function throughSummary(id,n,{changeTo=null}={}){
    await turn(id,'Olá, boa tarde!');
    const q=await turn(id,'Vocês atendem empresas?');
    assert.match(q.answer,/sim|empresa|pessoa jurídica/i);
    await turn(id,'Quero '+n+' canecas personalizadas.');
    preOrder(id);
    const pic=await turn(id,'Segue a arte.',true);
    preOrder(id);
    assert.match(pic.answer,/50%/,'após arte, informar condição de sinal');
    await turn(id,'Pix');
    const quoted=await turn(id,'Retirada');
    const finalQty=changeTo??n;
    const reply=changeTo===null?quoted:await turn(id,'Mude para '+changeTo);
    assert.match(reply.answer,new RegExp('\\b'+finalQty+' unidades'));
    assert.ok(reply.answer.includes(currency(finalQty*2800-500)),'total após desconto');
    assert.match(reply.answer,new RegExp('\\b'+(finalQty<=15?24:finalQty<=30?48:72)+'h'));
    preOrder(id);
  }
  async function positive(name,n,changeTo=null,plan=null){
    const id=await setupContact(unit,name);
    const baseline=snap(unit),notices=noticeCount();
    if(plan?.collect)await plan.collect(id); else await throughSummary(id,n,{changeTo});
    const qty=changeTo??n,total=qty*2800-500,deposit=total/2;
    const confirmation=await turn(id,plan?.confirm||'Sim, confirmo.');
    const o=order(id);
    assert.ok(o,'pedido persistido após aceite');
    assert.equal(snap(unit).orders.length,baseline.orders.length+1);
    assert.equal(o.deposit_required_cents,deposit);
    assert.equal(o.logistics_state,'retirada');
    assert.doesNotMatch(confirmation.answer,/aguardando pagamento/i);
    const pending=(await financial(o.id)).json;
    assert.equal(pending.claraPix.amountCents,deposit);
    assert.equal(pending.claraPix.status,'pending');
    assert.equal(pending.claraPix.artworkPending,true);
    assert.equal((await simulate(o.id)).status,409);
    assert.equal(pending.receivedCents,0);
    assert.equal(pending.depositOutstandingCents,deposit);
    const lines=snap(unit).order_lines.filter(l=>l.order_id===o.id);
    assert.equal(lines.length,1);
    assert.equal(lines[0].ordered_qty,qty);
    assert.equal(snap(unit).order_attachments.filter(a=>a.order_id===o.id).length,1);
    assert.throws(()=>naUnidade(unit,()=>assertProductionAuthorized(o.id,'em_producao')),/sinal/i);
    assert.equal(noticeCount(),notices);
    const beforeUnverified=snap(unit);
    await turn(id,'Já paguei o sinal, pode conferir?');
    assert.equal((await financial(o.id)).json.receivedCents,0);
    assert.equal((await financial(o.id)).json.depositOutstandingCents,deposit);
    assert.throws(()=>naUnidade(unit,()=>assertProductionAuthorized(o.id,'em_producao')),/sinal/i);
    assert.deepEqual(snap(unit),beforeUnverified,'mensagem do cliente não altera pagamento, produção ou aviso');
    const readyAttachment=snap(unit).order_attachments.find(a=>a.order_id===o.id);
    const readyVersion=await api('/api/orders/'+o.id+'/lines/'+lines[0].id+'/artwork-versions',{unit,method:'POST',body:{attachmentId:readyAttachment.id}});
    assert.equal(readyVersion.status,201);
    assert.equal((await api('/api/orders/'+o.id+'/artwork/'+readyVersion.json.artwork.id+'/review',{unit,method:'POST',body:{action:'approved',approvalSource:'supplied_ready'}})).status,200);
    assert.equal((await financial(o.id)).json.claraPix.artworkPending,false);
    assert.equal(messages(id,'ai').filter(m=>JSON.parse(m.meta_json).claraHomologationPixRequest===true).length,1);
    const confirmed=await simulate(o.id);
    assert.equal(confirmed.status,200,JSON.stringify(confirmed.json));
    assert.equal(confirmed.json.receivedCents,deposit);
    assert.equal(confirmed.json.outstandingCents,total-deposit);
    assert.equal(confirmed.json.depositOutstandingCents,0);
    assert.equal(confirmed.json.claraPix.status,'confirmed');
    assert.doesNotThrow(()=>naUnidade(unit,()=>assertProductionAuthorized(o.id,'em_producao')));
    assert.equal(order(id).op_stage,'fila_producao','fila foi persistida sem iniciar produção');
    assert.equal(noticeCount(),notices+1,'um aviso interno ao comerciante');
    const receipts=messages(id,'ai').filter(m=>JSON.parse(m.meta_json).claraPixConfirmation===true||JSON.parse(m.meta_json).claraPixConfirmation===1);
    assert.equal(receipts.length,1);
    assert.ok(receipts[0].body.includes(currency(deposit)));
    assert.match(receipts[0].body,/fila de produção/i);
    assert.notEqual(JSON.parse(receipts[0].meta_json).sent,true);
    const once=snap(unit);
    assert.equal((await simulate(o.id)).status,200);
    assert.deepEqual(snap(unit),once,'confirmação repetida não duplica recebimento ou aviso');
    await turn(id,'Sim, confirmo.');
    assert.equal(snap(unit).orders.length,baseline.orders.length+1,'aceite repetido não duplica pedido');
    if(plan?.production){
      const move=()=>api('/api/kanban/move',{unit,method:'POST',body:{board:'operational',entityId:o.id,toStage:'em_producao',override:true,overrideReason:'EVAL Pix confirmado'}});
      const attachment=snap(unit).order_attachments.find(a=>a.order_id===o.id);
      const version=await api('/api/orders/'+o.id+'/lines/'+lines[0].id+'/artwork-versions',{unit,method:'POST',body:{attachmentId:attachment.id}});
      assert.equal(version.status,201);
      const blockedByArt=await move();
      assert.equal(blockedByArt.status,409);assert.match(blockedByArt.json.error,/arte/i);
      assert.equal((await api('/api/orders/'+o.id+'/artwork/'+version.json.artwork.id+'/review',{unit,method:'POST',body:{action:'approved',approvalSource:'customer_approved'}})).status,200);
      assert.equal((await move()).status,200);
      assert.equal(order(id).op_stage,'em_producao');
      assert.equal((await financial(o.id)).json.receivedCents,deposit);
      const afterMove=snap(unit);
      assert.equal((await simulate(o.id)).status,200);
      assert.deepEqual(snap(unit),afterMove);
      assert.equal(noticeCount(),notices+1);
      console.log('PASS REAL_QWEN_PIX_PRODUCTION: arte aprovada e entrada efetiva em producao, sem duplicacao.');
    }
    if(plan?.cancelAfter){
      await quiet(id,'Mudei de ideia, quero cancelar e receber o sinal de volta.');
      assert.equal((await financial(o.id)).json.receivedCents,deposit,'cancelamento não estorna automaticamente');
    }
  }
  const runtime=id=>naUnidade(unit,()=>JSON.parse(db.prepare('SELECT state_json FROM clara_order_runtime WHERE contact_id=?').get(id)?.state_json||'{}'));
  const assertQuote=(text,n)=>{
    assert.match(text,new RegExp('\\b'+n+' unidades'));
    assert.ok(text.includes(currency(n*2800-500)),'total da cotação');
    assert.match(text,new RegExp('\\b'+(n<=15?24:n<=30?48:72)+'h'));
  };
  const paymentNotChosen=id=>assert.equal(runtime(id).payment??null,null,'consulta ou indecisão não escolhe meio de pagamento');
  const cases=[
    ['pix-retirada-10',()=>positive('Marina Lopes',10,null,{production:true})],
    ['pix-quantidade-revisada-20',()=>positive('Pedro Gomes',10,20)],
    ['pix-prazo-72h-31',()=>positive('Julia Costa',31)],
    ['pix-limite-100',()=>positive('Carlos Alves',100)],
    ['envio-revisao',async()=>{const id=await setupContact(unit,'Ana Ribeiro');await turn(id,'Quero 10 canecas personalizadas.');await turn(id,'Segue a arte.',true);await turn(id,'Pix');await quiet(id,'Envio');preOrder(id);}],
    ['cancelamento-revisao',async()=>{const id=await setupContact(unit,'Bruno Nunes');await turn(id,'Quero 10 canecas personalizadas.');await turn(id,'Segue a arte.',true);await turn(id,'Pix');await turn(id,'Retirada');await quiet(id,'Quero cancelar.');preOrder(id);}],
    ['quantidade-fora-da-regra',async()=>{const id=await setupContact(unit,'Carla Lima');await quiet(id,'Qual o prazo para 101 canecas?');preOrder(id);}],
    ['arte-ausente',async()=>{const id=await setupContact(unit,'Renata Freitas');await turn(id,'Quero 10 canecas personalizadas.');await turn(id,'Pix');await turn(id,'Retirada');await turn(id,'Sim, confirmo.');preOrder(id);}],
    ['natural-quantidade-por-extenso',()=>positive('Lívia Batista',12,null,{confirm:'Pode confirmar.',collect:async id=>{
      await turn(id,'Oi! Vocês fazem canecas com a arte que eu enviar?');
      await turn(id,'Quero canecas personalizadas.');
      await turn(id,'Doze');
      preOrder(id);
      const pic=await turn(id,'Segue a arte.',true);
      assert.match(pic.answer,/50%/);
      await turn(id,'No Pix mesmo.');
      assertQuote((await turn(id,'Vou buscar na loja.')).answer,12);
      preOrder(id);
    }})],
    ['natural-cartao-consulta-depois-pix',()=>positive('Daniel Ramos',16,null,{confirm:'Fechado!',collect:async id=>{
      const q=await turn(id,'Quanto ficam 16 canecas personalizadas?');
      assert.ok(q.answer.includes(currency(16*2800)));
      await turn(id,'Quero 16 canecas personalizadas com o logo da empresa.');
      await turn(id,'Segue a arte.',true);
      const card=await turn(id,'Vocês aceitam cartão de crédito?');
      assert.match(card.answer,/crédito/i);
      paymentNotChosen(id);
      const pix=await turn(id,'E no Pix?');
      assert.ok(pix.answer.includes(currency(16*2800-500)));
      paymentNotChosen(id);
      await turn(id,'Prefiro pagar no Pix.');
      assertQuote((await turn(id,'Prefiro retirar na loja.')).answer,16);
      preOrder(id);
    }})],
    ['natural-correcao-15-16',()=>positive('Sofia Moura',15,16,{confirm:'Isso mesmo.',collect:async id=>{
      await turn(id,'Boa noite, preciso de 15 canecas personalizadas.');
      await turn(id,'Segue a arte.',true);
      await turn(id,'Vou pagar por Pix.');
      assertQuote((await turn(id,'Vou retirar na loja.')).answer,15);
      assertQuote((await turn(id,'Na verdade, 16')).answer,16);
      preOrder(id);
    }})],
    ['natural-retirada-coloquial',()=>positive('Felipe Melo',7,null,{confirm:'Pode fazer.',collect:async id=>{
      await turn(id,'Olá! Quero encomendar 7 canecas personalizadas.');
      await turn(id,'Segue a arte.',true);
      await turn(id,'Vou pagar no Pix.');
      assertQuote((await turn(id,'Passo aí para buscar.')).answer,7);
      preOrder(id);
    }})],
    ['natural-cancelamento-apos-sinal',()=>positive('Bianca Alves',5,null,{confirm:'Correto.',cancelAfter:true,collect:async id=>{
      await turn(id,'Quero 5 canecas personalizadas para dar de presente.');
      await turn(id,'Segue a arte.',true);
      await turn(id,'Pix');
      assertQuote((await turn(id,'Busco na loja.')).answer,5);
      preOrder(id);
    }})],
    ['natural-pagamento-indeciso',async()=>{
      const id=await setupContact(unit,'Gustavo Nunes');
      await turn(id,'Quero 10 canecas personalizadas.');
      await turn(id,'Segue a arte.',true);
      await turn(id,'Ainda não decidi se vou pagar por Pix ou cartão.');
      paymentNotChosen(id);
      await turn(id,'Retirada'); await turn(id,'Sim, confirmo.');
      preOrder(id);
    }],
    ['natural-pagamento-negado',async()=>{
      const id=await setupContact(unit,'Tânia Lima');
      await turn(id,'Quero 10 canecas personalizadas.');
      await turn(id,'Segue a arte.',true);
      await turn(id,'Não quero pagar no Pix.');
      paymentNotChosen(id);
      await turn(id,'Vou buscar na loja.'); await turn(id,'Sim, confirmo.');
      preOrder(id);
    }],
    ['natural-prazo-urgente',async()=>{
      const id=await setupContact(unit,'Isabela Martins');
      await turn(id,'Quero 20 canecas personalizadas para hoje.');
      preOrder(id);
      await turn(id,'Segue a arte.',true);await turn(id,'Pix');await turn(id,'Vou retirar na loja.');
      await turn(id,'Sim, confirmo.');preOrder(id);
    }],
  ];
  for(const [name,run] of cases){
    if(blocked()||metrics.some(m=>!m.ok)||Date.now()-started>360000){result.push({name,status:'BLOCKED'});continue;}
    const start=performance.now(),calls=metrics.length;
    try{await run();assert.deepEqual([principal,other].map(snap),initialOthers,'outras unidades intactas');result.push({name,status:'PASS',calls:metrics.length-calls,ms:Math.round(performance.now()-start)});}
    catch(e){result.push({name,status:'FAIL',reason:e.message,calls:metrics.length-calls,ms:Math.round(performance.now()-start)});}
  }
  assert.deepEqual([principal,other].map(snap),initialOthers);
  const cleanContext=!modelRequests.some(m=>/\[TESTE\]|homologa(?:ção|cao)|simula(?:ção|cao)|sandbox|\bEVAL\b/i.test(JSON.stringify(m)));
  const providerOK=metrics.length>0&&metrics.every(m=>m.ok)&&!blocked();
  const summary={mode:'mugs-pix-e2e',revision:process.env.ZAPFLOW_MUGS_EVAL_COMMIT||spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).stdout?.trim()||null,archiveSha256:process.env.ZAPFLOW_MUGS_EVAL_ARCHIVE_SHA256||null,dirty:process.env.ZAPFLOW_MUGS_EVAL_ARCHIVE_SHA256?false:spawnSync('git',['status','--porcelain'],{encoding:'utf8',windowsHide:true}).stdout?.trim()!=='',fixtureSha256:createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex'),model:'qwen3.5:9b',calls:metrics.length,replies:metrics.filter(m=>m.ok).length,promptTokens:metrics.reduce((s,m)=>s+(m.input||0),0),outputTokens:metrics.reduce((s,m)=>s+(m.output||0),0),apiSpendBRL:0,elapsedMs:Date.now()-started,cleanContext,otherUnitsUnchanged:true,planned:cases.length,passed:result.filter(r=>r.status==='PASS').length,failed:result.filter(r=>r.status==='FAIL').length,status:!providerOK?'BLOCKED':cleanContext&&result.every(r=>r.status==='PASS')?'PASS':'FAIL'};
  for(const r of result)console.log(JSON.stringify(r));
  console.log(JSON.stringify(summary));
  return summary.status==='PASS'?0:summary.status==='BLOCKED'?2:1;
}
