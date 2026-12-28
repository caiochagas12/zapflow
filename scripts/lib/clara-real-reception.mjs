import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const greeting = text => assert.equal(text, 'Olá, como podemos ajudar?');
const positive = text => {
  assert.match(text, /(?:\bsim\b|fazemos|trabalhamos|temos|personalizamos|atendemos)/i);
  assert.doesNotMatch(text, /não (?:fazemos|trabalhamos|temos|atendemos)/i);
};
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
const deadline = hours => text => {
  assert.match(text, new RegExp('\\b' + hours + '\\s*(?:h\\b|horas?)', 'i'));
  assert.match(text, /sinal/i);
  assert.doesNotMatch(text, new RegExp('\\b(?:' + [24,48,72].filter(n=>n!==hours).join('|') + ')\\s*(?:h\\b|horas?)','i'));
};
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
  const terms = [
    ['saudacao', 'Ana Ribeiro', [['Ola boa noite',greeting]]],
    ['saudacao', 'Pedro Gomes', [['Oi, bom dia!',greeting]]],
    ['saudacao', 'Lúcia Costa', [['Boa tarde, tudo bem?',greeting]]],
    ['saudacao', 'Rafael Lima', [['olá!',greeting]]],
    ['duvidas', 'Marina Lopes', [['Boa noite',greeting],['Vocês atendem empresas?',positive],['Qual o horário de atendimento?',t=>{assert.match(t,/8h.*18h/i);assert.match(t,/segunda.*sábado/i);}],['Aceita cartão?',t=>{assert.match(t,/crédito.*débito/i);assert.doesNotMatch(t,/arte/i);}]]],
    ['catalogo', 'Carlos Alves', [['Olá',greeting],['Quais produtos vocês fazem? Pode me mostrar o catálogo?',catalog]]],
    ['catalogo', 'Beatriz Martins', [['Quais serviços vocês oferecem?',catalog]]],
    ['disponibilidade', 'Paula Souza', [['vocês fazem canecas?',positive]]],
    ['disponibilidade', 'Diego Santos', [['vcs fazem adesivo chefe?',positive]]],
    ['disponibilidade', 'Julia Pereira', [['Fazem camisetas personalizadas?',positive]]],
    ['disponibilidade', 'Marta Rocha', [['Vocês fazem topo de bolo?',unavailable]]],
    ['disponibilidade', 'Hugo Silva', [['Vocês fazem banner personalizado?',unavailable]]],
    ['preco', 'Bruno Nunes', [['Quanto custa uma caneca personalizada?',money(28)]]],
    ['preco', 'Renata Freitas', [['Quanto ficam 3 folhas de adesivo 4x4 A4?',money(24,[8,24])]]],
    ['preco-contexto', 'Vinicius Gomes', [['Quanto ficam 10 canecas?',money(280,[28,280])],['E no Pix?',money(275,[5,28,137.5,275,280])],['Qual o prazo?',deadline(24)]]],
    ['preco-troca-produto', 'Ana Lins', [['Quanto ficam 2 camisetas?',money(90,[45,90])],['Quanto ficam 10 canecas?',money(280,[28,280])],['E no Pix?',money(275,[5,28,137.5,275,280])],['Qual o prazo?',deadline(24)],['Quanto custa uma caneca?',money(28)]]],
    ['prazo-troca-produto', 'Marcos Reis', [['Quanto ficam 10 canecas?',money(280,[28,280])],['Qual o prazo para camisetas?',silentReview]]],
    ['preco-troca-indisponivel', 'Paulo Castro', [['Quanto ficam 10 canecas?',money(280,[28,280])],['Quanto custa fazer um topo de bolo?',yesOrReview]]],
    ['preco', 'Camila Moraes', [['Quanto fica uma camiseta personalizada?',money(45)]]],
    ...[1,15,16,30,31,100].map((n,i)=>['prazo','Cliente '+String.fromCharCode(65+i),[['Qual o prazo para '+n+' canecas?',deadline(n<=15?24:n<=30?48:72)]]]),
    ['prazo', 'Fernanda Silva', [['Qual o prazo para canecas?',t=>assert.match(t,/quantidade|quantas/i)]]],
    ['prazo-limite', 'Samuel Vieira', [['Qual o prazo para 101 canecas?',silentReview]]],
    ['preco-indisponivel', 'Alice Ramos', [['Quanto custa fazer um topo de bolo?',yesOrReview]]],
    ['revisao-silenciosa', 'Eduardo Melo', [['Ola boa noite, me fale sobre astronomia.',(t,r)=>{assert.equal(t,'');assert.equal(r.paused,true);}]]],
  ];
  const commercial = id => naUnidade(id, () => Object.fromEntries(['orders','order_lines','fin_entries','fin_entry_payments','stock_movements','order_attachments','clara_pix_intents'].map(table => [table,db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()])));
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
    mode:'reception', revision:revision.stdout?.trim()||null,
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
