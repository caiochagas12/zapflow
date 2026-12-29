/**
 * Duas abas, uma em cada unidade (achado do teste com cliques reais, 08/12/2026):
 * com a aba A na Unidade principal e a aba B na Filial, o cliente cadastrado na aba A ia para a Filial,
 * porque a unidade vinha do cookie (um só para todas as abas).
 * - A tela guarda a unidade da aba e manda x-zapflow-unidade em todo pedido para /api (src/lib/unidade-da-aba.ts).
 * - Não manda para outros sites nem para arquivos da tela; não troca um cabeçalho que o pedido já trouxe.
 * - Unidade recusada (arquivada / outra pessoa entrou): a aba esquece e o pedido é repetido sem o cabeçalho.
 * - No servidor: o mesmo cookie, cabeçalhos diferentes → cada cadastro cai na unidade da sua aba.
 *   node scripts/test-unidade-da-aba.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium, expect } from '@playwright/test';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';
import { carregarTs } from './lib/carregar-ts.mjs';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const aba = await carregarTs('src/lib/unidade-da-aba.ts');
const ORIGEM = 'http://127.0.0.1:4180';

const guardado = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const falso = (respostas = []) => {
  const pedidos = [];
  const f = async (entrada, init) => {
    pedidos.push({ url: String(entrada?.url || entrada), unidade: new Headers(init?.headers).get('x-zapflow-unidade') });
    const r = respostas.shift() || { status: 200, corpo: { ok: true } };
    return new Response(JSON.stringify(r.corpo), { status: r.status, headers: { 'Content-Type': 'application/json' } });
  };
  return { f, pedidos };
};

// Sem unidade guardada (aba nova): nada muda, vale o cookie.
{
  const g = guardado();
  const { f, pedidos } = falso();
  await aba.fetchComUnidade(f, ORIGEM, g)('/api/contacts');
  assert.equal(pedidos[0].unidade, null);
}
// Com unidade guardada: /api leva o cabeçalho; outro site e arquivo da tela não.
{
  const g = guardado();
  aba.guardarUnidadeDaAba('uni_a', g);
  const { f, pedidos } = falso();
  const fx = aba.fetchComUnidade(f, ORIGEM, g);
  await fx('/api/customers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  await fx(`${ORIGEM}/api/rede`);
  await fx('https://tiles.openfreemap.org/x.pbf');
  await fx('/assets/index.js');
  await fx('/api/contacts', { headers: { 'x-zapflow-unidade': 'uni_b' } });
  assert.deepEqual(pedidos.map((p) => p.unidade), ['uni_a', 'uni_a', null, null, 'uni_b']);
}
// Unidade recusada: esquece e repete sem o cabeçalho.
for (const recusa of [
  { status: 403, corpo: { error: 'Você não tem acesso a esta unidade.', code: 'UNIDADE_SEM_ACESSO' } },
  { status: 404, corpo: { error: 'Unidade não encontrada ou arquivada.' } },
]) {
  const g = guardado();
  aba.guardarUnidadeDaAba('uni_velha', g);
  const { f, pedidos } = falso([recusa, { status: 200, corpo: { ok: true } }]);
  const r = await aba.fetchComUnidade(f, ORIGEM, g)('/api/contacts');
  assert.equal(r.status, 200);
  assert.deepEqual(pedidos.map((p) => p.unidade), ['uni_velha', null]);
  assert.equal(aba.unidadeDaAba(g), '', 'a aba esqueceu a unidade recusada');
}
// 404 comum (cliente não existe) não é confundido com unidade recusada.
{
  const g = guardado();
  aba.guardarUnidadeDaAba('uni_a', g);
  const { f, pedidos } = falso([{ status: 404, corpo: { error: 'Contato não encontrado' } }]);
  const r = await aba.fetchComUnidade(f, ORIGEM, g)('/api/contacts/x');
  assert.equal(r.status, 404);
  assert.equal(pedidos.length, 1);
  assert.equal(aba.unidadeDaAba(g), 'uni_a');
}

// O browser cobre a escolha e troca explícitas, não o carregamento inicial sem escolha da unidade.
const rede = fs.readFileSync(new URL('../src/lib/rede.ts', import.meta.url), 'utf8');
assert.match(rede, /guardarUnidadeDaAba\(j\.unidadeAtual\?\.id\)/);

// Servidor: mesmo cookie (a última troca foi para a Filial), cada aba manda a sua unidade.
const { api, stop, base } = await startTestServer();
try {
  const rede = (await api('/api/rede')).json;
  const principal = rede.unidadeAtual.id;
  const empresaId = rede.unidadeAtual.empresaId;
  const filial = (await api('/api/rede/unidades', { method: 'POST', body: { empresaId, nome: 'Filial Teste' } })).json;
  const filialId = filial.unidade?.id || filial.id;
  assert.ok(filialId, JSON.stringify(filial));
  assert.equal((await api('/api/rede/unidade-atual', { method: 'POST', body: { unidadeId: filialId } })).status, 200);
  const r = await api('/api/customers', { method: 'POST', body: { name: 'Cliente da aba A', phone: '31 93333-4444' }, headers: { 'x-zapflow-unidade': principal } });
  assert.equal(r.status, 200, r.text);
  const lista = async (u) => {
    const j = (await api('/api/contacts', { headers: { 'x-zapflow-unidade': u } })).json;
    return (Array.isArray(j) ? j : j.contacts || []).map((c) => c.name);
  };
  assert.ok((await lista(principal)).includes('Cliente da aba A'), 'foi para a unidade da aba A');
  assert.ok(!(await lista(filialId)).includes('Cliente da aba A'), 'não foi para a Filial (a do cookie)');

  const other = await api('/api/customers', {method:'POST',body:{name:'Cliente da aba B',phone:'31 94444-5555'},headers:{'x-zapflow-unidade':filialId}});
  assert.equal(other.status,200);
  const browser = await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  try {
    const context = await browser.newContext({baseURL:base,viewport:{width:1440,height:900}});
    await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
    await context.addCookies(api.cookies().split('; ').filter(Boolean).map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:base};}));
    const a = await context.newPage(), b = await context.newPage();
    const principalName = rede.unidadeAtual.nome;
    const filialName = 'Filial Teste';
    async function openInbox(page) {
      const button = page.locator('nav[aria-label="Navegação do painel"] button[data-atlas-tab="inbox"]:visible, button[title="Conversas"]:visible').first();
      await expect(button).toBeVisible();
      await button.click();
    }
    async function enter(page, name) {
      await page.goto('/',{waitUntil:'domcontentloaded'});
      await dismissOnboarding(page);
      const direct=page.getByRole('button',{name:'Entrar em '+name,exact:true});
      const nav=page.getByRole('button',{name:'Unidades',exact:true});
      await nav.click();
      await direct.click();
      await dismissOnboarding(page);
      await openInbox(page);
    }
    async function check(page, unit, visible, absent) {
      await expect(page.locator('.rede-switch-unidade')).toContainText(unit);
      const list=page.getByRole('region',{name:'Lista de conversas'});
      await expect(list.getByText(visible,{exact:true})).toBeVisible();
      await expect(list.getByText(absent,{exact:true})).toHaveCount(0);
    }
    async function switchTo(page, name) {
      const more = page.getByRole('navigation',{name:'Navegação do painel'}).getByRole('button',{name:'Mais',exact:true});
      if (await more.isVisible() && await more.getAttribute('aria-expanded') !== 'true') await more.click();
      const switcher = page.locator('.rede-switch-btn');
      await expect(switcher).toBeVisible();
      await switcher.click();
      await page.getByRole('dialog',{name:'Trocar de unidade'}).getByRole('button').filter({hasText:name}).click();
      await openInbox(page);
    }

    await enter(a,principalName);
    await enter(b,filialName);
    await check(a,principalName,'Cliente da aba A','Cliente da aba B');
    await check(b,filialName,'Cliente da aba B','Cliente da aba A');
    await a.reload({waitUntil:'domcontentloaded'});
    await check(a,principalName,'Cliente da aba A','Cliente da aba B');
    await b.reload({waitUntil:'domcontentloaded'});
    await check(b,filialName,'Cliente da aba B','Cliente da aba A');
    await switchTo(a,filialName);
    await switchTo(b,principalName);
    await check(a,filialName,'Cliente da aba B','Cliente da aba A');
    await check(b,principalName,'Cliente da aba A','Cliente da aba B');
    await a.reload({waitUntil:'domcontentloaded'});
    await b.reload({waitUntil:'domcontentloaded'});
    await check(a,filialName,'Cliente da aba B','Cliente da aba A');
    await check(b,principalName,'Cliente da aba A','Cliente da aba B');
    console.log('PASS: duas abas, escolha e troca normal de unidade, recarga e contatos ficticios coerentes.');
  } finally {
    await browser.close();
  }

  console.log('Cada aba na sua unidade: ok');
} finally {
  await stop();
}
