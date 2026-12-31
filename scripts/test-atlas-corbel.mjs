import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { join } from 'node:path';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { dismissOnboarding } from './lib/e2e-onboarding.mjs';

const t = await startTestServer({ env: { ZAPFLOW_SEED_EXAMPLES: '0' } });
let browser;
const directCounts=new Map();
const requestPath=url=>new URL(url,'http://fixture.local').pathname.replace(/\/(?:ord_|ct_|cli_|c_)[a-z0-9_-]+/gi,'/:synthetic-id');
const record=(map,path)=>map.set(path,(map.get(path)||0)+1);
const total=map=>[...map.values()].reduce((sum,count)=>sum+count,0);
const ok = async (url, init, api = t.api) => {
  record(directCounts,requestPath(url));
  const r = await api(url, init);
  assert.ok(r.status < 300, r.text);
  return r.json;
};
const curto = v => Math.abs(v || 0) >= 1e6 ? 'R$ ' + (v / 1e6).toFixed(1).replace('.', ',') + ' mi' : Math.abs(v || 0) >= 1e4 ? 'R$ ' + Math.round(v / 1e3) + ' mil' : Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
try {
  const unidade = (await ok('/api/rede')).unidadeAtual.id;
  const cargo = (await ok('/api/rede/cargos')).cargos.find(c => c.nome === 'Recepcionista');
  assert.equal(cargo.permissoes.verValores, false);
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome:'Recepção fixture', email:'recepcao@atlas.fixture', senha:'SenhaForte123', acessos:[{tipo:'unidade',alvoId:unidade,cargoId:cargo.id}] } });
  const restricted = t.novoCliente();
  assert.equal((await restricted.entrar('recepcao@atlas.fixture','SenhaForte123')).status,200);
  const cliente = await ok('/api/contacts',{method:'POST',body:{name:'Cliente sintético com nome longo para conferir legibilidade',phone:'5511999008721',deal_value:1200}});
  await ok('/api/contacts/'+cliente.id+'/automation',{method:'POST',body:{paused:true,hours:2}});
  await ok('/api/contacts/'+cliente.id+'/send',{method:'POST',body:{mode:'simulate_client',text:'Mensagem sintética do painel'}});
  await ok('/api/orders',{method:'POST',body:{contact_id:cliente.id,customer_name:cliente.name,payment_terms:'upfront_50',initial_received_cents:12000,payment_method:'pix',items:[{item_name:'Caneca fixture',quantity:5,unit_price:48}]}});
  browser = await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const artifactDir = process.env.ZAPFLOW_EVAL_ARTIFACT_DIR;
  const failures = [];
  const metricsByPeriod=new Map();
  const finish=async ({context,counts,baseline,started},name,wait=false)=>{
    await context.close();
    const closed=total(counts);
    const direct=new Map([...directCounts].map(([k,v])=>[k,v-(baseline.get(k)||0)]).filter(([,v])=>v>0));
    const elapsed=Date.now()-started;
    assert.ok(closed+total(direct)<400,'uma jornada sintética isolada não pode esgotar o limite de 400 requisições');
    console.log('ATLAS_JOURNEY',JSON.stringify({name,elapsedMs:elapsed,browser:closed,direct:total(direct),byRoute:Object.fromEntries(counts),directByRoute:Object.fromEntries(direct)}));
    if(wait){
      await new Promise(resolve=>setTimeout(resolve,61000));
      assert.equal(total(counts),closed,'contexto fechado não continua emitindo requests');
    }
  };
  const open = async (api, width, theme, podeRepetir=true) => {
    const context = await browser.newContext({baseURL:t.base,viewport:{width,height:960},reducedMotion:'reduce'});
    const counts=new Map(),baseline=new Map(directCounts),started=Date.now();
    context.on('request',r=>{const path=requestPath(r.url());if(path.startsWith('/api/'))record(counts,path)});
    await context.route('**/*',r=>new URL(r.request().url()).origin===t.base?r.continue():r.abort());
    await context.addCookies(api.cookies().split('; ').filter(Boolean).map(pair=>{const i=pair.indexOf('=');return {name:pair.slice(0,i),value:pair.slice(i+1),url:t.base};}));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(theme=>{localStorage.setItem('zapflow-theme',theme);sessionStorage.setItem('zf-entrada','empresa');},theme);
    const initial=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/bootstrap'&&r.request().method()==='GET');
    await page.goto('/?tab=dashboard');
    const first=await initial;
    if(first.status()===429){
      const {retryAfterSeconds}=await first.json();
      assert.ok(podeRepetir&&Number.isInteger(retryAfterSeconds)&&retryAfterSeconds>0&&retryAfterSeconds<=60,'limite real de bootstrap; uma repetição limitada');
      await expect(page.getByRole('button',{name:'Tentar de novo',exact:true})).toBeVisible();
      await finish({context,counts,baseline,started},'retry-'+width+'-'+theme,true);
      return open(api,width,theme,false);
    }
    assert.equal(first.status(),200);
    await dismissOnboarding(page);
    const painel=page.getByRole('region',{name:'Painel da unidade'});
    await expect(painel).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    return {context,page,painel,errors,counts,baseline,started};
  };
  for (const [width,theme] of [[1917,'light'],[1440,'light'],[1440,'dark'],[390,'light'],[320,'dark']]) {
    const journey=await open(t.api,width,theme),{context,page,painel,errors}=journey;
    const filtros=painel.getByRole('group',{name:'Período'});
    await expect(filtros.getByRole('button',{name:'30 dias'})).toHaveAttribute('aria-pressed','true');
    const receita=painel.locator('article').filter({has:page.getByRole('heading',{name:'Receita',exact:true})});
    const recebido=painel.locator('article').filter({has:page.getByRole('heading',{name:/Recebido em [0-9]+ dias/})});
    const consumoIA=painel.locator('article').filter({has:page.getByRole('heading',{name:'Consumo de IA',exact:true})});
    const atendimento=painel.locator('article').filter({has:page.getByRole('heading',{name:'Atendimento',exact:true})});
    for (const dias of [30,7,90,30]) {
      if(!metricsByPeriod.has(dias)) metricsByPeriod.set(dias,(await ok('/api/bootstrap?days='+dias)).unifiedMetrics);
      const metrics=metricsByPeriod.get(dias);
      assert.equal(metrics.finance.receivedBrl,120,'fixture registra entrada real em dados sintéticos');
      if(dias!==30 || await filtros.getByRole('button',{name:'30 dias'}).getAttribute('aria-pressed')!=='true') {
        const response=page.waitForResponse(r=>r.url().includes('/api/bootstrap?days='+dias));
        const opcao=filtros.getByRole('button',{name:dias+' dias'});
        await opcao.focus();
        await expect(opcao).toBeFocused();
        await opcao.press('Enter');
        await response;
      }
      await expect(filtros.getByRole('button',{name:dias+' dias'})).toHaveAttribute('aria-pressed','true');
      await expect(recebido.getByRole('heading')).toHaveText('Recebido em '+dias+' dias');
      await expect(recebido.locator('.ci-numero strong, .atlas-metric')).toHaveText(curto(metrics.finance.receivedBrl));
      await expect(receita.locator('.ci-numero strong, .atlas-metric')).toHaveText(curto(metrics.finance.billedBrl));
      await expect(receita).toContainText('Faturado em '+dias+' dias');
      await expect(painel.locator('.atlas-gauge')).toContainText('Saldo disponível de '+curto(metrics.finance.accountsBalanceBrl));
      await expect(consumoIA.locator('.ci-numero strong, .atlas-metric')).toHaveText(metrics.finance.aiCostBrl != null ? metrics.finance.aiCostBrl.toLocaleString('pt-BR',{style:'currency',currency:'BRL',minimumFractionDigits:2,maximumFractionDigits:4}) : 'Indisponível');
      await expect(atendimento.locator('.ci-numero strong, .atlas-metric')).toHaveText(String(metrics.conversations.awaitingReplyCount));
      const series = await painel.locator('.atlas-chart').count() ? painel.locator('.atlas-bar') : recebido.locator('.ci-barra');
      await expect(series).toHaveCount(metrics.finance.activitySeries7d.length);
    }
    await expect(painel.getByRole('heading',{name:'Pede atenção'})).toBeVisible();
    await expect(painel.getByRole('heading',{name:'Saúde do sistema'})).toBeVisible();
    await expect(painel.getByText(cliente.name,{exact:true})).toBeVisible();
    for (const name of ['Relatório Executivo PDF','APIs','Novo pedido','Atualizar','Sair da conta','Abrir meu perfil']) await expect(page.locator('.moldura,.atlas-toolbar,.atlas-header,.atlas-dock').getByRole('button',{name,exact:true})).toBeVisible();
    await filtros.getByRole('button',{name:'30 dias'}).evaluate(el=>el.blur());
    if(artifactDir) await page.screenshot({path:join(artifactDir,'owner-'+width+'-'+theme+'.png'),fullPage:true});
    const layoutNovo=await painel.locator('.atlas-kpis').count()>0;
    if (!layoutNovo) failures.push(width+' '+theme+': composição Corbel ausente');
    if(layoutNovo) {
      await expect(painel.getByRole('heading',{name:'Margem operacional'})).toBeVisible();
      await expect(painel.getByRole('heading',{name:'Recebimentos'})).toBeVisible();
      await expect(painel.getByText('Últimos 7 dias',{exact:true})).toBeVisible();
      await expect(painel.getByRole('heading',{name:'Conversão'})).toHaveCount(0);
      await expect(painel.getByRole('heading',{name:'Funil por etapa'})).toHaveCount(0);
      const labels=painel.locator('.atlas-tile h3');
      await expect(labels).toHaveText(['Receita','Recebido em 30 dias','Consumo de IA','Atendimento']);
      const labelGeometry=await labels.evaluateAll(els=>els.map(el=>({text:el.textContent,scroll:el.scrollWidth,client:el.clientWidth})));
      assert.ok(labelGeometry.every(l=>l.scroll<=l.client+1),JSON.stringify(labelGeometry));
      const tiles=painel.locator('.atlas-tile');
      await expect(tiles).toHaveCount(4);
      const colors=await tiles.evaluateAll(els=>els.map(el=>getComputedStyle(el).backgroundColor));
      assert.equal(new Set(colors).size,4,'quatro superfícies monocromáticas distintas');
      const bodyOverflow=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
      assert.ok(bodyOverflow.scroll<=bodyOverflow.width+1,JSON.stringify(bodyOverflow));
      const dock=page.getByRole('navigation',{name:'Atalhos do painel'});
      await expect(dock).toBeVisible();
      const dockBox=await dock.boundingBox();
      assert.ok(width>1024 ? dockBox.width<=61 && dockBox.height>200 : dockBox.width<=width-24, 'dock compacto: '+JSON.stringify(dockBox));
      const avisos=dock.getByRole('button',{name:/^Avisos/});
      await expect(avisos).toBeVisible();
      const unread=(await ok('/api/avisos')).naoLidos;
      await expect(dock.locator('.sino-num')).toHaveCount(unread>0?1:0);
      await avisos.click();
      await expect(avisos).toHaveAttribute('aria-expanded','true');
      await expect(dock.locator('.sino-caixa')).toBeVisible();
      const popupBox=await dock.locator('.sino-caixa').boundingBox();
      assert.ok(popupBox.x>=-1 && popupBox.x+popupBox.width<=width+1,'Avisos fica dentro da área visível '+JSON.stringify({width,popupBox}));
      await page.keyboard.press('Escape');
      await expect(avisos).toHaveAttribute('aria-expanded','false');
      const other=theme==='dark'?'light':'dark';
      await dock.getByRole('button',{name:theme==='dark'?'Tema claro':'Tema escuro'}).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme',other);
      await dock.getByRole('button',{name:theme==='dark'?'Tema escuro':'Tema claro'}).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
      const nav=page.getByRole('navigation',{name:'Navegação do painel'});
      const mais=page.locator('#atlas-mais');
      await expect(mais).toBeVisible();
      await mais.focus();
      await mais.press('Enter');
      await expect(mais).toHaveAttribute('aria-expanded','true');
      const menu=page.getByRole('navigation',{name:'Menu principal'});
      for(const label of ['Clientes','Pedidos','Catálogo','Financeiro','Conversas','Produção']) await expect(menu.getByRole('button',{name:label,exact:true})).toHaveCount(0);
      await expect(menu.getByRole('button',{name:'Orçamentos',exact:true})).toBeVisible();
      await expect(page.locator('main')).not.toHaveAttribute('inert','');
      await page.keyboard.press('Escape');
      await expect(mais).toHaveAttribute('aria-expanded','false');
      await expect(page.locator('main')).not.toHaveAttribute('inert','');
      await expect(mais).toBeFocused();
      if(width===1440 && theme==='light') {
        for (const [nome,titulo] of [['Pedidos','Pedidos'],['Catálogo','Catálogo'],['Clientes','Clientes'],['Financeiro','Financeiro'],['Conversas','Conversas'],['Produção','Produção']]) {
          await nav.getByRole('button',{name: new RegExp('^'+nome+'(?: [0-9]+)?$')}).click();
          await expect(page.getByRole('heading',{name:titulo,exact:true,level:1})).toBeVisible();
          await page.goto('/?tab=dashboard');
          await expect(nav).toBeVisible();
        }
        await expect(dock.getByRole('button',{name:'Início operacional',exact:true})).toHaveCount(0);
        for (const [nome,titulo] of [['Configurações','Configurações'],['Consulta','Consulta']]) {
          await dock.getByRole('button',{name:nome,exact:true}).click();
          await expect(page.getByRole('heading',{name:titulo,exact:true,level:1})).toBeVisible();
          await page.goto('/?tab=dashboard');
          await expect(nav).toBeVisible();
        }
        const topo=page.locator('.atlas-toolbar,.atlas-header');
        const refresh=page.waitForResponse(r=>r.url().includes('/api/bootstrap?days='));
        await topo.getByRole('button',{name:'Atualizar',exact:true}).click();
        await refresh;
        await topo.getByRole('button',{name:'Abrir meu perfil'}).click();
        await expect(page.getByRole('dialog',{name:'Meu perfil'})).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog',{name:'Meu perfil'})).toHaveCount(0);
        await topo.getByRole('button',{name:'APIs'}).click();
        await expect(page.getByRole('heading',{name:/^(Consulta|Agentes)$/,level:1})).toBeVisible();
        await page.goto('/?tab=dashboard');
        await expect(nav).toBeVisible();
        const pdf=page.waitForEvent('popup');
        await topo.getByRole('button',{name:'Relatório Executivo PDF'}).click();
        const relatorio=await pdf;
        await expect(relatorio.locator('body')).toContainText('Relatório Executivo');
        await relatorio.close();
        await topo.getByRole('button',{name:'Novo pedido'}).click();
        await expect(page.locator('form.kb-new-order')).toBeVisible();
        await page.goto('/?tab=dashboard');
        await expect(nav).toBeVisible();
        for (const [nome,destino] of [['Orçamentos','proposals'],['Integrações','connections']]) {
          await mais.click();
          await expect(menu.getByRole('button',{name:nome,exact:true})).toBeVisible();
          await expect(menu.getByRole('button',{name:'Automação',exact:true})).toHaveCount(0);
          await menu.getByRole('button',{name:nome,exact:true}).click();
          await expect(page).toHaveURL(url=>destino==='connections'?url.searchParams.get('tab')==='settings'&&url.searchParams.get('section')==='provedores':url.searchParams.get('tab')===destino);
          if(nome !== 'Orçamentos') {
            const oldHeading=page.getByRole('heading',{name:nome,exact:true,level:1}),heading=page.getByRole('heading',{name:'Configuração',exact:true,level:1});
            await expect(oldHeading.or(heading)).toBeVisible();
            if(await oldHeading.isVisible())console.log('RED_UI_PROVIDER_HEADING_OLD',width);
            await expect(heading).toBeVisible();
          }
          if(await nav.isVisible()) await nav.getByRole('button',{name:'Dashboard',exact:true}).click();
          else await page.goto('/?tab=dashboard');
          await expect(nav).toBeVisible();
          await expect(page.getByRole('region',{name:'Painel da unidade'})).toBeVisible();
        }
      }
    }
    await expect(recebido.getByRole('button',{name:/Abrir Recebido em/})).toBeVisible();
    await expect(consumoIA.getByRole('button',{name:'Abrir Consumo de IA'})).toBeVisible();
    await expect(atendimento.getByRole('button',{name:'Abrir Atendimento'})).toBeVisible();
    if(width===1440 && theme==='light') {
      await atendimento.getByRole('button',{name:'Abrir Atendimento'}).click();
      await expect(page.getByRole('region',{name:'Lista de conversas'})).toBeVisible();
    }
    assert.deepEqual(errors,[]);
    await finish(journey,'owner-'+width+'-'+theme,width===1440&&theme==='light');
  }
  const journey=await open(restricted,390,'light'),{context,page,painel,errors}=journey;
  await expect(painel.getByRole('heading',{name:'Receita'})).toHaveCount(0);
  await expect(painel.getByRole('heading',{name:/Recebido em/})).toHaveCount(0);
  await expect(painel.getByRole('heading',{name:'Consumo de IA'})).toHaveCount(0);
  await expect(painel.getByRole('heading',{name:'Saúde do sistema'})).toHaveCount(0);
  assert.ok(!(await painel.innerText()).includes('R$'),'cargo sem acesso financeiro não vê valores');
  if(await page.locator('.atlas-dock').count()) {
    await expect(page.getByRole('navigation',{name:'Atalhos do painel'}).getByRole('button',{name:'Tema escuro'})).toBeVisible();
    await expect(page.getByRole('navigation',{name:'Navegação do painel'}).getByRole('button',{name:'Financeiro'})).toHaveCount(0);
  }

  if(artifactDir) await page.screenshot({path:join(artifactDir,'restricted-390-light.png'),fullPage:true});
  assert.deepEqual(errors,[]);
  await page.locator('.moldura,.atlas-header').getByRole('button',{name:'Sair da conta'}).click();
  await expect(page.getByRole('button',{name:'Entrar no ZapFlow'})).toBeVisible();
  await finish(journey,'restricted-390-light');
  assert.deepEqual(failures,[],'RED_ATLAS_CORBEL: estrutura visual aprovada ausente');
  console.log('PASS: painel Corbel, métricas com bootstrap, acesso, navegação, foco, tema e geometria preservados.');
} finally {
  await browser?.close();
  t.stop();
}
