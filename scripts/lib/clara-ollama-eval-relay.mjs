import http from 'node:http';
const upstream='http://host.docker.internal:11434';
let calls=0;
const started=Date.now();
const server=http.createServer(async(req,res)=>{
  const tags=req.method==='GET'&&req.url==='/api/tags';
  const chat=req.method==='POST'&&req.url==='/api/chat';
  if(!tags&&!chat){res.writeHead(403).end();return;}
  if(Date.now()-started>420000||(chat&&calls>=30)){res.writeHead(429).end();return;}
  try{
    const chunks=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>5*1024*1024){res.writeHead(413).end();return;}chunks.push(chunk);}
    const body=chat?Buffer.concat(chunks):undefined;
    if(chat){
      const data=JSON.parse(body.toString('utf8'));
      if(data.model!=='qwen3.5:9b'||data.stream!==false){res.writeHead(400).end();return;}
      calls++;
    }
    const response=await fetch(upstream+req.url,{method:req.method,headers:{'Content-Type':'application/json'},body,redirect:'error',signal:AbortSignal.timeout(70000)});
    res.writeHead(response.status,{'Content-Type':'application/json'}).end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(502).end();}
});
server.listen(11434,'0.0.0.0');
setTimeout(()=>server.close(()=>process.exit(0)),420000).unref();
