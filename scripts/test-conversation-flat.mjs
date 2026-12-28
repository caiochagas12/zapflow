import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t = await startTestServer();
let browser;
try {
  const ok = async (url, init, api = t.api) => {
    const response = await api(url, init);
    assert.equal(response.status, 200, response.text);
    return response.json;
  };
  const unidade = (await ok('/api/rede')).unidadeAtual.id;
  const cargoId = (await ok('/api/rede/cargos')).cargos.find(c => c.nome === 'Atendente').id;
  const pessoa = async (nome, email) => {
    const senha = 'SenhaForte123';
    const { pessoa } = await ok('/api/rede/pessoas', {method:'POST',body:{nome,email,senha,acessos:[{tipo:'unidade',alvoId:unidade,cargoId}]}});
    const api = t.novoCliente();
    assert.equal((await api.entrar(email,senha)).status,200);
    return {id:pessoa.id,api};
  };
  const ana = await pessoa('Ana fixture','ana-flat@fixture.test');
  const bia = await pessoa('Bia fixture','bia-flat@fixture.test');
  const fixture = async (name,phone) => (await ok('/api/contacts',{method:'POST',body:{name,phone}})).id;
  const alpha = await fixture('EVAL Lista Alfa','5511999028101');
  const beta = await fixture('EVAL Lista Beta','5511999028102');
  const gamma = await fixture('EVAL Lista Gama','5511999028103');
  const delta = await fixture('EVAL Lista Delta','5511999028104');
  await ok('/api/whatsapp/numeros',{method:'POST',body:{nome:'Número Fixture 1',cor:'#2563eb',provedor:'baileys'}});
  await ok('/api/whatsapp/numeros',{method:'POST',body:{nome:'Número Fixture 2',cor:'#9333ea',provedor:'baileys'}});
  assert.equal((await ok('/api/conversas/numeros')).numeros.length,2);
  const setor = (await ok('/api/conversas/setores',{method:'POST',body:{nome:'Setor Fixture',membros:[bia.id]}})).setor;
  await ok('/api/conversas/'+beta+'/atendimento',{method:'POST',body:{acao:'assumir'}},ana.api);
  await ok('/api/conversas/'+gamma+'/atendimento',{method:'POST',body:{acao:'assumir'}},bia.api);
  await ok('/api/conversas/'+delta+'/atendimento',{method:'POST',body:{acao:'setor',setorId:setor.id}});
  assert.equal((await ana.api('/api/contacts/'+gamma+'/messages')).status,403);
  assert.equal((await ana.api('/api/contacts/'+delta+'/messages')).status,403);

  browser = await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const abrir = async (api,viewport={width:1440,height:900}) => {
    const context = await browser.newContext({baseURL:t.base,viewport});
    await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await context.addCookies(api.cookies().split('; ').filter(Boolean).map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:t.base};}));
    const page = await context.newPage();
    await page.goto('/?tab=inbox',{waitUntil:'domcontentloaded'});
    await dismissOnboarding(page);
    return {context,page,list:page.getByRole('region',{name:'Lista de conversas'})};
  };
  const {context,page,list} = await abrir(t.api);
  const fila = name => list.getByRole('button').filter({hasText:name});
  for(const name of ['EVAL Lista Alfa','EVAL Lista Beta','EVAL Lista Gama','EVAL Lista Delta']) await expect(fila(name)).toBeVisible();
  await expect(list.getByRole('navigation',{name:'Setores'})).toHaveCount(0);
  await expect(list.getByRole('tablist',{name:'Quais conversas mostrar'})).toHaveCount(0);
  await expect(list.getByRole('group',{name:'Filtrar por número'})).toHaveCount(0);
  const busca = list.getByPlaceholder('Buscar por nome ou telefone...');
  await busca.fill('Lista Gama');
  await expect(fila('EVAL Lista Gama')).toBeVisible();
  await expect(fila('EVAL Lista Alfa')).toHaveCount(0);
  await busca.fill('5511999028101');
  await expect(fila('EVAL Lista Alfa')).toBeVisible();
  await expect(fila('EVAL Lista Gama')).toHaveCount(0);
  await busca.fill('');
  await expect(fila('EVAL Lista Delta')).toBeVisible();
  await fila('EVAL Lista Beta').click();
  await expect(page.getByRole('region',{name:'Mensagens'}).locator('.composer-bar')).toBeVisible();
  await expect(page.getByRole('complementary',{name:'Perfil do contato'}).getByText('EVAL Lista Beta')).toBeVisible();
  await expect(list.getByRole('button',{name:'Respostas automáticas'})).toBeVisible();
  await expect(list.getByRole('button',{name:'Adicionar contato'})).toBeVisible();
  await list.getByRole('button',{name:'Configurar atendimento'}).click();
  const settings = page.getByRole('dialog',{name:'Setores do atendimento'});
  await expect(settings).toBeVisible();
  await expect(settings.getByRole('switch',{name:'Distribuição automática'})).toBeVisible();
  await settings.getByRole('button',{name:'Fechar',exact:true}).click();
  await expect(settings).toHaveCount(0);
  const presenca = list.getByRole('button',{name:/Disponível para atendimento|Ausente do atendimento/});
  const antes = await presenca.getAttribute('aria-pressed');
  assert.ok(antes === 'true' || antes === 'false');
  await presenca.click();
  await expect(presenca).toHaveAttribute('aria-pressed',antes === 'true' ? 'false' : 'true');
  await context.close();

  const restrito = await abrir(ana.api);
  const no = name => restrito.list.getByRole('button').filter({hasText:name});
  await expect(no('EVAL Lista Alfa')).toBeVisible();
  await expect(no('EVAL Lista Beta')).toBeVisible();
  await expect(no('EVAL Lista Gama')).toHaveCount(0);
  await expect(no('EVAL Lista Delta')).toHaveCount(0);
  await expect(restrito.list.getByRole('button',{name:'Configurar atendimento'})).toHaveCount(0);
  await expect(restrito.list.getByRole('navigation',{name:'Setores'})).toHaveCount(0);
  await expect(restrito.list.getByRole('tablist',{name:'Quais conversas mostrar'})).toHaveCount(0);
  await restrito.context.close();

  const celular = await abrir(t.api,{width:390,height:844});
  await expect(celular.list.getByRole('button').filter({hasText:'EVAL Lista Alfa'})).toBeVisible();
  await celular.list.getByRole('button').filter({hasText:'EVAL Lista Alfa'}).click();
  const mensagens = celular.page.getByRole('region',{name:'Mensagens'});
  await expect(mensagens.locator('.composer-bar')).toBeVisible();
  await mensagens.getByRole('button',{name:/Conversas/}).click();
  await expect(celular.list).toBeVisible();
  await celular.context.close();
  console.log('PASS: lista única autorizada, busca, abertura, gestão, presença e retorno no celular.');
} finally {
  await browser?.close();
  t.stop();
}
