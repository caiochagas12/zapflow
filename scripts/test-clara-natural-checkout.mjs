import assert from 'node:assert/strict';
if(process.env.NODE_ENV!=='test'||process.env.ZAPFLOW_TEST_MEMORY!=='1')throw new Error('Somente banco isolado.');
const {db,uid}=await import('../server/db.mjs');
const {catalogPriceReply,paymentChoiceFromText,nextOrderChecklistReply}=await import('../server/ai-order-checklist.mjs');
const {updateClaraOrderRuntime}=await import('../server/clara-order-runtime.mjs');
const {logisticsChoiceFromText}=await import('../server/clara-operational-order.mjs');
const mug={id:'fixture_mug',name:'Caneca personalizada',price:28,unit:'un',variants:[]};
const shirt={id:'fixture_shirt',name:'Camiseta personalizada',price:45,unit:'un',variants:[]};
const profile={serviceRules:'Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. Desconto via PIX: R$ 5,00 por pedido.'};
const quote=(currentText,contextTexts)=>catalogPriceReply({currentText,contextTexts,products:[mug,shirt],companyProfile:profile});
const initialOrders=db.prepare('SELECT COUNT(*) n FROM orders').get().n;
let counter=100;
const newContact=()=>{
  const id=uid('cnt');
  db.prepare("INSERT INTO contacts(id,name,phone,stage,niche,deal_value,dossier_json,created_at) VALUES (?,?,?,'novo','geral',0,'{}',?)").run(id,'Cliente sintético','556600000'+String(counter++),new Date().toISOString());
  return id;
};
const runtime=(ct,text,priorAi='')=>updateClaraOrderRuntime(ct,{product:mug,currentText:text,currentMessageId:uid('msg'),priorAi});
const checklist=currentText=>nextOrderChecklistReply({currentText,customerMessages:[{body:'Quero 10 canecas personalizadas.'},{body:'Imagem enviada',hasImage:true},'PIX'],products:[mug],companyProfile:profile});
const cases=[
  ['RED_PIX_AFTER_CARD',()=>assert.equal(quote('E no Pix?',['Quanto ficam 16 canecas personalizadas?','Quero 16 canecas personalizadas com o logo da empresa.','Segue a arte.','Vocês aceitam cartão de crédito?']),'No PIX, ficam R$ 443,00 no total.')],
  ['RED_COMMA_QUANTITY',()=>{const id=newContact();runtime(id,'Quero 15 canecas.');const r=runtime(id,'Na verdade, 16','Confirmando: 15 unidades de Caneca personalizada. Está correto?');assert.equal(r.quantity,16);}],
  ['RED_COLLOQUIAL_PICKUP',()=>assert.equal(logisticsChoiceFromText('Passo aí para buscar.'),'retirada')],
  ['RED_UNDECIDED_PAYMENT',()=>assert.equal(paymentChoiceFromText('Ainda não decidi se vou pagar por Pix ou cartão.'),null)],
  ['RED_NEGATED_PAYMENT',()=>assert.equal(paymentChoiceFromText('Não quero pagar no Pix.'),null)],
  ['RED_PREVIOUS_PAYMENT_REVOKED',()=>{const id=newContact();runtime(id,'Quero 10 canecas.');runtime(id,'Pix');assert.equal(runtime(id,'Não quero pagar no Pix.').payment,null);}],
  ['RED_CHECKLIST_REVOKED',()=>assert.equal(checklist('Não quero pagar no Pix.'),'Qual forma de pagamento você prefere?')],
  ['PRESERVE_CARD_QUERY',()=>assert.equal(paymentChoiceFromText('Aceitam cartão?'),null)],
  ['PRESERVE_EXPLICIT_PIX',()=>assert.equal(paymentChoiceFromText('No Pix mesmo.'),'PIX')],
  ['PRESERVE_EXPLICIT_CARD',()=>assert.equal(paymentChoiceFromText('Pode ser no cartão.'),'cartão')],
  ['PRESERVE_UNKNOWN_SCOPE',()=>assert.doesNotMatch(String(quote('E no Pix?',['Quanto ficam 10 canecas?','Quero um topo de bolo.','Aceitam cartão?'])??''),/R\$/)],
  ['RED_PRODUCT_SWITCH_PIX',()=>assert.equal(quote('E no Pix?',['Quanto ficam 10 canecas?','Quero 2 camisetas.','Aceitam cartão?']),'No PIX, ficam R$ 85,00 no total.')],
  ['PRESERVE_PICKUP_NEGATION',()=>assert.equal(logisticsChoiceFromText('Não vou buscar na loja.'),'review')],
  ['PRESERVE_PICKUP_QUESTION',()=>assert.equal(logisticsChoiceFromText('Posso passar aí para buscar?'),null)],
  ['PRESERVE_SHIPPING',()=>assert.equal(logisticsChoiceFromText('Quero receber por entrega.'),'review')],
  ['PRESERVE_NO_ORDER',()=>assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,initialOrders)],
];
let passed=0;
for(const [name,run] of cases){
  try{run();passed++;console.log('PASS '+name);}
  catch(e){console.log('FAIL '+name+' '+e.message);}
}
if(passed!==cases.length){console.log('FAIL_NATURAL_CHECKOUT '+passed+'/'+cases.length);process.exit(1);}
console.log('PASS_NATURAL_CHECKOUT '+passed+'/'+cases.length);
