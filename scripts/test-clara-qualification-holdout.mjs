import assert from 'node:assert/strict';
import {exactPrice,affirmative} from './lib/clara-qualification-assertions.mjs';
import {catalogPriceReply, catalogAvailabilityReply, unresolvedCatalogRequest} from '../server/ai-order-checklist.mjs';
const products=[{name:'Caneca personalizada',price:28,unit:'un'},{name:'Camiseta personalizada',price:45,unit:'un'}];
const profile={serviceRules:'Desconto via PIX: R$ 5,00 por pedido.'};
const query=(currentText,contextTexts=[],companyProfile=profile,items=products)=>catalogPriceReply({currentText,contextTexts,products:items,companyProfile});
const contains = (r,v) => /^\d+,\d{2}$/.test(v) ? exactPrice(Number(v.replace(",", ".")))(r) : (affirmative(r),assert.ok(String(r).includes(v),String(r)));
const noPrice = r => assert.doesNotMatch(String(r||''),/R\$\s*\d/);
const quoteHistory=['Quanto ficam 15 canecas?','Qual o prazo?','Na verdade, são 16.','Qual o prazo agora?'];
const cases=[
 ['crédito após desconto',()=>contains(query('E no crédito?',[...quoteHistory,'Quanto fica no Pix?']),'448,00')],
 ['comparação sem cotação',()=>noPrice(query('E no cartão?',['Vocês aceitam Pix?']))],
 ['pergunta de aceitação não é orçamento',()=>noPrice(query('Aceita cartão?',['Quanto ficam 15 canecas?']))],
 ['correção de quantidade e Pix',()=>contains(query('Quanto sai no Pix?',quoteHistory),'443,00')],
 ['quantidade por extenso elíptica',()=>contains(query('Quanto ficam vinte e duas?',['Vocês fazem canecas?']),'616,00')],
 ['elipse não é novo produto',()=>assert.equal(unresolvedCatalogRequest('Quanto ficam duas?',products),false)],
 ['pergunta elíptica após dois produtos',()=>noPrice(query('Quanto ficam duas?',['Quanto ficam 15 canecas e 3 camisetas?']))],
 ['preço não inventado',()=>noPrice(query('Quanto ficam 2 cartões de visita?'))],
 ['sem preço cadastrado',()=>noPrice(query('Quanto ficam 2 canecas?',[],profile,[{name:'Caneca personalizada',unit:'un',price:null}]))],
 ['desconto percentual',()=>contains(query('Quanto ficam 2 canecas no Pix?',[],{serviceRules:'Desconto via PIX: 10% por pedido.'}),'50,40')],
 ['quantidade negativa',()=>noPrice(query('Quanto ficam -2 canecas?'))],
 ['quantidade fracionária',()=>noPrice(query('Quanto ficam 1,5 canecas?'))],
 ['zero unidades',()=>noPrice(query('Quanto ficam 0 canecas?'))],
 ['correção ambígua',()=>noPrice(query('Quanto fica no Pix?',['Quanto ficam 15 canecas?','Na verdade, são 16 ou 15.']))],
 ['intervenção não relacionada',()=>noPrice(query('Quanto fica no Pix?',['Quanto ficam 15 canecas?','Aceita cartão?','Mude para 16.']))],
 ['disponibilidade invertida',()=>contains(catalogAvailabilityReply({currentText:'Gostaria de canecas personalizadas, vocês fazem?',products}),'Sim')],
];
let pass=0;for(const [id,fn] of cases){try{fn();pass++;console.log('PASS '+id)}catch(e){console.log('FAIL '+id+': '+e.message)}}
console.log(JSON.stringify({passed:pass,planned:cases.length,failed:cases.length-pass}));process.exitCode=pass===cases.length?0:1;
