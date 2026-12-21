const {app,BrowserWindow,ipcMain,dialog,protocol,net} = require('electron');
const fs=require('node:fs'), path=require('node:path'), {pathToFileURL}=require('node:url');
const {spawn}=require('node:child_process'), {validate,atomicWrite,run}=require('./core.cjs');
protocol.registerSchemesAsPrivileged([{scheme:'studio-audio',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);
let win, root, active=null, lastAudio=null;
const worker=()=>path.join(app.isPackaged?process.resourcesPath:path.join(__dirname,'..'),'runtime','worker.py');
const modelRoot=()=>path.join(root,'models');
const runtimeRoot=e=>path.join(root,'runtime',e);
const python=e=>path.join(runtimeRoot(e),process.platform==='win32'?'Scripts/python.exe':'bin/python');
const ffmpeg=()=>require('ffmpeg-static').replace('app.asar','app.asar.unpacked');
const engineCheck=e=>{if(!['vox','kokoro'].includes(e)) throw Error('Unknown engine'); return e;};
function status(){
 return ['vox','kokoro'].map(engine=>({engine,runtime:fs.existsSync(python(engine)),model:fs.existsSync(path.join(modelRoot(),engine,'.social-model.json'))}));
}
function emit(data){if(win&&!win.isDestroyed())win.webContents.send('studio:progress',data);}
async function exclusive(fn){
 if(active)throw Error('Another operation is already running.');
 const job={cancelled:false,proc:null}; active=job;
 const call=async(command,args,opts={})=>{
  if(job.cancelled) throw Error('Cancelled');
  await run(command,args,{...opts,onSpawn:p=>{job.proc=p;if(job.cancelled)p.kill();}});
  if(job.cancelled)throw Error('Cancelled');
 };
 try{return await fn(call,job);}finally{active=null;}
}
function stop(){
 if(!active)return; active.cancelled=true; const p=active.proc;
 if(!p||p.exitCode!==null)return;
 if(process.platform==='win32'&&p.pid){spawn('taskkill',['/pid',String(p.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'}).unref();}
 else p.kill('SIGTERM');
}
async function workerCall(call,engine,action,data){
 let done=false,error;
 await call(python(engine),['-u',worker(),action],{input:{...data,engine,models:modelRoot()},env:{...process.env,PYTHONUTF8:'1',...(action==='generate'?{HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',HF_DATASETS_OFFLINE:'1'}:{})},onLine:line=>{
  try{const event=JSON.parse(line); if(event.kind==='complete')done=true; if(event.kind==='error')error=event.message; if(event.kind==='progress')emit(event);}catch{}
 }}).catch(e=>{throw Error(error||e.message);});
 if(!done)throw Error('Speech worker exited without completing.');
}
function handle(name,fn){ipcMain.handle('studio:'+name,async(event,...args)=>{
 if(!win||event.sender!==win.webContents)throw Error('Unknown sender');
 try{return {ok:true,value:await fn(...args)};}catch(e){return {ok:false,error:e.message};}
});}
app.whenReady().then(()=>{
 root=app.getPath('userData');fs.mkdirSync(root,{recursive:true});
 protocol.handle('studio-audio',request=>lastAudio&&new URL(request.url).hostname==='preview'?net.fetch(pathToFileURL(lastAudio).href,{headers:request.headers}):new Response('Not found',{status:404}));
 handle('status',status);
 handle('install',e=>exclusive(async(call)=>{
  engineCheck(e); fs.mkdirSync(runtimeRoot(e),{recursive:true});
  emit({message:'Creating isolated Python runtime (Python 3.11 or 3.12 required)'});
  if(!fs.existsSync(python(e))){
   const command=process.env.SOCIAL_TTS_PYTHON||(process.platform==='win32'?'py':'python3.11');
   await call(command,[...(command==='py'?['-3.11']:[]),'-m','venv',runtimeRoot(e)]);
  }
  emit({message:'Installing local inference dependencies. This may take several minutes.'});
  await call(python(e),['-m','pip','install','--disable-pip-version-check',...(e==='vox'?['voxcpm==2.0.3']:['kokoro==0.9.4','misaki[en]']),'huggingface_hub','soundfile','numpy'],{onLine:l=>emit({message:l.slice(0,160)})});
  if(e==='kokoro'){
   emit({message:'Installing English pronunciation resources for offline use.'});
   await call(python(e),['-m','spacy','download','en_core_web_sm'],{onLine:l=>emit({message:l.slice(0,160)})});
  }
  await workerCall(call,e,'install',{}); return status();
 }));
 handle('verify',e=>exclusive(async(call)=>{engineCheck(e);await workerCall(call,e,'verify',{});return status();}));
 handle('cancel',()=>{stop();return true;});
 async function generateSpeech(call,d){
  d=validate(d);const e=d.engine;engineCheck(e);
  if(!fs.existsSync(python(e)))throw Error('Install this engine in Models first.');
  const dir=fs.mkdtempSync(path.join(root,'speech-')),raw=path.join(dir,'raw.wav'),out=path.join(dir,'speech.wav');
  try{
   await workerCall(call,e,'generate',{...d,output:raw,device:['cpu','cuda','mps'].includes(d.device)?d.device:'cpu'});
   emit({message:'Preparing preview audio',percent:99});
   await call(ffmpeg(),['-hide_banner','-loglevel','error','-y','-i',raw,'-af','atempo='+d.speed+',alimiter=limit=0.95','-ar','48000','-ac','1','-c:a','pcm_s16le',out]);
   if(fs.statSync(out).size<=44)throw Error('Empty speech output.');
   const old=lastAudio;lastAudio=out;
   fs.rmSync(raw,{force:true});if(old)fs.rmSync(path.dirname(old),{recursive:true,force:true});
   return out;
  }catch(e){fs.rmSync(dir,{recursive:true,force:true});throw e;}
 }
 handle('generate',d=>exclusive(async(call)=>{await generateSpeech(call,d);return 'studio-audio://preview/audio.wav?t='+Date.now();}));
 handle('batch',entries=>exclusive(async(call,job)=>{
  if(!Array.isArray(entries)||entries.length<1||entries.length>100)throw Error('Queue must contain 1–100 scripts.');
  entries.forEach(validate);
  const pick=await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory']});
  if(pick.canceled)return null;
  const results=[];
  for(let i=0;i<entries.length;i++){
   if(job.cancelled)break;
   emit({message:'Queue item '+(i+1)+' / '+entries.length,batchIndex:i,state:'Generating'});
   try{const out=await generateSpeech(call,entries[i]);const dest=path.join(pick.filePaths[0],'Social-TTS-'+Date.now()+'-'+(i+1)+'.wav');fs.copyFileSync(out,dest);results.push({i,state:'Exported',file:dest});emit({batchIndex:i,state:'Exported',message:'Exported '+path.basename(dest)});}
   catch(e){results.push({i,state:job.cancelled?'Cancelled':'Failed',error:e.message});emit({batchIndex:i,state:job.cancelled?'Cancelled':'Failed',message:e.message});}
  }
  return results;
 }));
 handle('export',format=>exclusive(async(call)=>{
  if(!lastAudio)throw Error('Generate audio first.');if(!['wav','mp3'].includes(format))throw Error('Unknown format.');
  const pick=await dialog.showSaveDialog(win,{defaultPath:'Social-TTS-Pro.'+format,filters:[{name:format.toUpperCase(),extensions:[format]}]});
  if(pick.canceled)return null;const dest=pick.filePath;
  if(format==='wav')fs.copyFileSync(lastAudio,dest);
  else await call(ffmpeg(),['-hide_banner','-loglevel','error','-y','-i',lastAudio,'-codec:a','libmp3lame','-q:a','2',dest]);
  return dest;
 }));
 handle('import',async()=>{
  const p=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'Text scripts',extensions:['txt','md']}]});
  if(p.canceled)return null;
  if(fs.statSync(p.filePaths[0]).size>1000000)throw Error('Script is too large.');
  return fs.readFileSync(p.filePaths[0],'utf8');
 });
 handle('save',data=>{if(!data||typeof data.text!=='string'||data.text.length>100000)throw Error('Draft too large or invalid.');atomicWrite(path.join(root,'draft.json'),data);return true;});
 handle('load',()=>{try{return JSON.parse(fs.readFileSync(path.join(root,'draft.json'),'utf8'));}catch{return null;}});
 win=new BrowserWindow({width:1280,height:850,minWidth:820,minHeight:620,backgroundColor:'#10151d',title:'Social TTS Pro',icon:path.join(__dirname,'assets','icon.png'),webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 if(process.platform==='darwin'&&!app.isPackaged)app.dock.setIcon(path.join(__dirname,'assets','icon.png'));
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 win.webContents.on('will-navigate',event=>event.preventDefault());
 win.loadFile(path.join(__dirname,'index.html'));
 if(process.argv.includes('--studio-smoke-test')){
  win.webContents.once('did-finish-load',async()=>{try{const ok=await win.webContents.executeJavaScript("Boolean(document.querySelector('#generate') && window.studio && document.querySelector('.brand img.logo')?.complete && document.querySelector('.brand img.logo')?.naturalWidth > 0)");app.exit(ok?0:1);}catch{app.exit(1);}});
  setTimeout(()=>app.exit(1),20000).unref();
 }
});
app.on('before-quit',stop);
app.on('window-all-closed',()=>app.quit());
