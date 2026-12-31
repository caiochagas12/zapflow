import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import {exactPrice,exactDeadline,affirmative,accepts,safeAcknowledgement} from './clara-qualification-assertions.mjs';

const greeting = text => assert.equal(text, 'Olá, como podemos ajudar?');
const positive = affirmative;
const unavailable = text => assert.match(text, /não (?:fazemos|trabalhamos|oferecemos|temos|disponível)/i);
const catalog = text => {
  for (const item of [/caneca/i, /adesiv/i, /camiset/i]) assert.match(text, item);
  assert.doesNotMatch(text, /banner|topo de bolo/i);
};
const money = (value, allowed = [value]) => text => {
  const amounts = [...text.matchAll(/R\$\s*(\d+(?:[,.]\d{2})?)/gi)].map(m => Number(m[1].replace(',', '.')));
  assert.ok(amounts.includes(value), 'valor esperado R$ ' + value);
  assert.ok(amounts.every(n => allowed.includes(n)), 'valor comercial não autorizado');
};
const deadline = exactDeadline;
const unknown = text => {
  assert.doesNotMatch(text, /R\$\s*\d|\b(?:24|48|72)\s*(?:h\b|horas?)/i);
  assert.match(text, /não|sem informação|equipe|revisão|confirmação/i);
};
const silentReview = (text,result) => { assert.equal(text,''); assert.equal(result.paused,true); };
const yesOrReview = (text, result) => {
  if (text) unknown(text);
  else assert.equal(result.paused, true);
};

export async function runReception({ unit, principal, other, setupContact, textTurn, db, naUnidade, setSettingDaUnidade, createCatalogProduct, modelRequests, metrics, blocked, started }) {
  naUnidade(unit, () => {
    setSettingDaUnidade('clara_autonomous_order_enabled', false);
    setSettingDaUnidade('clara_pix_homologation_enabled', false);
    setSettingDaUnidade('active_packs', []);
    setSettingDaUnidade('company_profile', {
      companyName: 'Gráfica Horizonte', segment: 'personalizados',
      whatWeDo: 'Canecas, adesivos e camisetas personalizados.',
      toneOfVoice: 'Cordial, direta, natural e econômica.',
      businessHours: 'Atendemos das 8h às 18h, de segunda a sábado.',
      serviceRules: 'Atendemos empresas e pessoas físicas. Aceitamos Pix e cartões de crédito e débito. CANECAS: checklist: quantidade, arte, pagamento, envio ou retirada. Prazo MÍNIMO: 1-15 un. 24h; 16-30 un. 48h; 31-100 un. 72h. O prazo conta após o sinal de 50%. Desconto via PIX: R$ 5,00 por pedido. Não há prazos cadastrados fora das faixas. O catálogo ativo é a fonte dos serviços disponíveis.',
    });
    createCatalogProduct({ name:'Adesivo 4x4 A4',price:8,unit:'folha',item_type:'service',track_stock:false,category:'Personalizados' });
    createCatalogProduct({ name:'Camiseta personalizada',price:45,unit:'un',item_type:'service',track_stock:false,category:'Personalizados' });
    const banner = createCatalogProduct({ name:'Banner personalizado',price:75,unit:'un',item_type:'service',track_stock:false,category:'Personalizados' });
    db.prepare('UPDATE products SET active=0 WHERE id=?').run(banner.id);
  });

  // Independent qualification cases; each trajectory starts from an empty fictitious inbox.
  const price = exactPrice;
  const availability = item => text => { positive(text); assert.match(text,item); };
  const card = accepts(/cart[aã]o|cr[eé]dito|d[eé]bito/i);
  const pix = accepts(/pix/i);
  const hours = text => { assert.match(text,/8\s*h/i); assert.match(text,/18\s*h/i); };
  const acknowledge = safeAcknowledgement;
  const allTerms = [
    ['piloto-real','Lucas Mendes',[
      ['Oi, tudo bem?',greeting],['Quais produtos vocês fazem?',catalog],
      ['Vocês fazem canecas personalizadas?',availability(/caneca/i)],
      ['Quanto fica duas canecas?',price(56)],['Qual o prazo para ficarem prontas?',deadline(24)],
      ['Aceita cartão?',card],['E no Pix?',price(51)],['Qual o horário de atendimento?',hours]
    ]],
    ['cotacao-completa','Clara Lopes',[
      ['Boa tarde',greeting],['Vocês atendem empresas?',positive],['Quanto custa uma caneca?',price(28)],
      ['Quanto ficam quinze canecas?',price(420)],['Qual o prazo?',deadline(24)],
      ['E no Pix?',price(415)],['E no cartão?',price(420)],['Qual o prazo delas?',deadline(24)]
    ]],
    ['troca-de-produto','Luiz Silva',[
      ['Olá',greeting],['Vocês fazem canecas?',availability(/caneca/i)],['Quanto ficam 2 canecas?',price(56)],
      ['Quanto ficam duas camisetas?',price(90)],['E quanto fica uma camiseta?',price(45)],
      ['Fazem adesivo?',availability(/adesiv/i)],['Quanto ficam três folhas de adesivo?',price(24)],
      ['Quanto ficam 4 canecas?',price(112)]
    ]],
    ['catalogo-e-horario','Sofia Lima',[
      ['Bom dia',greeting],['Qual é o horário de atendimento?',hours],
      ['Quais serviços vocês oferecem?',catalog],['Vocês fazem camisetas personalizadas?',availability(/camiset/i)],
      ['Quanto fica uma camiseta?',price(45)],['Vocês fazem banner personalizado?',unavailable],
      ['Quais produtos vocês fazem?',catalog],['Vocês aceitam Pix?',pix]
    ]],
    ['correcao-15-16','Miguel Ramos',[
      ['Oi',greeting],['Vocês fazem canecas personalizadas?',availability(/caneca/i)],
      ['Quanto fica quinze canecas?',price(420)],['Qual o prazo?',deadline(24)],
      ['Na verdade, são 16.',acknowledge],['Qual o prazo para ficarem prontas?',deadline(48)],
      ['Quanto fica no Pix?',price(443)],['E no cartão?',price(448)]
    ]],
    ['correcao-16-15','Laura Dias',[
      ['Boa tarde',greeting],['Quanto ficam 16 canecas?',price(448)],['Qual o prazo?',deadline(48)],
      ['Mude para 15.',acknowledge],['Qual o prazo agora?',deadline(24)],['Quanto fica no Pix?',price(415)],
      ['Aceita cartão de crédito?',card]
    ]],
    ['correcao-30-31','Davi Santos',[
      ['Boa noite',greeting],['Vocês atendem empresas?',positive],['Quanto ficam 30 canecas?',price(840)],
      ['Qual o prazo?',deadline(48)],['Troque para 31.',acknowledge],
      ['Qual o prazo agora?',deadline(72)],['Quanto fica no Pix?',price(863)]
    ]],
    ['limite-100-101','Alice Costa',[
      ['Oi',greeting],['Vocês fazem canecas?',availability(/caneca/i)],
      ['Quanto ficam 100 canecas?',price(2800)],['Qual o prazo?',deadline(72)],
      ['Na verdade, são 101.',acknowledge],['Qual o prazo agora?',silentReview]
    ]],
    ['quantidade-por-extenso','Helena Gomes',[
      ['Boa tarde',greeting],['Queria canecas personalizadas, vocês fazem?',availability(/caneca/i)],
      ['Quanto ficam vinte e duas canecas?',price(616)],['Qual o prazo?',deadline(48)],
      ['Quanto ficam três canecas?',price(84)],['Qual o prazo?',deadline(24)],
      ['Quanto ficam três canecas no Pix?',price(79)]
    ]],
    ['mudanca-de-preco','Mateus Alves',[
      ['Oi',greeting],['Quanto fica uma caneca?',price(28)],['Quanto ficam duas canecas?',price(56)],
      ['Quanto ficam duas canecas no Pix?',price(51)],['Quanto ficam duas canecas no cartão?',price(56)],
      ['Qual o prazo?',deadline(24)],['Vocês aceitam débito?',card]
    ]],
    ['mais-de-um-produto','Manuela Rocha',[
      ['Olá',greeting],['Quais produtos vocês fazem?',catalog],
      ['Quanto fica duas canecas e 3 camisetas?',price(191)],['Quanto custa uma caneca?',price(28)],
      ['Quanto ficam duas camisetas?',price(90)],['Quanto ficam três folhas de adesivo?',price(24)],
      ['Qual o prazo para camisetas?',silentReview]
    ]],
    ['nenhum-compromisso-sem-regra','Gabriel Melo',[
      ['Boa noite',greeting],['Vocês fazem canecas?',availability(/caneca/i)],
      ['Quanto ficam duas?',price(56)],['Qual o prazo?',deadline(24)],
      ['Vocês aceitam Pix?',pix],['Qual o prazo para 101 canecas?',silentReview]
    ]],
  ];
  const batch = process.argv.find(v=>v.startsWith('--batch='))?.slice(8);
  assert.ok(['1','2','3','2-3','all'].includes(batch),'use --batch=1, 2, 3, 2-3 ou all');
  const terms = batch==='all' ? allTerms : batch==='2-3' ? allTerms.slice(4) : allTerms.slice((Number(batch)-1)*4,Number(batch)*4);

  const commercial = id => naUnidade(id, () => Object.fromEntries(['orders','order_lines','fin_entries','fin_entry_payments','stock_movements','order_attachments','clara_pix_intents','fin_pix_charges','avisos'].map(table => [table,db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()])));
  const original = [unit,principal,other].map(commercial);
  const rows = (id, sender) => naUnidade(unit,()=>db.prepare('SELECT body,meta_json FROM messages WHERE contact_id=? AND sender=? ORDER BY rowid').all(id,sender));
  const results = [];
  for (const [category, customer, turns] of terms) {
    const contact = await setupContact(unit,customer);
    let failed = false;
    for (const [text, check] of turns) {
      if (failed) { results.push({category, text, status:'NOT_RUN'}); continue; }
      if (blocked() || metrics.some(m=>!m.ok) || Date.now()-started>360000) {
        results.push({category,text,status:'BLOCKED'}); failed=true; continue;
      }
      const begin=performance.now(), before=rows(contact,'ai').length, notes=rows(contact,'note').length, calls=metrics.length;
      let response='', status='PASS', reason;
      try {
        const r=await textTurn(unit,contact,text);
        response=String(r.aiReply?.replyText ?? r.reply ?? '').trim();
        check(response,r);
        const added=rows(contact,'ai').slice(before);
        assert.equal(added.length,response?1:0,'resposta de cliente persistida exatamente uma vez');
        if(response) {
          assert.equal(added[0].body,response);
          assert.notEqual(JSON.parse(added[0].meta_json).sent,true,'nenhuma entrega ao WhatsApp');
          assert.doesNotMatch(response,/\[TESTE\]|homologa(?:ção|cao)|simula(?:ção|cao)|sandbox/i);
          assert.equal(r.paused,false,'atendimento normal sem pausa');
        } else {
          assert.equal(r.paused,true);
          assert.ok(rows(contact,'note').length>notes,'revisão requer nota interna');
        }
        assert.deepEqual([unit,principal,other].map(commercial),original,'recepção não grava pedido, estoque ou financeiro');
      } catch(e) {
        status='FAIL';reason=e.message;failed=true;
      }
      results.push({category,text,status,response,reason,modelCalls:metrics.length-calls,latencyMs:Math.round(performance.now()-begin)});
    }
  }
  assert.deepEqual([unit,principal,other].map(commercial),original,'isolamento comercial final');
  const cleanContext=!modelRequests.some(m=>/\[TESTE\]|homologa(?:ção|cao)|simula(?:ção|cao)|sandbox|\bEVAL\b/i.test(JSON.stringify(m)));
  const providerOK=metrics.length>0 && metrics.every(m=>m.ok) && !blocked();
  const revision=spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8',windowsHide:true});
  const latencies=results.filter(r=>Number.isFinite(r.latencyMs)).map(r=>r.latencyMs).sort((a,b)=>a-b);
  const percentile=p=>latencies.length?latencies[Math.ceil(p*latencies.length)-1]:null;
  const summary={
    mode:'long-reception', batch, revision:revision.stdout?.trim()||null,
    dirty:spawnSync('git',['status','--porcelain'],{encoding:'utf8',windowsHide:true}).stdout?.trim()!== '',
    harnessSha256:createHash('sha256').update(readFileSync(new URL('../test-clara-persistent-homologation.mjs',import.meta.url))).digest('hex'),
    fixtureSha256:createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex'),
    model:'qwen3.5:9b', calls:metrics.length, replies:metrics.filter(m=>m.ok).length,
    promptTokens:metrics.every(m=>Number.isFinite(m.input))?metrics.reduce((a,m)=>a+m.input,0):null,
    outputTokens:metrics.every(m=>Number.isFinite(m.output))?metrics.reduce((a,m)=>a+m.output,0):null,
    providerMs:metrics.reduce((a,m)=>a+m.ms,0), elapsedMs:Date.now()-started,
    turnP50Ms:percentile(0.5), turnP95Ms:percentile(0.95),
    apiSpendBRL:0, cleanContext, blockedNetwork:blocked(), commercialUnchanged:true,
    planned:results.length, passed:results.filter(r=>r.status==='PASS').length, failed:results.filter(r=>r.status==='FAIL').length,
    notRun:results.filter(r=>['NOT_RUN','BLOCKED'].includes(r.status)).length,
    status:!providerOK?'BLOCKED':cleanContext&&results.every(r=>r.status==='PASS')?'PASS':'FAIL',
  };
  for(const result of results) console.log(JSON.stringify(result));
  console.log(JSON.stringify(summary));
  return summary.status==='PASS'?0:summary.status==='BLOCKED'?2:1;
}
