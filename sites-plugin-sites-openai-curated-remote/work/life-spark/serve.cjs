const http=require('http'),fs=require('fs'),path=require('path');
const root=path.join(__dirname,'dist');
const types={'.html':'text/html;charset=utf-8','.css':'text/css;charset=utf-8','.js':'text/javascript;charset=utf-8','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.json':'application/json'};
const port=Number(process.argv[2])||4173;
const localKey=process.env.VOICE_LOCAL_SUPABASE_PUBLISHABLE_KEY;
const classroomDir=process.env.VOICE_CLASSROOM_ASSET_DIR;
const classroomAssets=classroomDir&&new Map([
  ['/voice-assets/vosk-0.0.8.js',[path.join(classroomDir,'vosk.js'),types['.js']]],
  ['/voice-assets/vosk-ru-0.22.tar.gz',[path.join(classroomDir,'model.tar.gz'),'application/gzip']],
]);
if(classroomAssets){
  for(const [file] of classroomAssets.values())fs.accessSync(file,fs.constants.R_OK);
}

if(localKey&&!/^sb_publishable_[a-zA-Z0-9_-]+$/.test(localKey)){
  throw new Error('VOICE_LOCAL_SUPABASE_PUBLISHABLE_KEY must be a local publishable key');
}
const {runInNewContext}=require('node:vm');
const {createVoiceApi}=require('./voice-access.cjs');
const publicAuth={};
runInNewContext(fs.readFileSync(path.join(root,'auth-config.js'),'utf8'),{window:publicAuth});
const voiceApi=createVoiceApi({
  classroomCapture:Boolean(classroomAssets),
  speechKey:process.env.AZURE_SPEECH_KEY,
  speechRegion:process.env.AZURE_SPEECH_REGION,
  stateDir:process.env.VOICE_STATE_DIR||path.join(__dirname,'.voice-local'),
  authUrl:localKey?'http://127.0.0.1:54321':publicAuth.RUSSIAN_AUTH_CONFIG.url,
  publishableKey:localKey||publicAuth.RUSSIAN_AUTH_CONFIG.publishableKey,
  trialSeconds:Number(process.env.VOICE_TRIAL_SECONDS||7200),
  trustedProxyHops:Number(process.env.VOICE_TRUST_PROXY_HOPS||0),
});
function proxyLocalSupabase(req,res){
  const headers={...req.headers,host:'127.0.0.1:54321'};
  delete headers.cookie;
  const upstream=http.request({
    hostname:'127.0.0.1',
    port:54321,
    method:req.method,
    path:req.url.slice('/local-supabase'.length),
    headers,
  },response=>{
    res.writeHead(response.statusCode,response.headers);
    response.pipe(res);
  });
  upstream.on('error',()=>{
    if(!res.headersSent)res.writeHead(502,{'content-type':'application/json'});
    res.end(JSON.stringify({error:'Local Supabase unavailable'}));
  });
  res.on('close',()=>upstream.destroy());
  req.pipe(upstream);
}
http.createServer((req,res)=>{
  const requestPath=req.url.split('?')[0];
  const asset=classroomAssets&&classroomAssets.get(requestPath);
  if(asset&&(req.method==='GET'||req.method==='HEAD')){
    const [file,type]=asset;
    fs.stat(file,(error,stat)=>{
      if(error||!stat.isFile()){res.writeHead(404).end();return}
      const headers={'content-type':type,'content-length':stat.size,'cache-control':'public, max-age=86400'};
      if(req.method==='HEAD'){res.writeHead(200,headers).end();return}
      const stream=fs.createReadStream(file);
      stream.on('error',()=>res.destroy());
      res.on('close',()=>stream.destroy());
      res.writeHead(200,headers);
      stream.pipe(res);
    });
    return;
  }
  const voiceRoute=/^\/api\/voice\/(status|trial|translate|speech-token)$/.exec(requestPath);
  if(voiceRoute)return voiceApi(req,res,voiceRoute[1]);

  if(localKey&&requestPath==='/auth-config.js'){
    res.writeHead(200,{'content-type':types['.js'],'cache-control':'no-store'});
    res.end(`window.RUSSIAN_AUTH_CONFIG=Object.freeze({
      url:location.origin+'/local-supabase',
      publishableKey:${JSON.stringify(localKey)},
      redirectUrl:location.origin+'/auth.html'
    });`);
    return;
  }
  if(localKey&&/^\/local-supabase\/(auth\/v1\/(settings|otp|verify|token|user|logout)|functions\/v1\/russian-agent)$/.test(requestPath)){
    proxyLocalSupabase(req,res);
    return;
  }
  let p;
  try{p=decodeURIComponent(requestPath)}catch{
    res.writeHead(400).end('Bad Request');
    return;
  }
  if(p.endsWith('/'))p+='index.html';
  const file=path.join(root,p);
  if(!file.startsWith(root+path.sep)){res.writeHead(403).end('Forbidden');return}
  fs.readFile(file,(e,d)=>{
    if(e){res.writeHead(404,{'content-type':'text/plain;charset=utf-8'}).end('404 Not Found');return}
    res.writeHead(200,{'content-type':types[path.extname(file).toLowerCase()]||'application/octet-stream','cache-control':'no-cache'});
    res.end(d);
  });
}).listen(port,()=>console.log('预览地址: http://localhost:'+port+'/'));
