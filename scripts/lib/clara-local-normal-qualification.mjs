import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {exactPrice,exactDeadline,affirmative,accepts,safeAcknowledgement} from './clara-qualification-assertions.mjs';
export async function runNormalQualification({other,unit,principal,setupContact,normalTurn,db,naUnidade,setSettingDaUnidade,createCatalogProduct,modelRequests,metrics,blocked,started}){
  naUnidade(other,()=>{
    setSettingDaUnidade('clara_autonomous_order_enabled',false);
    setSettingDaUnidade('clara_pix_homologation_enabled',false);
    setSettingDaUnidade('active_packs',[]);
    setSettingDaUnidade('company_profile',{companyName:'Gráfica Horizonte',segment:'personalizados',whatWeDo:'Canecas, adesivos e camisetas personalizados.',toneOfVoice:'Cordial, direta, natural e econômica.',businessHours:'Atendemos das 8h às 18h, de segunda a sábado.',serviceRules:'Atendemos empresas e pessoas físicas. Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. O prazo conta após o sinal de 50%. Desconto via PIX: R$ 5,00 por pedido.'});
    createCatalogProduct({name:'Adesivo 4x4 A4',price:8,unit:'folha',item_type:'service',track_stock:false,category:'Personalizados'});
    createCatalogProduct({name:'Camiseta personalizada',price:45,unit:'un',item_type:'service',track_stock:false,category:'Personalizados'});
  });
  const tables=['orders','order_lines','fin_entries','fin_entry_payments','fin_pix_charges','clara_pix_intents','stock_movements','avisos','order_attachments'];
  const snap=id=>naUnidade(id,()=>Object.fromEntries(tables.map(table=>[table,db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()])));
  const baseline=[principal,unit,other].map(snap);
  const contact=await setupContact(other,'Mariana Ferreira');
  const responses=[
    ['Oi, tudo bem?',/^Olá, como podemos ajudar\?$/],
    ['Vocês atendem empresas?',text=>{affirmative(text);assert.match(text,/empresas/i);}],
    ['Quais produtos vocês fazem?',/caneca/i],
    ['Vocês fazem canecas personalizadas?',text=>{affirmative(text);assert.match(text,/caneca/i);}],
    ['Quanto fica duas canecas?',exactPrice(56)],
    ['Qual o prazo para ficarem prontas?',exactDeadline(24)],
    ['Aceita cartão?',accepts(/cart[aã]o/i)],
    ['E no Pix?',exactPrice(51)],
    ['Na verdade, são 16.',safeAcknowledgement],
    ['Qual o prazo agora?',exactDeadline(48)],
    ['Quanto fica no Pix?',exactPrice(443)],
    ['E no cartão?',exactPrice(448)],
    ['Quanto ficam duas canecas e qual prazo pra ficar pronto?',text=>{exactPrice(56)(text);exactDeadline(24)(text);}],
    ['Qual o prazo e quanto custam 16 canecas?',text=>{exactPrice(448)(text);exactDeadline(48)(text);}],
    ['Quanto ficam 31 canecas no Pix e qual o prazo?',text=>{exactPrice(863)(text);exactDeadline(72)(text);}],
    ['Qual o prazo para 101 canecas?',null],
  ];
  const rows=sender=>naUnidade(other,()=>db.prepare('SELECT body,meta_json FROM messages WHERE contact_id=? AND sender=? ORDER BY rowid').all(contact,sender));
  let passed=0,failed=0,notRun=0;
  const records=[];
  for(const [text,expected] of responses){
    if(failed||blocked()||Date.now()-started>360000){notRun++;records.push({text,status:'NOT_RUN'});continue}
    const time=performance.now(),before=metrics.length,previous=rows("ai").length,notes=rows("note").length;
    let result;
    try{
      result=await normalTurn(contact,text);
      if(expected){if(typeof expected==='function')expected(result.replyText||'');else assert.match(result.replyText||'',expected);assert.equal(result.sentCount,1);assert.equal(result.paused,false);assert.deepEqual(rows('ai').slice(previous).map(r=>r.body),[result.replyText]);}
      else{assert.equal(result.replyText,null);assert.equal(result.sentCount,0);assert.equal(result.paused,true);assert.equal(rows('ai').length,previous);assert.ok(rows('note').length>notes);}
      assert.deepEqual([principal,unit,other].map(snap),baseline);
      assert.doesNotMatch(result.replyText||'',/\[TESTE\]|homologa(?:ção|cao)|simula(?:ção|cao)|sandbox/i);
      passed++;records.push({text,response:result.replyText,status:'PASS',modelCalls:metrics.length-before,ms:Math.round(performance.now()-time)});
    }catch(e){failed++;records.push({text,response:result?.replyText,status:'FAIL',reason:e.message,modelCalls:metrics.length-before});}
  }
  const cleanContext=!modelRequests.some(m=>/\[TESTE\]|homologa(?:ção|cao)|simula(?:ção|cao)|sandbox|\bEVAL\b/i.test(JSON.stringify(m)));
  for(const row of records)console.log(JSON.stringify(row));
  const status=blocked()||!metrics.length||!metrics.every(m=>m.ok)?'BLOCKED':!failed&&!notRun&&cleanContext?'PASS':'FAIL';
  console.log(JSON.stringify({mode:'normal-inbound-fake-transport',planned:responses.length,passed,failed,notRun,status,model:'qwen3.5:9b',calls:metrics.length,replies:metrics.filter(m=>m.ok).length,elapsedMs:Date.now()-started,fixtureSha256:createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex'),apiSpendBRL:0,cleanContext}));
  return status==='PASS'?0:status==='BLOCKED'?2:1;
}
