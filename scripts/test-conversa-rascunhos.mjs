/**
 * Campo de mensagem da conversa, do jeito que uma pessoa usa (achados do teste com cliques reais, 08/12/2026):
 * - Abre em "WhatsApp real": quem responde o cliente não grava a resposta como se fosse o cliente ("Simular cliente").
 * - Texto escrito para a Mariana não fica no campo quando se abre a conversa do Carlos (volta quando se volta para ela).
 * - Trocar de conversa volta para "WhatsApp real".
 * - Enter duas vezes rápido: a segunda é ignorada enquanto a primeira sai.
 * - Texto enviado sai do campo, ou do rascunho se a pessoa trocou de conversa enquanto enviava (não é mandado de novo).
 *   node scripts/test-conversa-rascunhos.mjs
 */
import assert from 'node:assert/strict';
import { carregarTs } from './lib/carregar-ts.mjs';

const { MODO_PADRAO, trocarConversa, depoisDeEnviar, criarTrava } = await carregarTs('src/lib/rascunhos.ts');

assert.equal(MODO_PADRAO, 'human', 'o campo abre respondendo o cliente de verdade');

// Escreve para a Mariana e abre o Carlos: o campo fica vazio e o texto fica guardado com a Mariana.
let r = trocarConversa({}, 'mariana', 'Mariana, seu exame deu alterado, me liga', 'carlos');
assert.equal(r.texto, '', 'o texto da Mariana não vai para o campo do Carlos');
assert.equal(r.modo, 'human');
assert.equal(r.rascunhos.mariana, 'Mariana, seu exame deu alterado, me liga');
// Volta para a Mariana: o rascunho volta.
r = trocarConversa(r.rascunhos, 'carlos', '', 'mariana');
assert.equal(r.texto, 'Mariana, seu exame deu alterado, me liga');
assert.equal(r.rascunhos.mariana, undefined, 'o rascunho aberto sai da gaveta (está no campo)');
// Apagou tudo e trocou: não fica rascunho vazio nem só de espaços.
r = trocarConversa({ mariana: 'velho' }, 'mariana', '   ', 'carlos');
assert.equal(r.rascunhos.mariana, undefined);
// Primeira conversa aberta (nenhuma antes).
assert.deepEqual(trocarConversa({}, '', '', 'carlos'), { rascunhos: {}, texto: '', modo: 'human' });

// Enviou e continuou na conversa: o campo limpa.
let d = depoisDeEnviar({}, { enviadoPara: 'mariana', textoEnviado: 'oi', conversaAberta: 'mariana', textoAtual: 'oi' });
assert.equal(d.texto, '');
// Enviou e já começou a escrever outra coisa: o novo texto fica.
d = depoisDeEnviar({}, { enviadoPara: 'mariana', textoEnviado: 'oi', conversaAberta: 'mariana', textoAtual: 'oi, tudo bem?' });
assert.equal(d.texto, 'oi, tudo bem?');
// Trocou para o Carlos enquanto enviava: o texto da Mariana tinha ido para o rascunho dela e sai de lá.
r = trocarConversa({}, 'mariana', 'oi', 'carlos');
d = depoisDeEnviar(r.rascunhos, { enviadoPara: 'mariana', textoEnviado: 'oi', conversaAberta: 'carlos', textoAtual: 'fala Carlos' });
assert.equal(d.rascunhos.mariana, undefined, 'voltar para a Mariana não traz a mensagem já enviada');
assert.equal(d.texto, 'fala Carlos', 'o que se escreve para o Carlos não é apagado');

// Trava: segunda tentativa enquanto a primeira está saindo é recusada.
const trava = criarTrava();
assert.equal(trava.pegar(), true);
assert.equal(trava.pegar(), false, 'Enter de novo enquanto envia: ignorado');
trava.soltar();
assert.equal(trava.pegar(), true, 'depois de enviar, a próxima mensagem sai normal');

console.log('Rascunho por conversa, modo padrão e trava de envio: ok');


import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t = await startTestServer();
let browser;
try {
  const fixture = async (name, phone) => {
    const created = await t.api('/api/contacts', {method:'POST', body:{name,phone}});
    assert.equal(created.status,200);
    const id = created.json.id;
    assert.equal((await t.api('/api/contacts/'+id+'/automation',{method:'POST',body:{paused:true,hours:2}})).status,200);
    return id;
  };
  const a = await fixture('EVAL Conversa Alfa','5511999008101');
  const b = await fixture('EVAL Conversa Beta','5511999008102');
  browser = await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const context = await browser.newContext({baseURL:t.base,viewport:{width:1440,height:900}});
  await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
  await context.addCookies(t.api.cookies().split('; ').filter(Boolean).map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:t.base};}));
  const page = await context.newPage();
  await page.goto('/?tab=inbox',{waitUntil:'domcontentloaded'});
  await dismissOnboarding(page);
  const list = page.getByRole('region',{name:'Lista de conversas'});
  const open = name => list.getByRole('button').filter({hasText:name}).click();
  const input = page.locator('.composer-bar input[placeholder]');
  const human = page.getByRole('button',{name:'WhatsApp real',exact:true});
  const simulation = page.getByRole('button',{name:'Simular cliente',exact:true});
  await open('EVAL Conversa Alfa');
  await expect(human).toHaveClass(/\bon\b/);
  const draft = 'Mensagem ficticia Alfa';
  await input.fill(draft);
  await simulation.click();
  await open('EVAL Conversa Beta');
  await expect(input).toHaveValue('');
  await expect(human).toHaveClass(/\bon\b/);
  await input.fill('Rascunho Beta');
  await open('EVAL Conversa Alfa');
  await expect(input).toHaveValue(draft);
  await expect(human).toHaveClass(/\bon\b/);

  await open('EVAL Conversa Beta');
  await expect(input).toHaveValue('Rascunho Beta');
  await page.getByRole('button',{name:'Nota interna',exact:true}).click();
  await input.fill('Nota ficticia Beta');
  const note = page.waitForResponse(r=>new URL(r.url()).pathname==='/api/contacts/'+b+'/notas' && r.request().method()==='POST');
  await page.getByRole('button',{name:'Salvar nota interna',exact:true}).click();
  assert.equal((await note).ok(),true);
  await expect(input).toHaveValue('');

  await open('EVAL Conversa Alfa');
  await expect(input).toHaveValue(draft);
  await simulation.click();
  const path = '/api/contacts/'+a+'/send';
  let sent=0, signalStarted, release;
  const started=new Promise(resolve=>{signalStarted=resolve;});
  const held=new Promise(resolve=>{release=resolve;});
  await page.route('**'+path,async route=>{
    sent++;
    signalStarted();
    await held;
    await route.continue();
  });
  const response = page.waitForResponse(r=>new URL(r.url()).pathname===path && r.request().method()==='POST');
  await input.press('Enter');
  await started;
  await input.press('Enter');
  await open('EVAL Conversa Beta');
  await input.fill('Novo rascunho Beta durante envio');
  release();
  assert.equal((await response).ok(),true);
  await expect(input).toHaveValue('Novo rascunho Beta durante envio');
  await open('EVAL Conversa Alfa');
  await expect(input).toHaveValue('');
  await expect(page.getByRole('region',{name:'Mensagens'}).getByText(draft)).toBeVisible();
  await open('EVAL Conversa Beta');
  await expect(input).toHaveValue('Novo rascunho Beta durante envio');
  await expect(human).toHaveClass(/\bon\b/);
  await page.getByRole('button',{name:'Nota interna',exact:true}).click();
  const nextNote=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/contacts/'+b+'/notas' && r.request().method()==='POST');
  await page.getByRole('button',{name:'Salvar nota interna',exact:true}).click();
  assert.equal((await nextNote).ok(),true);
  await expect(input).toHaveValue('');
  await open('EVAL Conversa Alfa');
  await expect(input).toHaveValue('');
  await page.reload({waitUntil:'domcontentloaded'});
  await open('EVAL Conversa Alfa');
  await expect(page.getByRole('region',{name:'Mensagens'}).getByText(draft)).toBeVisible();
  const messages = await t.api('/api/contacts/'+a+'/messages');
  assert.equal(messages.status,200);
  assert.equal(messages.json.filter(m=>m.body===draft && m.sender==='client').length,1);
  assert.equal(sent,1,'o compositor enviou apenas uma chamada durante a tentativa dupla');
  console.log('PASS: rascunhos, modo normal, nota, envio simulado sem duplicacao, persistencia e limpeza na interface.');
} finally {
  await browser?.close();
  t.stop();
}
