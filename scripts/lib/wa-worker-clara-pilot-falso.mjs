import './wa-worker-falso.mjs';
import fs from 'node:fs';
import path from 'node:path';
const png='iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAAAAABVicqIAAAAPUlEQVR4nO3NAQkAAAwDoPUvvbU4HLSA6YFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUTyPxkx2OsrwSn2FgAAAABJRU5ErkJggg==';
process.on('message',cmd=>{
  if(cmd?.tipo!=='teste_receber_arte_clara') return;
  const arquivo='wa_clara_pilot_fixture.png';
  fs.mkdirSync(process.env.WA_MEDIA_DIR,{recursive:true});fs.writeFileSync(path.join(process.env.WA_MEDIA_DIR,arquivo),Buffer.from(png,'base64'));
  process.send({tipo:'entrada',remoteJid:`${cmd.telefone}@s.whatsapp.net`,telefone:cmd.telefone,nome:cmd.nome,texto:'',waId:'in_art_clara_'+Date.now(),midia:{kind:'image',arquivo,mimetype:'image/png',caption:'Segue a arte.'}});
  process.send({tipo:'resposta',id:cmd.id,ok:true});
});
