import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {catalogPriceReply,mugDeadlineHours} from '../server/ai-order-checklist.mjs';
const units=['','uma','duas','três','quatro','cinco','seis','sete','oito','nove'];
const teens=['dez','onze','doze','treze','quatorze','quinze','dezesseis','dezessete','dezoito','dezenove'];
const tens=['','','vinte','trinta','quarenta','cinquenta','sessenta','setenta','oitenta','noventa'];
const written = n => n===100?'cem':n<10?units[n]:n<20?teens[n-10]:tens[Math.floor(n/10)]+(n%10?' e '+units[n%10]:'');
const profile={serviceRules:'Desconto via PIX: R$ 5,00 por pedido. CANECAS: Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h.'};
const brl = text => [...text.matchAll(/R\$\s*(\d{1,3}(?:\.\d{3})+(?:,\d{2})?|\d+(?:[,.]\d{2})?)/gi)]
  .map(m => Math.round(100*Number(m[1].includes(',')?m[1].replace(/\./g,'').replace(',','.'):m[1])));
const errors=[], counts={};
const started=performance.now();
function run(group, label, fn){const c=counts[group]??={total:0,passed:0};c.total++;try{fn();c.passed++}catch(e){errors.push({group,label,reason:e.message})}}
for(const unitCents of [2800,3375]) for(let n=1;n<=100;n++) for(const [form,value] of [['digits',String(n)],['written',written(n)]]) for(const method of ['card','pix']){
  const p={name:'Caneca personalizada',price:unitCents/100,unit:'un'};
  const currentText='Quanto fica '+value+' '+(n===1?'caneca':'canecas')+(method==='pix'?' no Pix':' no cartão')+'?';
  run(form+'-'+method,unitCents+' '+currentText,()=>{const reply=catalogPriceReply({currentText,products:[p],companyProfile:profile});assert.deepEqual(brl(reply),[n*unitCents-(method==='pix'?500:0)],'valor calculado incorreto: '+reply)});
}
for(let n=1;n<=100;n++)run('deadline',String(n),()=>assert.equal(mugDeadlineHours(n,profile),n<=15?24:n<=30?48:72));
console.log(JSON.stringify({counts,failed:errors.length,elapsedMs:Math.round(performance.now()-started),examples:errors.slice(0,20)}));
process.exitCode=errors.length?1:0;