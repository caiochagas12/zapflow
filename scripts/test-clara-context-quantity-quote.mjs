import assert from 'node:assert/strict';
import {catalogPriceReply, quantityAfterProductAnchor} from '../server/ai-order-checklist.mjs';
const products=[{name:'Caneca personalizada',price:28,unit:'un'},{name:'Camiseta personalizada',price:45,unit:'un'}];
const companyProfile={serviceRules:'Desconto via PIX: R$ 5,00 por pedido.'};
const prior=['Olá, boa tarde!','Quanto fica duas canecas personalizadas?'];
const correction='Na verdade, quero três. Quanto fica?';
const price=(currentText,contextTexts=prior,items=products)=>catalogPriceReply({currentText,contextTexts,products:items,companyProfile});
const noPrice=(value)=>assert.doesNotMatch(String(value||''),/R\$\s*\d/);
const cases=[
 ['observed real preview failure',()=>assert.equal(price(correction),'Ficam R$ 84,00 no total.')],
 ['updated context repeated price',()=>assert.equal(price('Quanto fica?',[...prior,correction]),'Ficam R$ 84,00 no total.')],
 ['updated context Pix',()=>assert.equal(price('E no Pix?',[...prior,correction]),'No PIX, ficam R$ 79,00 no total.')],
 ['updated deadline quantity context',()=>assert.equal(quantityAfterProductAnchor(2,[correction]),3)],
 ['numeric correction',()=>assert.equal(price('Na verdade, quero 3. Quanto fica?'),'Ficam R$ 84,00 no total.')],
 ['multiword correction',()=>assert.equal(price('Corrigindo, quero vinte e duas. Quanto fica?'),'Ficam R$ 616,00 no total.')],
 ['standalone correction quantity',()=>assert.equal(quantityAfterProductAnchor(2,['Na verdade, quero três.']),3)],
 ['unknown context',()=>noPrice(price(correction,[]))],
 ['multi product ambiguous',()=>noPrice(price(correction,['Quanto ficam 2 canecas e 3 camisetas?']))],
 ['other product anchor',()=>assert.equal(price(correction,['Quanto ficam 2 camisetas?']),'Ficam R$ 135,00 no total.')],
 ['unknown product boundary',()=>noPrice(price(correction,[...prior,'Quanto custa um topo de bolo?']))],
 ['ambiguous quantity',()=>noPrice(price('Na verdade, quero três ou quatro. Quanto fica?'))],
 ['negative quantity',()=>noPrice(price('Na verdade, quero -3. Quanto fica?'))],
 ['fractional quantity',()=>noPrice(price('Na verdade, quero 1,5. Quanto fica?'))],
 ['zero quantity',()=>noPrice(price('Na verdade, quero 0. Quanto fica?'))],
 ['unknown price',()=>noPrice(price(correction,prior,[{name:'Caneca personalizada',price:null,unit:'un'}]))],
 ['explicit original quote',()=>assert.equal(price('Quanto fica duas canecas personalizadas?',[]),'Ficam R$ 56,00 no total.')],
];
let pass=0;for(const [name,test] of cases){try{test();pass++;console.log('PASS '+name)}catch(e){console.log('FAIL '+name+': '+e.message)}}
console.log(`${pass}/${cases.length}`);process.exitCode=pass===cases.length?0:1;