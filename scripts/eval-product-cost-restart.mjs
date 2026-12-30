import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startTestServer } from './lib/servidor-de-teste.mjs';

if(process.env.ZAPFLOW_COST_DISK_EVAL!=='1'||!existsSync('/.dockerenv'))throw new Error('Execute no container descartável sem rede com ZAPFLOW_COST_DISK_EVAL=1.');
const root=mkdtempSync(path.join(tmpdir(),'zapflow-product-cost-disk-'));
const env={ZAPFLOW_TEST_MEMORY:'0',ZAPFLOW_DATA_DIR:root,NODE_OPTIONS:'',ZAPFLOW_SEED_EXAMPLES:'0'};
let instance;
async function stop(){if(!instance)return;const base=instance.base;instance.stop();instance=undefined;for(let i=0;i<100;i++){try{await fetch(base+'/api/health',{signal:AbortSignal.timeout(100)});}catch{return;}await new Promise(r=>setTimeout(r,25));}throw new Error('fixture not stopped');}
try{
  instance=await startTestServer({env});
  async function product(name,cost){const r=await instance.api('/api/catalog/v3/products',{method:'POST',body:{name,price:50,...(cost===undefined?{}:{cost})}});assert.equal(r.status,201);return r.json.product;}
  const unknown=await product('EVAL custo ausente persistente'),zero=await product('EVAL custo zero persistente',0);
  await stop();instance=await startTestServer({env});
  const get=async id=>(await instance.api('/api/catalog/v3/products/'+id)).json.product;
  assert.deepEqual([(await get(unknown.id)).cost_known,(await get(unknown.id)).marginPct,(await get(zero.id)).cost_known,(await get(zero.id)).marginPct],[0,null,1,100]);
  console.log('PASS_PRODUCT_COST_RESTART');
}finally{await stop();rmSync(root,{recursive:true,force:true,maxRetries:3});}
