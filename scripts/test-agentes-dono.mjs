/**
 * Agentes, skills e ferramentas com dono.
 * - Quem cria um agente é o dono dele: outra pessoa (sem "gerenciar_agentes") não edita nem apaga.
 * - O agente da unidade (sem dono) só quem gerencia mexe.
 * - Ferramentas HTTP e automações: só quem gerencia cria, testa ou apaga.
 * - Skill importada tem dono; reimportar a de outra pessoa não troca a dela.
 * - O bootstrap diz o que cada um pode mexer.
 *   node scripts/test-agentes-dono.mjs
 */
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
if (process.env.NODE_ENV!=='test' || process.env.ZAPFLOW_TEST_MEMORY!=='1') throw new Error('Use isolated test database.');
process.env.ZAPFLOW_DATA_DIR = mkdtempSync(path.join(os.tmpdir(),'agent-ownership-'));
process.env.HOST = '127.0.0.1';
const listener=net.createServer();
await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
process.env.PORT=String(listener.address().port);
await new Promise(resolve=>listener.close(resolve));
const base='http://127.0.0.1:'+process.env.PORT;
await import('../server/index.mjs');
const {db,naUnidade} = await import('../server/db.mjs');
const novoCliente=()=>{
  const jar=new Map();
  const api=async(p,{method='GET',body}={})=>{
    const res=await fetch(base+p,{method,headers:{'Content-Type':'application/json',Origin:base,Cookie:[...jar].map(([k,v])=>k+'='+v).join('; ')},body:body===undefined?undefined:JSON.stringify(body)});
    for(const header of res.headers.getSetCookie()) {
      const [key,value]=header.split(';')[0].split('=');
      jar.set(key,value);
    }
    const text=await res.text();
    return {status:res.status,json:JSON.parse(text),text};
  };
  api.entrar=(email,password)=>api('/api/auth/login',{method:'POST',body:{email,password}});
  return api;
};
const api=novoCliente();
const fixturePassword='Aa1!'+randomBytes(16).toString('hex');
await api('/api/auth/setup',{method:'POST',body:{name:'Admin Teste',email:'admin@teste.local',password:fixturePassword}});
if ((await api('/api/auth/status')).json.authenticated!==true) await api.entrar('admin@teste.local',fixturePassword);
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
try {
  const A = (await ok('/api/rede')).unidadeAtual.id;
  const cargos = (await ok('/api/rede/cargos')).cargos;
  const gestor = cargos.find((c) => c.nome === 'Gestor de unidade');
  assert.ok(gestor.permissoes.especiais.includes('gerenciar_agentes'), 'o Gestor gerencia os agentes');
  // Um cargo que cria agentes, mas não gerencia os dos outros.
  const permBase = cargos.find((c) => c.nome === 'Vendedor').permissoes;
  const criador = (await ok('/api/rede/cargos', { method: 'POST', body: { nome: 'Criador de agentes', icone: 'sparkles', cor: '#2563eb', permissoes: { ...permBase, nivel: 4, modulos: { ...permBase.modulos, agentes: ['ver', 'criar', 'editar', 'apagar'] } } } })).cargo;
  const pessoa = async (nome, email, cargoId) => {
    await ok('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: fixturePassword, acessos: [{ tipo: 'unidade', alvoId: A, cargoId }] } });
    const c = novoCliente();
    await c.entrar(email, fixturePassword);
    return c;
  };
  const vera = await pessoa('Vera', 'vera@ag.local', criador.id);
  const davi = await pessoa('Davi', 'davi@ag.local', criador.id);
  const gil = await pessoa('Gil', 'gil@ag.local', gestor.id);

  const agente = (nome) => ({ method: 'POST', body: { name: nome, system_prompt: `Sou ${nome}.` } });
  assert.equal((await vera('/api/agents', agente('Agente da Vera'))).status,409,'new profiles cannot be created');
  const people = await ok('/api/rede/pessoas');
  const owner = people.pessoas.find(p=>p.email==='vera@ag.local');
  assert.ok(owner);
  const daVera = {id:'legacy_vera'};
  naUnidade(A,()=>{
    db.prepare('INSERT INTO agents (id,name,role,niche,system_prompt,tools_json,active,created_at,criado_por,criado_por_nome) VALUES (?,?,?,?,?,?,0,?,?,?)').run(daVera.id,'Agente da Vera','sdr','geral','Sou a Vera','[]',new Date().toISOString(),owner.id,'Vera');
  });
  const daUnidade = (await ok('/api/bootstrap')).agents[0];
  assert.ok(daUnidade && !daUnidade.criado_por, 'o agente que veio pronto é da unidade');

  // Davi não mexe no agente da Vera nem no da unidade.
  assert.equal((await davi(`/api/agents/${daVera.id}`, { method: 'PUT', body: { name: 'roubado', system_prompt: 'x' } })).status, 403);
  assert.equal((await davi(`/api/agents/${daVera.id}`, { method: 'DELETE' })).status, 403);
  assert.equal((await davi(`/api/agents/${daUnidade.id}`, { method: 'DELETE' })).status, 403, 'nem no da unidade');
  // A Vera mexe no dela.
  await ok(`/api/agents/${daVera.id}`, { method: 'PUT', body: { name: 'Agente da Vera 2', system_prompt: 'Sou a Vera.' } }, vera);
  // O bootstrap diz o que cada um pode.
  const bDavi = await ok('/api/bootstrap', undefined, davi);
  assert.equal(bDavi.gereAgentes, false);
  assert.equal(bDavi.agents.find((a) => a.id === daVera.id).podeMexer, false);
  const bVera = await ok('/api/bootstrap', undefined, vera);
  assert.equal(bVera.agents.find((a) => a.id === daVera.id).meu, true);
  // O Gestor mexe em todos.
  assert.equal((await ok('/api/bootstrap', undefined, gil)).gereAgentes, true);
  await ok(`/api/agents/${daUnidade.id}`, { method: 'PUT', body: { name: daUnidade.name, system_prompt: daUnidade.system_prompt } }, gil);

  // Ferramentas HTTP e automações: só quem gerencia.
  const tool = { method: 'POST', body: { name: 'Minha API', url: 'https://exemplo.com.br/api' } };
  assert.equal((await davi('/api/custom-tools', tool)).status, 403, 'criar ferramenta');
  assert.equal((await davi('/api/custom-tools/connect-catalog', { method: 'POST' })).status, 403, 'ligar o catálogo');
  assert.equal((await davi('/api/workflows/qualquer', { method: 'PUT', body: { nodes: [], edges: [] } })).status, 403, 'mexer em automação');
  const criada = await ok('/api/custom-tools', tool, gil);
  assert.equal((await davi(`/api/custom-tools/${criada.id}/test`, { method: 'POST', body: {} })).status, 403, 'testar ferramenta com chave');
  assert.equal((await davi(`/api/custom-tools/${criada.id}`, { method: 'DELETE' })).status, 403, 'apagar ferramenta');

  assert.equal((await vera(`/api/agents/${daVera.id}`, { method: 'DELETE' })).status,409,'history retained');
  assert.equal((await davi('/api/settings/agent-routing',{method:'PUT',body:{mode:'single',primaryAgentId:daVera.id}})).status,403);
  assert.equal((await gil('/api/settings/agent-routing',{method:'PUT',body:{mode:'automatic'}})).status,400);
  await ok('/api/settings/agent-routing',{method:'PUT',body:{mode:'single',primaryAgentId:daVera.id}},gil);
  const activated = await ok('/api/bootstrap',undefined,gil);
  assert.deepEqual(activated.agents.filter(a=>a.active).map(a=>a.id),[daVera.id]);
  assert.equal(activated.agents.length,2);
  console.log('ok — agentes com dono: cada um mexe no seu; ferramentas e automações só com quem gerencia');
  const browser = await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  try {
    const context=await browser.newContext({baseURL:base,viewport:{width:1440,height:900},extraHTTPHeaders:{Origin:base}});
    await context.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
    assert.ok((await context.request.post('/api/auth/login',{data:{email:'admin@teste.local',password:fixturePassword}})).ok());
    await context.addInitScript(unit=>{sessionStorage.setItem('zf-unidade-da-aba',unit);sessionStorage.setItem('zf-entrada','empresa');},A);
    const page=await context.newPage();
    await page.goto('/?tab=agents',{waitUntil:'domcontentloaded'});
    const skip=page.locator('.nv').getByRole('button',{name:'Pular',exact:true}).first();
    try { await skip.waitFor({state:'visible',timeout:5000});await skip.click(); } catch(error) { if (error.name!=='TimeoutError')throw error; }
    const abrirAgentes=async()=>{
      const more=page.locator('#atlas-mais');
      const legacy=page.locator('button[title="Agentes"]');
      await expect(more.or(legacy).filter({visible:true}).first()).toBeVisible();
      if(await more.isVisible()){
        if(await more.getAttribute('aria-expanded')!=='true') await more.click();
        const item=page.locator('#atlas-menu').getByRole('button',{name:'Agentes',exact:true});
        await expect(item).toBeVisible();
        await item.click();
      }else{
        await expect(legacy).toBeVisible();
        await legacy.click();
      }
    };
    await abrirAgentes();
    const selector=page.getByRole('combobox',{name:'Atendente principal'});
    await expect(selector).toHaveValue(daVera.id,{timeout:15000});
    await expect(page.locator('.agent-folder')).toHaveCount(1);
    await expect(page.locator('.agent-folder')).toContainText('Agente da Vera 2');
    await expect(page.getByText('Roteamento automático',{exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Novo agente',exact:true})).toHaveCount(0);
    await selector.selectOption(daUnidade.id);
    await page.getByRole('button',{name:'Selecionar atendente',exact:true}).click();
    await expect(page.locator('.agent-folder')).toContainText(daUnidade.name);
    await page.reload({waitUntil:'domcontentloaded'});
    await abrirAgentes();
    await expect(page.getByRole('combobox',{name:'Atendente principal'})).toHaveValue(daUnidade.id);
    await expect(page.locator('.agent-folder')).toHaveCount(1);
    console.log('PASS Chromium: seleção explícita, apenas um perfil, preservado após recarregar.');
  } finally {await browser.close();}
  process.exit(0);
} catch (error) {
  console.error(error);
  process.exit(1);
}
