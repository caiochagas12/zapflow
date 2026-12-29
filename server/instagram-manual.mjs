import crypto from 'node:crypto';
import express from 'express';
import { db, aoAbrirUnidade, naUnidade, unidadeAtualId, uid } from './db.mjs';
import { redeDb, ehDono, podeAbrirUnidade } from './rede.mjs';
import { permissoesNaUnidade, pode, alcanceNoModulo } from './permissoes.mjs';
import { encryptSecret, decryptSecret } from './garimpo-system.mjs';

const WINDOW = 24 * 60 * 60 * 1000;
const TTL = 10 * 60 * 1000;
const GRAPH = 'https://graph.facebook.com/v27.0';
const bad = (status, message, code = 'INSTAGRAM_ERROR') => { throw Object.assign(new Error(message), { status, code }); };
const validId = value => typeof value === 'string' && /^[0-9]{1,40}$/.test(value);
const validMid = value => typeof value === 'string' && value.length > 0 && value.length <= 512;
const random = () => crypto.randomBytes(32).toString('base64url');
const equal = (a,b) => typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a)===Buffer.byteLength(b) && crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
const tokenSeal = value => encryptSecret(JSON.stringify(value));
function tokenOpen(sealed) {
  if (typeof sealed !== 'string' || !sealed.startsWith('enc:v1:')) bad(409,'Reconecte o Instagram.','INSTAGRAM_RECONNECT');
  try { return JSON.parse(decryptSecret(sealed)); } catch { bad(409,'Reconecte o Instagram.','INSTAGRAM_RECONNECT'); }
}
redeDb.exec(`CREATE TABLE IF NOT EXISTS instagram_bindings (
 account_id TEXT PRIMARY KEY, unit_id TEXT UNIQUE NOT NULL, business_id TEXT NOT NULL, account_name TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL, token_enc TEXT NOT NULL DEFAULT '', expires_at INTEGER,
 connected_at INTEGER NOT NULL);
`);
redeDb.prepare("UPDATE instagram_bindings SET status='reconnect',token_enc='' WHERE status='pending'").run();
aoAbrirUnidade(() => db.exec(`
 CREATE TABLE IF NOT EXISTS instagram_conversations (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, sender_id TEXT NOT NULL,
 last_inbound_ms INTEGER NOT NULL DEFAULT 0, last_message_ms INTEGER NOT NULL DEFAULT 0,
 UNIQUE(account_id,sender_id));
 CREATE TABLE IF NOT EXISTS instagram_messages (
 id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES instagram_conversations(id),
 account_id TEXT NOT NULL, provider_mid TEXT, request_id TEXT, direction TEXT NOT NULL,
 body TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, actor_id TEXT, timestamp_ms INTEGER NOT NULL,
 UNIQUE(account_id,provider_mid), UNIQUE(account_id,request_id));
 CREATE INDEX IF NOT EXISTS instagram_messages_conversation_idx ON instagram_messages(conversation_id,timestamp_ms,id);
 UPDATE instagram_messages SET status='uncertain' WHERE status='pending';
`));

export function instagramConfig(env=process.env) {
  return { enabled:env.ZAPFLOW_INSTAGRAM_ENABLED==='1', appId:env.ZAPFLOW_INSTAGRAM_APP_ID||'', configId:env.ZAPFLOW_INSTAGRAM_CONFIG_ID||'', appSecret:env.ZAPFLOW_INSTAGRAM_APP_SECRET||'', verifyToken:env.ZAPFLOW_INSTAGRAM_VERIFY_TOKEN||'', redirectUri:env.ZAPFLOW_INSTAGRAM_REDIRECT_URI||'' };
}
function configured(c) {
  try { const u=new URL(c.redirectUri); return c.enabled===true && validId(c.appId) && validId(c.configId) && c.appSecret.length>=16 && c.verifyToken.length>=16 && u.protocol==='https:' && u.pathname==='/instagram/callback' && !u.username && !u.password && !u.search && !u.hash; } catch { return false; }
}
function providerFailure(kind) { return Object.assign(new Error('Falha do provedor Instagram.'),{ kind }); }
export function createInstagramTransport(config, fetcher=(...args)=>fetch(...args)) {
  async function request(resource,{method='GET',token,query={},body}={}) {
    const url=new URL(`${GRAPH}/${resource}`);
    for(const [k,v] of Object.entries(query)) url.searchParams.set(k,String(v));
    let response, payload;
    try { response=await fetcher(url,{method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(12000)}); payload=response.status===401?null:await response.json(); } catch { throw providerFailure('uncertain'); }
    if (!response.ok || payload?.error) throw providerFailure(response.status===401 || payload?.error?.code===190?'revoked':response.status>=400&&response.status<500?'rejected':'uncertain');
    return payload;
  }
  return {
    exchange: code=>request('oauth/access_token',{query:{client_id:config.appId,client_secret:config.appSecret,code,redirect_uri:config.redirectUri}}),
    business: token=>request('me',{token,query:{fields:'client_business_id'}}),
    accounts: token=>request('me/assigned_instagram_accounts',{token,query:{fields:'id,username',limit:100}}),
    subscribe: (account,token)=>request(`${account}/subscribed_apps`,{method:'POST',token,query:{subscribed_fields:'messages'}}),
    unsubscribe: (account,token)=>request(`${account}/subscribed_apps`,{method:'DELETE',token}),
    send: (account,sender,text,token)=>request(`${account}/messages`,{method:'POST',token,body:{recipient:{id:sender},message:{text}}}),
  };
}
function actor(req, ownerOnly=false, write=false) {
  const user=req.authUser, unit=req.unidadeId;
  if(req.authType!=='session'||!user?.id||!unit||req.verComoPor||!redeDb.prepare('SELECT 1 FROM auth_users WHERE id=? AND ativo=1').get(user.id)||!podeAbrirUnidade(user,unit)) bad(403,'Acesso não autorizado.');
  if(ehDono(user))return {userId:user.id,unit};
  if(ownerOnly)bad(403,'Somente o proprietário conecta Instagram.');
  const perm=permissoesNaUnidade(user.id,unit);
  if(alcanceNoModulo(perm,'conversas')!=='unidade'||!pode(perm,'conversas','ver')||(write&&!pode(perm,'conversas','editar')))bad(403,'Conversa fora do alcance permitido.');
  return {userId:user.id,unit};
}
const bindingFor=unit=>redeDb.prepare('SELECT * FROM instagram_bindings WHERE unit_id=?').get(unit);
const publicBinding=b=>b?{accountId:b.account_id,username:b.account_name,status:b.status,expiresAt:b.expires_at}:null;
const unitActive=unit=>Boolean(redeDb.prepare("SELECT 1 FROM rede_unidades u JOIN rede_empresas e ON e.id=u.empresa_id WHERE u.id=? AND u.status='ativa' AND e.status='ativa'").get(unit));
function transaction(fn) { db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value;}catch(e){db.exec('ROLLBACK');throw e;} }
function rowMessage(row) { return { id:row.id,direction:row.direction,body:row.body,status:row.status,timestampMs:row.timestamp_ms,actorId:row.actor_id }; }

export function createInstagramService({config=instagramConfig(),transport=createInstagramTransport(config),now=Date.now}={}) {
  const pending=new Map(), states=new Map();
  const enabled=()=>configured(config);
  const requireEnabled=()=>{if(!enabled())bad(409,'Instagram não configurado.','INSTAGRAM_DISABLED');};
  function prune(){for(const [id,p] of pending)if(now()>=p.expires){pending.delete(id);states.delete(p.state);}}
  function pendingFor(req,id,phase){requireEnabled();prune();const a=actor(req,true,true),p=pending.get(id);if(!p||p.userId!==a.userId||p.unit!==a.unit||p.phase!==phase)bad(409,'Conexão inválida ou expirada.');return p;}
  const bindingToken=b=>{const t=tokenOpen(b.token_enc);if(t.account!==b.account_id||t.unit!==b.unit_id||t.business!==b.business_id||typeof t.token!=='string'||!t.token)bad(409,'Reconecte o Instagram.','INSTAGRAM_RECONNECT');return t.token;};
  function connected(unit){requireEnabled();const b=bindingFor(unit);if(!b||b.status!=='connected')bad(409,'Conecte o Instagram.','INSTAGRAM_RECONNECT');if(b.expires_at!==null&&b.expires_at<=now()){redeDb.prepare("UPDATE instagram_bindings SET status='reconnect',token_enc='' WHERE account_id=?").run(b.account_id);bad(409,'Reconecte o Instagram.','INSTAGRAM_RECONNECT');}return b;}
  function revoke(b){redeDb.prepare("UPDATE instagram_bindings SET status='reconnect',token_enc='' WHERE account_id=? AND token_enc=?").run(b.account_id,b.token_enc);}
  function start(req){requireEnabled();prune();const a=actor(req,true,true);if(pending.size>=1000)bad(429,'Tente novamente.');const state=random(),id=random();pending.set(id,{...a,state,expires:now()+TTL,phase:'waiting'});states.set(state,id);const url=new URL('https://www.facebook.com/dialog/oauth');for(const [k,v] of Object.entries({client_id:config.appId,config_id:config.configId,redirect_uri:config.redirectUri,response_type:'code',display:'popup',prompt:'login',state}))url.searchParams.set(k,v);return {requestId:id,url:url.href};}
  function callback(state,code){requireEnabled();prune();const id=states.get(state),p=pending.get(id);if(!p||p.phase!=='waiting'||typeof code!=='string'||!code||code.length>4096)bad(400,'Conexão inválida ou expirada.');states.delete(state);p.phase='received';p.code=tokenSeal({id,code});}
  function progress(req,id){requireEnabled();prune();const a=actor(req,true),p=pending.get(id);if(!p||p.userId!==a.userId||p.unit!==a.unit)bad(404,'Conexão não encontrada.');return {phase:p.phase};}
  async function exchange(req,id){const p=pendingFor(req,id,'received');p.phase='exchanging';const sealed=p.code;delete p.code;try{const decoded=tokenOpen(sealed);if(decoded.id!==id)bad(409,'Conexão inválida.');const result=await transport.exchange(decoded.code);if(typeof result?.access_token!=='string'||!result.access_token||(result.expires_in!==undefined&&(!Number.isFinite(result.expires_in)||result.expires_in<0)))throw providerFailure('rejected');const business=await transport.business(result.access_token);if(!validId(business?.client_business_id))throw providerFailure('rejected');const list=await transport.accounts(result.access_token);if(!Array.isArray(list?.data)||list.paging?.next)throw providerFailure('rejected');const accounts=list.data.filter(a=>validId(a.id)).map(a=>({id:a.id,username:typeof a.username==='string'?a.username.slice(0,80):''}));if(!accounts.length)throw providerFailure('rejected');actor(req,true,true);if(now()>=p.expires)bad(409,'Conexão expirada.');p.token=tokenSeal({id,business:business.client_business_id,token:result.access_token});p.accounts=accounts;p.tokenExpires=Number.isFinite(result.expires_in)&&result.expires_in>0?now()+result.expires_in*1000:null;p.phase='select';return {accounts};}catch{pending.delete(id);bad(409,'Não foi possível conectar. Tente novamente.');}}
  async function select(req,id,accountId){const p=pendingFor(req,id,'select'),account=p.accounts.find(a=>a.id===accountId);if(!account)bad(403,'Conta não autorizada.');const existing=bindingFor(p.unit),other=redeDb.prepare('SELECT unit_id FROM instagram_bindings WHERE account_id=?').get(accountId);if((existing&&existing.account_id!==accountId)||(other&&other.unit_id!==p.unit))bad(409,'Conta já vinculada ou unidade com outra conta.');if(p.tokenExpires!==null&&p.tokenExpires<=now())bad(409,'Conexão expirada.');const decoded=tokenOpen(p.token);if(decoded.id!==id)bad(409,'Conexão inválida.');p.phase='connecting';if(!validId(decoded.business))bad(409,'Conexão inválida.');const enc=tokenSeal({account:accountId,unit:p.unit,business:decoded.business,token:decoded.token});
    if(existing?.status==='connected')bad(409,'Desconecte antes de reconectar.');
    redeDb.prepare(`INSERT INTO instagram_bindings(account_id,unit_id,business_id,account_name,status,token_enc,expires_at,connected_at) VALUES(?,?,?,?,'pending',?,?,?) ON CONFLICT(account_id) DO UPDATE SET business_id=excluded.business_id,account_name=excluded.account_name,status='pending',token_enc=excluded.token_enc,expires_at=excluded.expires_at WHERE unit_id=excluded.unit_id AND status!='connected' AND status!='pending'`).run(accountId,p.unit,decoded.business,account.username,enc,p.tokenExpires,now());
    const claimed=bindingFor(p.unit);if(claimed?.token_enc!==enc||claimed.status!=='pending'){pending.delete(id);bad(409,'Já há uma conexão em andamento.');}
    try{const result=await transport.subscribe(accountId,decoded.token);if(result?.success!==true)throw providerFailure('rejected');actor(req,true,true);if(now()>=p.expires)bad(409,'Conexão expirada.');const updated=redeDb.prepare("UPDATE instagram_bindings SET status='connected' WHERE account_id=? AND token_enc=? AND status='pending'").run(accountId,enc);if(!updated.changes)bad(409,'Conexão interrompida.');return publicBinding(bindingFor(p.unit));}catch{redeDb.prepare("UPDATE instagram_bindings SET status='reconnect',token_enc='' WHERE account_id=? AND token_enc=?").run(accountId,enc);bad(409,'Não foi possível conectar. Tente novamente.');}finally{pending.delete(id);}}
  async function disconnect(req){const a=actor(req,true,true),b=bindingFor(a.unit);if(!b)return {ok:true};redeDb.prepare("UPDATE instagram_bindings SET status='disconnected',token_enc='' WHERE account_id=?").run(b.account_id);for(const [id,p] of pending)if(p.unit===a.unit){pending.delete(id);states.delete(p.state);}if(enabled()&&b.status==='connected'){try{await transport.unsubscribe(b.account_id,bindingToken(b));}catch{return {ok:true,remoteCleanupPending:true};}}return {ok:true};}
  function status(req){const a=actor(req);const b=bindingFor(a.unit);return {enabled:enabled(),connection:publicBinding(b&&b.expires_at!==null&&b.expires_at<=now()&&b.status==='connected'?{...b,status:'reconnect'}:b)};}
  function conversations(req){const a=actor(req),b=bindingFor(a.unit);const available=enabled()&&b?.status==='connected'&&(b.expires_at===null||b.expires_at>now());return naUnidade(a.unit,()=>({conversations:db.prepare('SELECT id,account_id accountId,sender_id senderId,last_inbound_ms lastInboundMs,last_message_ms lastMessageMs FROM instagram_conversations ORDER BY last_message_ms DESC,id LIMIT 200').all().map(c=>({...c,channel:'instagram',canSend:Boolean(available&&b.account_id===c.accountId&&now()-c.lastInboundMs<WINDOW&&c.lastInboundMs>0&&c.lastInboundMs<=now())}))}));}
  function messages(req,id){const a=actor(req);return naUnidade(a.unit,()=>{const c=db.prepare('SELECT id FROM instagram_conversations WHERE id=?').get(id);if(!c)bad(404,'Conversa não encontrada.');return {messages:db.prepare('SELECT * FROM instagram_messages WHERE conversation_id=? ORDER BY timestamp_ms DESC,id DESC LIMIT 200').all(id).reverse().map(rowMessage)};});}
  function webhook(raw,signature){requireEnabled();if(!Buffer.isBuffer(raw)||raw.length>262144||!equal(signature,'sha256='+crypto.createHmac('sha256',config.appSecret).update(raw).digest('hex')))bad(401,'Evento não autenticado.');let payload;try{payload=JSON.parse(raw);}catch{bad(400,'Evento inválido.');}if(payload?.object!=='instagram'||!Array.isArray(payload.entry))bad(400,'Evento inválido.');let persisted=0;
    for(const entry of payload.entry){if(!validId(entry?.id)||!Array.isArray(entry.messaging))continue;const b=redeDb.prepare("SELECT * FROM instagram_bindings WHERE account_id=? AND status='connected'").get(entry.id);if(!b||!unitActive(b.unit_id)||(b.expires_at!==null&&b.expires_at<=now()))continue;
      persisted+=naUnidade(b.unit_id,()=>transaction(()=>{let n=0;for(const event of entry.messaging){const message=event?.message;if(!message||!validMid(message.mid)||!validId(event.sender?.id)||!validId(event.recipient?.id)||!Number.isSafeInteger(event.timestamp)||event.timestamp<=0||event.timestamp>now()+300000)continue;const outbound=event.sender.id===b.account_id&&event.recipient.id!==b.account_id;const inbound=event.recipient.id===b.account_id&&event.sender.id!==b.account_id;if(!outbound&&!inbound||Boolean(message.is_echo)!==outbound&&message.is_echo!==undefined)continue;const sender=inbound?event.sender.id:event.recipient.id;
        const old=db.prepare('SELECT * FROM instagram_messages WHERE account_id=? AND provider_mid=?').get(b.account_id,message.mid);if(old){const peer=db.prepare('SELECT sender_id FROM instagram_conversations WHERE id=? AND account_id=?').get(old.conversation_id,b.account_id);if(peer?.sender_id!==sender||old.direction!==(inbound?'inbound':'outbound'))continue;if(message.is_deleted===true&&old.status!=='deleted'){db.prepare("UPDATE instagram_messages SET body='',status='deleted' WHERE id=?").run(old.id);db.prepare("UPDATE instagram_conversations SET last_inbound_ms=COALESCE((SELECT MAX(timestamp_ms) FROM instagram_messages WHERE conversation_id=? AND direction='inbound' AND status='received'),0) WHERE id=?").run(old.conversation_id,old.conversation_id);n++;}continue;}
        if(message.is_deleted!==true&&typeof message.text!=='string'&&!Array.isArray(message.attachments)&&message.is_unsupported!==true)continue;const time=Math.min(event.timestamp,now());let c=db.prepare('SELECT * FROM instagram_conversations WHERE account_id=? AND sender_id=?').get(b.account_id,sender);if(!c){const id=uid('igc');db.prepare('INSERT INTO instagram_conversations(id,account_id,sender_id) VALUES(?,?,?)').run(id,b.account_id,sender);c={id};}const deleted=message.is_deleted===true;const body=deleted?'':typeof message.text==='string'?message.text.slice(0,10000):'[Mídia não disponível nesta versão]';db.prepare('INSERT INTO instagram_messages(id,conversation_id,account_id,provider_mid,direction,body,status,timestamp_ms) VALUES(?,?,?,?,?,?,?,?)').run(uid('igm'),c.id,b.account_id,message.mid,inbound?'inbound':'outbound',body,deleted?'deleted':inbound?'received':'sent',time);db.prepare('UPDATE instagram_conversations SET last_message_ms=MAX(last_message_ms,?),last_inbound_ms=MAX(last_inbound_ms,?) WHERE id=?').run(time,inbound&&!deleted?time:0,c.id);n++;}return n;}));}
    return {persisted};}
  async function send(req,id,{text,requestId}={}){const a=actor(req,false,true),b=connected(a.unit);if(typeof text!=='string'||!text.trim()||([...text.trim()].length>=1000||Buffer.byteLength(text.trim(),'utf8')>1000)||typeof requestId!=='string'||!/^[a-zA-Z0-9_-]{16,128}$/.test(requestId))bad(400,'Mensagem ou identificador inválido.');text=text.trim();return naUnidade(a.unit,async()=>{const c=db.prepare('SELECT * FROM instagram_conversations WHERE id=? AND account_id=?').get(id,b.account_id);if(!c)bad(404,'Conversa não encontrada.');const existing=db.prepare('SELECT * FROM instagram_messages WHERE account_id=? AND request_id=?').get(b.account_id,requestId);if(existing){if(existing.conversation_id!==id||existing.body!==text||existing.actor_id!==a.userId)bad(409,'Identificador já utilizado.');return {ok:existing.status==='sent',message:rowMessage(existing)};}if(!c.last_inbound_ms||now()-c.last_inbound_ms>=WINDOW||c.last_inbound_ms>now())bad(409,'Janela de resposta encerrada.','INSTAGRAM_WINDOW_CLOSED');const mid=uid('igm'),token=bindingToken(b);db.prepare("INSERT INTO instagram_messages(id,conversation_id,account_id,request_id,direction,body,status,actor_id,timestamp_ms) VALUES(?,?,?,?,'outbound',?,'pending',?,?)").run(mid,id,b.account_id,requestId,text,a.userId,now());let result;try{result=await transport.send(b.account_id,c.sender_id,text,token);if(!validMid(result?.message_id)||String(result.recipient_id)!==c.sender_id)throw providerFailure('uncertain');transaction(()=>{const echo=db.prepare('SELECT * FROM instagram_messages WHERE account_id=? AND provider_mid=?').get(b.account_id,result.message_id);if(echo){if(echo.conversation_id!==id||echo.direction!=='outbound'||echo.request_id)throw providerFailure('uncertain');db.prepare('DELETE FROM instagram_messages WHERE id=?').run(mid);db.prepare('UPDATE instagram_messages SET request_id=?,actor_id=? WHERE id=?').run(requestId,a.userId,echo.id);}else db.prepare("UPDATE instagram_messages SET status='sent',provider_mid=? WHERE id=?").run(result.message_id,mid);db.prepare('UPDATE instagram_conversations SET last_message_ms=MAX(last_message_ms,?) WHERE id=?').run(now(),id);});}catch(e){if(e.kind==='revoked')revoke(b);db.prepare('UPDATE instagram_messages SET status=? WHERE id=?').run(e.kind==='rejected'||e.kind==='revoked'?'failed':'uncertain',mid);}const row=db.prepare('SELECT * FROM instagram_messages WHERE account_id=? AND request_id=?').get(b.account_id,requestId);return {ok:row.status==='sent',message:rowMessage(row)};});}
  function verify(mode,challenge,token){requireEnabled();if(mode!=='subscribe'||typeof challenge!=='string'||!/^\d{1,40}$/.test(challenge)||!equal(token,config.verifyToken))bad(403,'Verificação inválida.');return challenge;}
  return {start,callback,progress,exchange,select,disconnect,status,conversations,messages,webhook,send,verify};
}
function route(fn){return async(req,res)=>{try{const value=await fn(req);return res.status(value?.ok===false?502:200).json(value);}catch(e){return res.status(e.status||500).json({ok:false,error:e.status?e.message:'Falha interna do Instagram.',code:e.status?e.code:'INSTAGRAM_ERROR'});}};}
export function registerInstagramRoutes(app,service=createInstagramService()) {
  app.get('/api/instagram/status',route(req=>service.status(req)));
  app.post('/api/instagram/connect/start',route(req=>service.start(req)));
  app.get('/api/instagram/connect/:id',route(req=>service.progress(req,req.params.id)));
  app.post('/api/instagram/connect/:id/exchange',route(req=>service.exchange(req,req.params.id)));
  app.post('/api/instagram/connect/:id/select',route(req=>service.select(req,req.params.id,req.body?.accountId)));
  app.post('/api/instagram/disconnect',route(req=>service.disconnect(req)));
  app.get('/api/instagram/conversations',route(req=>service.conversations(req)));
  app.get('/api/instagram/conversations/:id/messages',route(req=>service.messages(req,req.params.id)));
  app.post('/api/instagram/conversations/:id/send',route(req=>service.send(req,req.params.id,req.body)));
  return service;
}
export function createInstagramPublicApp(service) {
  const app=express();app.disable('x-powered-by');app.use((_req,res,next)=>{res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');next();});
  app.get('/instagram/callback',(req,res)=>{try{service.callback(req.query.state,req.query.code);res.type('text/plain').send('Continue a conexão na sua sessão.');}catch(e){res.status(e.status||400).type('text/plain').send('Conexão inválida.');}});
  app.get('/instagram/webhook',(req,res)=>{try{res.type('text/plain').send(service.verify(req.query['hub.mode'],req.query['hub.challenge'],req.query['hub.verify_token']));}catch(e){res.sendStatus(e.status||400);}});
  app.post('/instagram/webhook',express.raw({type:'application/json',limit:'256kb',inflate:false}),(req,res)=>{try{service.webhook(req.body,req.headers['x-hub-signature-256']);res.sendStatus(200);}catch(e){res.sendStatus(e.status||500);}});
  app.use((_req,res)=>res.sendStatus(404));app.use((err,_req,res,_next)=>res.sendStatus(err.status||400));return app;
}