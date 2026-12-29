import assert from 'node:assert/strict';
import { startLegacyTestServer } from './lib/servidor-legado-teste.mjs';
const t = await startLegacyTestServer();
const {localDate} = await import('../server/db.mjs');
const ok = async (path, init, client=t.api) => {const r=await client(path,init);assert.ok(r.status<300,`${path}: ${r.status} ${r.text}`);return r.json;};
const post = (path,body,headers={}) => ok(path,{method:'POST',body,headers});
try {
 const rede=await ok('/api/rede'), A=rede.unidadeAtual.id;
 const day=n=>new Date(Date.parse(localDate()+'T12:00:00Z')-n*86400000).toISOString();
 let phone=5511988800010;
 const contact=async(name,unit=A)=>post('/api/contacts',{name:'EVAL Compradores '+name,phone:String(phone++)},{'x-zapflow-unidade':unit});
 const order=async(c,age,unit=A)=>{const o=(await post('/api/orders',{contact_id:c.id,customer_name:c.name,items:[{item_name:'Fixture',quantity:2,unit_price:12}]},{'x-zapflow-unidade':unit})).order;t.legado(unit,db=>db.prepare('UPDATE orders SET created_at=? WHERE id=?').run(day(age),o.id));return o;};
 const lead=await contact('lead'), cancelled=await contact('cancelado'), allCancelled=await contact('itens cancelados'), active=await contact('59'), boundary=await contact('60'), old=await contact('61'), latest=await contact('última válida'), sameName=await contact('homônimo');
 const c1=await order(cancelled,1); t.legado(A,db=>db.prepare("UPDATE orders SET op_stage='cancelado' WHERE id=?").run(c1.id));
 const c2=await order(allCancelled,1); t.legado(A,db=>db.prepare('UPDATE order_lines SET cancelled_qty=ordered_qty WHERE order_id=?').run(c2.id));
 await order(active,59);await order(boundary,60);await order(old,61);await order(latest,61);const recentCancelled=await order(latest,0);t.legado(A,db=>{db.prepare("UPDATE orders SET op_stage='cancelado' WHERE id=?").run(recentCancelled.id);db.prepare('UPDATE contacts SET last_message_at=? WHERE id=?').run(day(0),latest.id);});
 // Pedido de balcão sem vínculo não autoriza adivinhar identidade por nome.
 await post('/api/orders',{customer_name:sameName.name,items:[{item_name:'Fixture balcão',quantity:1,unit_price:12}]});
 const boot=await ok('/api/bootstrap');
 if (!boot.customerPurchases) {
   const {calcularCiclo}=await import('../server/carteira.mjs');
   const oldCycle=t.legado(A,db=>Object.fromEntries([['lead',lead],['cancelled',cancelled],['allCancelled',allCancelled],['59',active],['60',boundary],['61',old],['latest',latest]].map(([label,c])=>[label,calcularCiclo(db.prepare('SELECT * FROM contacts WHERE id=?').get(c.id))])));
   console.log('LEGACY_CUSTOMER_PURCHASE_OBSERVED',JSON.stringify({visibleLead:boot.contacts.some(c=>c.id===lead.id), visibleCancelled:boot.contacts.some(c=>c.id===cancelled.id),oldCycle}));
 }
 assert.ok(boot.customerPurchases,'RED_CUSTOMER_PURCHASE_VIEW');
 const v=boot.customerPurchases; assert.equal(v.available,true);assert.equal(v.inactiveDays,60);
 for(const c of [lead,cancelled,allCancelled,sameName]) {assert.ok(!v.byContact[c.id]);assert.ok(boot.contacts.some(x=>x.id===c.id));}
 for(const [c,days,status] of [[active,59,'ativo'],[boundary,60,'inativo'],[old,61,'inativo'],[latest,61,'inativo']]) {const p=v.byContact[c.id];assert.equal(p.status,status);assert.equal(p.daysSincePurchase,days);assert.equal(p.orderCount,1);assert.equal(p.lastPurchaseDate,day(days).slice(0,10));}
 console.log('PASS_CUSTOMER_PURCHASE_RULES');
 await order(lead,0);assert.equal((await ok('/api/bootstrap')).customerPurchases.byContact[lead.id].status,'ativo');
 const second=await order(lead,0);assert.equal((await ok('/api/bootstrap')).customerPurchases.byContact[lead.id].orderCount,2);
 await post('/api/kanban/move',{board:'operational',entityId:second.id,toStage:'cancelado'});assert.equal((await ok('/api/bootstrap')).customerPurchases.byContact[lead.id].orderCount,1);
 t.legado(A,(_db,setSetting)=>setSetting('ajustes_v2',{'clientes.inativo_dias':61,'carteira.inativo_dias':180}));
 const changed=(await ok('/api/bootstrap')).customerPurchases;assert.equal(changed.inactiveDays,61);assert.equal(changed.byContact[boundary.id].status,'ativo');assert.equal(changed.byContact[old.id].status,'inativo');
 const B=(await post('/api/rede/unidades',{empresaId:rede.empresaAtual.id,nome:'EVAL Filial'})).unidade.id;
 const b=await contact('filial',B);await order(b,59,B);const branch=(await ok('/api/bootstrap',{headers:{'x-zapflow-unidade':B}})).customerPurchases;
 assert.equal(branch.inactiveDays,60);assert.equal(branch.byContact[b.id].status,'ativo');assert.ok(!branch.byContact[lead.id]);assert.ok(!(await ok('/api/bootstrap')).customerPurchases.byContact[b.id]);
 console.log('PASS_CUSTOMER_PURCHASE_REFRESH_UNIT');
 const cargos=(await ok('/api/rede/cargos')).cargos;
 const role=async(name,permissoes)=>(await post('/api/rede/cargos',{nome:name,icone:'package',cor:'#2563eb',permissoes})).cargo;
 const restricted=await role('EVAL compradores restrito',{...cargos.find(c=>c.nome==='Vendedor').permissoes,alcance:{clientes:'meus',funil:'meus'}});
 const clientsOnly=await role('EVAL compradores sem pedidos',{modulos:{clientes:['ver','criar']},alcance:{clientes:'unidade'},verValores:false,nivel:4});
 const person=async(label,cargo)=>{const email=label+'@fixture.test';await post('/api/rede/pessoas',{nome:label,email,senha:'SenhaForte123',acessos:[{tipo:'unidade',alvoId:A,cargoId:cargo.id}]});const cli=t.novoCliente();assert.equal((await cli.entrar(email,'SenhaForte123')).status,200);return cli;};
 const limited=await person('limitado',restricted), noc=await person('somenteclientes',clientsOnly), recep=await person('recepcao',cargos.find(c=>c.nome==='Recepcionista'));
 const uid=(await ok('/api/auth/status',undefined,limited)).user.id;await post(`/api/contacts/${active.id}/vendedor`,{vendedor_id:uid,motivo:'fixture'});
 const scoped=(await ok('/api/bootstrap',undefined,limited)).customerPurchases;assert.equal(scoped.available,true);assert.equal(scoped.byContact[active.id].status,'ativo');assert.ok(!scoped.byContact[old.id]);
 const unavailable=await ok('/api/bootstrap',undefined,noc);assert.equal(unavailable.customerPurchases.available,false);assert.deepEqual(unavailable.customerPurchases.byContact,{});assert.ok(unavailable.contacts.some(c=>c.id===lead.id));
 const reception=(await ok('/api/bootstrap',undefined,recep)).customerPurchases;assert.equal(reception.available,true);assert.ok(reception.byContact[lead.id]);
 console.log('PASS_CUSTOMER_PURCHASE_ACL');console.log('PASS_CUSTOMER_PURCHASE_STATUS 3/3');
} finally { t.stop(); }