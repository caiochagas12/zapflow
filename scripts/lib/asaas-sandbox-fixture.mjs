import assert from 'node:assert/strict';
import path from 'node:path';
import QRCode from 'qrcode';

export function installAsaasSandboxFixture(base, {startId=0} = {}) {
  if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_CLARA_HOMOLOGATION_UNIT !== 'uni_clara_fixture' || !/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error('Fixture exclusiva de teste local.');
const customerId='cus_fixture_001';
process.env.ZAPFLOW_CLARA_ASAAS_SANDBOX_CUSTOMER_ID=customerId;
process.env.ZAPFLOW_CLARA_ASAAS_SANDBOX_TOKEN=['$aact','hmlg','fixture_only'].join('_');
const calls=[],payments=new Map();
let sequence=startId,created=0,confirmCalls=0,timeoutOnCreate=false,failWithoutCreate=false,timeoutOnGet=false,customerSafe=true,customerDocument='24971563792',qrMode='valid';
const response=body=>new Response(JSON.stringify(body),{status:200,headers:{'Content-Type':'application/json'}});
const realFetch=globalThis.fetch;
let modelCalls=0;
globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
  if(url.origin===base)return realFetch(input,init);
  if(url.origin!=='https://api-sandbox.asaas.com'){modelCalls++;throw new Error('Conexão externa bloqueada');}
  const method=init.method||'GET';const headers=new Headers(init.headers);
  assert.equal(headers.get('access_token'),process.env.ZAPFLOW_CLARA_ASAAS_SANDBOX_TOKEN);
  assert.equal(init.redirect,'error');assert.ok(headers.get('user-agent'));
  calls.push({method,path:url.pathname,query:url.search});
  if(method==='GET'&&url.pathname==='/v3/customers/'+customerId)return response({id:customerId,externalReference:'zapflow-clara-test',notificationDisabled:customerSafe,email:null,phone:null,mobilePhone:null,additionalEmails:null,cpfCnpj:customerDocument});
  if(method==='POST'&&url.pathname==='/v3/payments'){
    const b=JSON.parse(init.body);assert.equal(b.customer,customerId);assert.ok(['PIX','CREDIT_CARD'].includes(b.billingType));assert.equal(b.value,b.billingType==='PIX'?137.5:140);assert.ok(!b.creditCard&&!b.creditCardHolderInfo&&!b.installmentCount);
    assert.ok(b.externalReference);assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(b.dueDate));assert.ok(!b.email&&!b.phone&&!b.cpfCnpj);
    if(failWithoutCreate){failWithoutCreate=false;throw new Error('timeout antes de criar');}
    created++;
    const payment={id:'pay_fixture_'+(++sequence),customer:customerId,billingType:b.billingType,invoiceUrl:'https://sandbox.asaas.com/i/fixture_'+sequence,value:b.value,netValue:b.billingType==='CREDIT_CARD'?136.73:b.value,externalReference:b.externalReference,status:'PENDING',deleted:false,originalValue:null};
    payments.set(payment.id,payment);
    if(timeoutOnCreate){timeoutOnCreate=false;throw new Error('timeout após criar');}
    return response(payment);
  }
  if(method==='GET'&&url.pathname==='/v3/payments'){
    const data=[...payments.values()].filter(p=>p.externalReference===url.searchParams.get('externalReference')&&p.customer===url.searchParams.get('customer'));
    return response({data,hasMore:false,totalCount:data.length});
  }
  const match=url.pathname.match(/^\/v3\/payments\/(pay_fixture_\d+)$/);
  if(method==='GET'&&match){if(timeoutOnGet){timeoutOnGet=false;throw new Error('timeout consulta');}return response(payments.get(match[1]));}
  const qrMatch=url.pathname.match(/^\/v3\/payments\/(pay_fixture_\d+)\/pixQrCode$/);
  if(method==='GET'&&qrMatch){
    const data=payments.get(qrMatch[1]);assert.equal(data.status,'PENDING');
    const prefix='0002010102125204000053039865406137.505802BR5912SANDBOX TEST6006RECIFE6304';
    let crc=0xffff;for(const c of prefix){crc^=c.charCodeAt(0)<<8;for(let i=0;i<8;i++)crc=((crc&0x8000)?(crc<<1)^0x1021:crc<<1)&0xffff;}
    const payload=prefix+crc.toString(16).toUpperCase().padStart(4,'0');
    const encodedImage=(await QRCode.toDataURL(payload,{width:220,margin:2})).split(',')[1];
    return response({payload:qrMode==='payload'?'not-a-pix':qrMode==='crc'?payload.slice(0,-1)+(payload.endsWith('0')?'1':'0'):payload,encodedImage:qrMode==='image'?'bad':encodedImage,expirationDate:qrMode==='expired'?'2000-01-01 00:00:00':new Date(Date.now()+3600000).toISOString()});
  }
  const confirmMatch=url.pathname.match(/^\/v3\/sandbox\/payment\/(pay_fixture_\d+)\/confirm$/);
  if(method==='POST'&&confirmMatch){confirmCalls++;payments.get(confirmMatch[1]).status='RECEIVED';return response(payments.get(confirmMatch[1]));}
  throw new Error('Unexpected sandbox fixture request: '+method+' '+url.pathname);
};


return {customerId,calls,payments,get created(){return created},get confirmCalls(){return confirmCalls},get modelCalls(){return modelCalls},set timeoutOnCreate(value){timeoutOnCreate=value},set failWithoutCreate(value){failWithoutCreate=value},set timeoutOnGet(value){timeoutOnGet=value},set customerSafe(value){customerSafe=value},set customerDocument(value){customerDocument=value},set qrMode(value){qrMode=value}};
}

if (process.env.ZAPFLOW_CLARA_ASAAS_E2E_FIXTURE === '1') {
  const data = path.resolve(process.env.ZAPFLOW_DATA_DIR || '');
  if (path.basename(data) !== 'data' || !path.basename(path.dirname(data)).startsWith('zapflow-clara-asaas-visual-') || process.env.PORT !== '4197') throw new Error('Cópia de fixture descartável obrigatória.');
  installAsaasSandboxFixture('http://127.0.0.1:4197',{startId:1000});
}
