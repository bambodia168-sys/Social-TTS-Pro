const {app,BrowserWindow,ipcMain,dialog,protocol,net,shell} = require('electron');
const fs=require('node:fs'), path=require('node:path'), os=require('node:os'), {pathToFileURL}=require('node:url');
const {spawn}=require('node:child_process'), {validate,atomicWrite,run}=require('./core.cjs');
const {VOICES,ENGINES,PINS,DEFAULTS,findShared,workerEnvironment,findPython,cleanSettings,concise}=require('./runtime.cjs');
const {SpeechSession}=require('./session.cjs');
const {History}=require('./history.cjs');
protocol.registerSchemesAsPrivileged([{scheme:'studio-audio',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);
const smokeMode=process.argv.includes('--studio-smoke-test');
if(smokeMode){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'social-tts-smoke-'));
 app.setPath('userData',tmp);
 process.on('exit',()=>{try{fs.rmSync(tmp,{recursive:true,force:true});}catch{}});
}
let win,root,history,active=null,lastAudio=null,lastVoice=null,session=null,settings={...DEFAULTS};
const healthy=new Map(), failures=new Map(), recentLogs=[];
function read(file,fallback){try{return JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));}catch{return fallback;}}
function log(line){const text=String(line||'').trim();if(!text)return;recentLogs.push(text.slice(-10000));while(recentLogs.length>100)recentLogs.shift();}
function closeSession(){if(session){session.worker.close();session=null;}}
function markHealth(e,value){healthy.set(e,value);failures.delete(e);}
function markFailure(e,error){healthy.delete(e);failures.set(e,concise(error));log(error);}
function updateSettings(changes){closeSession();settings=cleanSettings(changes,settings);atomicWrite(path.join(root,'settings.json'),settings);return settings;}
function pickRuntimeData(){let freeBytes=null;try{const st=fs.statfsSync(root);freeBytes=st.bavail*st.bsize;}catch{}return {root,models:modelRoot(),ffmpeg:findShared(settings),platform:process.platform,architecture:process.arch,version:app.getVersion(),freeBytes};}
const worker=()=>path.join(app.isPackaged?process.resourcesPath:path.join(__dirname,'..'),'runtime','worker.py');
const modelRoot=()=>path.join(root,'models');
function voicePath(voice){
 if(!VOICES.includes(voice))throw Error('Unknown voice profile.');
 return path.join(root,'voice-profiles',voice.toLowerCase().replaceAll(' ','-')+'.wav');
}
function voiceProfiles(){
 return {saved:VOICES.filter(v=>fs.existsSync(voicePath(v))),canSave:lastVoice&&fs.existsSync(lastVoice.anchor)?lastVoice.voice:null};
}
const runtimeRoot=e=>path.join(root,'runtime',e);
const python=e=>path.join(runtimeRoot(e),process.platform==='win32'?'Scripts/python.exe':'bin/python');
const ffmpeg=()=>require('ffmpeg-static').replace('app.asar','app.asar.unpacked');
const engineCheck=e=>{if(!['vox','kokoro'].includes(e)) throw Error('Unknown engine'); return e;};
function status(){
 return ENGINES.map(engine=>({engine,runtime:fs.existsSync(python(engine)),model:fs.existsSync(path.join(modelRoot(),engine,'.social-model.json')),health:healthy.get(engine)||null,error:failures.get(engine)||null}));
}
function emit(data){if(win&&!win.isDestroyed())win.webContents.send('studio:progress',data);}
async function exclusive(fn){
 if(active)throw Error('Another operation is already running.');
 const job={cancelled:false,proc:null,session:null};active=job;
 const call=async(command,args,opts={})=>{
  if(job.cancelled)throw Error('Cancelled');
  await run(command,args,{...opts,onSpawn:p=>{job.proc=p;if(job.cancelled)p.kill();}});
  if(job.cancelled)throw Error('Cancelled');
 };
 try{return await fn(call,job);}finally{active=null;}
}
function stop(){
 if(!active)return;active.cancelled=true;
 if(active.session){closeSession();return;}
 const p=active.proc;if(!p||p.exitCode!==null)return;
 if(process.platform==='win32'&&p.pid){spawn('taskkill',['/pid',String(p.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'}).unref();}
 else p.kill('SIGTERM');
}
async function workerCall(call,engine,action,data){
 let done=null,error,detail;
 const env=workerEnvironment(settings,action!=='install');
 await call(python(engine),['-u',worker(),action],{input:{...data,engine,models:modelRoot()},env,onLine:line=>{
  try{const event=JSON.parse(line);if(event.kind==='complete')done=event;if(event.kind==='error'){error=event.message;detail=event.detail;log(detail||error);}if(event.kind==='progress')emit({...event,engine});}catch{log(line);}
 }}).catch(e=>{log(e.message);const failure=Error(error||e.message);failure.detail=detail||e.message;throw failure;});
 if(!done)throw Error('Speech worker exited without completing.');
 return done;
}
function requireCompatiblePlatform(){
 if(process.platform==='darwin'&&process.arch==='x64')throw Error('This runtime uses PyTorch 2.8 wheels for Apple Silicon. Intel Mac synthesis is not yet supported in this candidate.');
}
async function checkRuntime(call,e){
 engineCheck(e);requireCompatiblePlatform();
 if(!fs.existsSync(python(e)))throw Error('Install the Python runtime first.');
 emit({engine:e,stage:'health',message:'Checking Python, PyTorch and speech imports'});
 try{const result=await workerCall(call,e,'health',{});markHealth(e,result.health);return result.health;}
 catch(error){markFailure(e,error.message);throw error;}
}
async function repairRuntime(call,e){
 engineCheck(e);requireCompatiblePlatform();closeSession();healthy.delete(e);failures.delete(e);
 fs.mkdirSync(runtimeRoot(e),{recursive:true});
 emit({engine:e,stage:'runtime',message:'Preparing isolated Python 3.11 environment'});
 if(!fs.existsSync(python(e))){
  const p=findPython();
  await call(p.command,[...p.args,'-m','venv',runtimeRoot(e)]);
 }
 await call(python(e),['-c','import sys,platform; assert sys.version_info[:2] in ((3,11),(3,12)), "Python 3.11 or 3.12 is required"; assert sys.platform != "darwin" or platform.machine()=="arm64", "Use native ARM64 Python on Apple Silicon"']);
 emit({engine:e,stage:'runtime',message:'Installing compatible runtime packages (may take several minutes)'});
 const env=workerEnvironment(settings,false);
 await call(python(e),['-m','pip','install','--disable-pip-version-check',...PINS[e],'huggingface_hub','soundfile','numpy'],{env,onLine:l=>{log(l);emit({engine:e,stage:'runtime',message:l.slice(0,160)});}});
 if(e==='kokoro'){
  emit({engine:e,stage:'runtime',message:'Checking offline English pronunciation resources'});
  try{await call(python(e),['-c','import spacy; spacy.load("en_core_web_sm")'],{env});}
  catch{await call(python(e),['-m','spacy','download','en_core_web_sm'],{env,onLine:l=>{log(l);emit({engine:e,stage:'runtime',message:l.slice(0,160)});}});}
 }
 await call(python(e),['-m','pip','check'],{env,onLine:log});
 await checkRuntime(call,e);
}
function handle(name,fn){ipcMain.handle('studio:'+name,async(event,...args)=>{
 if(!win||event.sender!==win.webContents)throw Error('Unknown sender');
 try{return {ok:true,value:await fn(...args)};}catch(e){log(e.message);return {ok:false,error:concise(e.message),detail:String(e.detail||e.message).slice(-10000)};}
});}
app.whenReady().then(()=>{
 root=app.getPath('userData');fs.mkdirSync(root,{recursive:true});settings=cleanSettings(read('settings.json',{}));const savedDir=read('settings.json',{}).ffmpegDir;if(typeof savedDir==='string'&&path.isAbsolute(savedDir))settings.ffmpegDir=savedDir;
 history=new History(root);
 protocol.handle('studio-audio',request=>{
  const url=new URL(request.url);let file;
  try{if(url.hostname==='preview'&&url.pathname==='/audio.wav')file=lastAudio;
   else if(url.hostname==='history')file=history.read(url.pathname.slice(1).replace(/\.wav$/,'')).file;
  }catch{}
  return file?net.fetch(pathToFileURL(file).href,{headers:request.headers}):new Response('Not found',{status:404});
 });
 handle('historyList',()=>history.list());
 handle('historyGet',id=>history.get(id));
 handle('historyDelete',async id=>{
  if(active)throw Error('Wait for the active operation to finish.');
  history.read(id);
  const response=await dialog.showMessageBox(win,{type:'warning',buttons:['Cancel','Delete recording'],defaultId:0,cancelId:0,message:'Delete this recording from History?',detail:'Its local history copy and script will be removed. Previously exported audio and saved voice profiles are not affected.'});
  if(response.response===1){if(active)throw Error('Wait for the active operation to finish.');history.remove(id);return true;}return false;
 });
 handle('historyExport',(id,format)=>exclusive(async call=>exportAudio(call,history.read(id).file,format)));
 handle('status',status);
 handle('voiceProfiles',voiceProfiles);
 handle('saveVoice',async voice=>{
  if(active)throw Error('Wait for generation to finish.');
  const dest=voicePath(voice);
  if(!lastVoice||lastVoice.voice!==voice||!fs.existsSync(lastVoice.anchor))throw Error('Generate and preview this voice in Locked mode first.');
  if(fs.existsSync(dest))throw Error('Reset the saved profile before replacing it.');
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.copyFileSync(lastVoice.anchor,dest,fs.constants.COPYFILE_EXCL);
  return voiceProfiles();
 });
 handle('resetVoice',async voice=>{
  if(active)throw Error('Wait for generation to finish.');
  const dest=voicePath(voice);
  if(!fs.existsSync(dest))return voiceProfiles();
  const result=await dialog.showMessageBox(win,{type:'question',buttons:['Cancel','Reset voice'],defaultId:0,cancelId:0,message:'Reset the saved '+voice+' voice?',detail:'Only this reusable voice sample is removed. Existing audio, drafts and downloaded models remain unchanged.'});
  if(result.response===1)fs.rmSync(dest,{force:true});
  return voiceProfiles();
 });
 handle('info',pickRuntimeData);
 handle('settings',()=>settings);
 handle('saveSettings',value=>{if(active)throw Error('Wait for the active operation to finish.');return updateSettings(value);});
 handle('chooseFfmpeg',async()=>{
  if(active)throw Error('Wait for the active operation to finish.');
  const folder=await dialog.showOpenDialog(win,{title:'Select the FFmpeg 7 shared library folder',properties:['openDirectory']});
  if(folder.canceled)return pickRuntimeData();
  const rootDir=folder.filePaths[0];
  const found=[rootDir,path.join(rootDir,'lib'),path.join(rootDir,'bin')].find(d=>require('./runtime.cjs').libraries(d));
  if(!found)throw Error('Select a directory with FFmpeg 7 shared libraries, not a static executable.');
  closeSession();healthy.clear();settings.ffmpegDir=found;atomicWrite(path.join(root,'settings.json'),settings);return pickRuntimeData();
 });
 handle('openData',()=>shell.openPath(root));
 handle('logs',()=>recentLogs.join('\n\n'));
 handle('loadQueue',()=>read('queue.json',[]));
 handle('saveQueue',items=>{
  if(!Array.isArray(items)||items.length>100)throw Error('Invalid queue.');
  const safe=items.map(item=>({data:validate(item.data),state:['Queued','Generating','Exported','Failed','Cancelled','Interrupted'].includes(item.state)?item.state:'Queued'}));
  atomicWrite(path.join(root,'queue.json'),safe);return true;
 });
 handle('check',e=>exclusive(async call=>{await checkRuntime(call,e);return status();}));
 handle('repair',e=>exclusive(async call=>{
  try{await repairRuntime(call,e);return status();}catch(error){markFailure(e,error.message);throw error;}
 }));
 handle('install',e=>exclusive(async call=>{
  try{
   await repairRuntime(call,e);
  }catch(error){markFailure(e,error.message);throw error;}
  emit({engine:e,stage:'verify',message:'Checking existing downloaded model files'});
  await workerCall(call,e,'install',{});return status();
 }));
 handle('removeModel',e=>exclusive(async()=>{
  engineCheck(e);
  const result=await dialog.showMessageBox(win,{type:'warning',buttons:['Cancel','Remove model'],defaultId:0,cancelId:0,message:'Remove the downloaded '+(e==='vox'?'VoxCPM2':'Kokoro')+' weights?',detail:'This deletes only this engine’s model files and partial downloads. The Python runtime, drafts, settings and other models are preserved.'});
  if(result.response!==1)return status();
  closeSession();fs.rmSync(path.join(modelRoot(),e),{recursive:true,force:true});return status();
 }));
 handle('verify',e=>exclusive(async call=>{engineCheck(e);emit({engine:e,stage:'verify',message:'Verifying model integrity'});await workerCall(call,e,'verify',{});return status();}));
 handle('cancel',()=>{stop();return true;});
 async function generateSpeech(call,d,job){
  d=validate(d);const e=d.engine;engineCheck(e);requireCompatiblePlatform();
  if(!fs.existsSync(python(e))||!fs.existsSync(path.join(modelRoot(),e,'.social-model.json')))throw Error('Install this model and runtime in Models first.');
  const dir=fs.mkdtempSync(path.join(root,'speech-')),raw=path.join(dir,'raw.wav'),out=path.join(dir,'speech.wav');
  try{
   const device=['auto','cpu','cuda','mps'].includes(d.device)?d.device:'cpu';
   const locked=e==='vox'&&d.consistency==='Locked';
   const reference=locked&&fs.existsSync(voicePath(d.voice))?voicePath(d.voice):null;
   const anchor=path.join(dir,'voice-anchor.wav');
   if(!session||session.worker.dead||session.engine!==e){closeSession();session={engine:e,worker:new SpeechSession(python(e),['-u',worker(),'serve'],workerEnvironment(settings,true),log)};}
   job.session=session.worker;job.proc=session.worker.proc;
   const result=await session.worker.request({...d,engine:e,models:modelRoot(),output:raw,device,fallback:settings.fallback,voiceReference:reference,voiceAnchor:locked&&!reference?anchor:null},event=>emit({...event,engine:e}));
   job.session=null;
   if(job.cancelled)throw Error('Cancelled');
   if(result.health)markHealth(e,result.health);
   if(settings.keepWarm)session.worker.idle();else closeSession();
   emit({stage:'encode',message:'Preparing preview audio',percent:99});
   await call(ffmpeg(),['-hide_banner','-loglevel','error','-y','-i',raw,'-af','atempo='+d.speed+',highpass=f=60,alimiter=limit=0.95:level=false','-ar','48000','-ac','1','-c:a','pcm_s16le',out]);
   if(fs.statSync(out).size<=44)throw Error('Empty speech output.');
   history.add(out,d);
   const old=lastAudio;lastAudio=out;lastVoice=locked&&!reference&&result.voiceAnchor&&fs.existsSync(anchor)?{voice:d.voice,anchor}:null;
   fs.rmSync(raw,{force:true});if(old)fs.rmSync(path.dirname(old),{recursive:true,force:true});
   return out;
  }catch(error){closeSession();if(!job.cancelled&&!healthy.has(e))markFailure(e,error.message);fs.rmSync(dir,{recursive:true,force:true});throw error;}finally{job.session=null;}
 }
 handle('generate',d=>exclusive(async(call,job)=>{await generateSpeech(call,d,job);return 'studio-audio://preview/audio.wav?t='+Date.now();}));
 handle('batch',entries=>exclusive(async(call,job)=>{
  if(!Array.isArray(entries)||entries.length<1||entries.length>100)throw Error('Queue must contain 1–100 scripts.');
  entries.forEach(validate);
  const pick=await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory']});
  if(pick.canceled)return null;
  const results=[];
  for(let i=0;i<entries.length;i++){
   if(job.cancelled)break;
   emit({message:'Queue item '+(i+1)+' / '+entries.length,batchIndex:i,state:'Generating'});
   try{const out=await generateSpeech(call,entries[i],job);const dest=path.join(pick.filePaths[0],'Social-TTS-'+Date.now()+'-'+(i+1)+'.wav');fs.copyFileSync(out,dest);results.push({i,state:'Exported',file:dest});emit({batchIndex:i,state:'Exported',message:'Exported '+path.basename(dest)});}
   catch(e){results.push({i,state:job.cancelled?'Cancelled':'Failed',error:e.message});emit({batchIndex:i,state:job.cancelled?'Cancelled':'Failed',message:e.message});}
  }
  return results;
 }));
 async function exportAudio(call,file,format){
  if(!file)throw Error('Generate audio first.');if(!['wav','mp3'].includes(format))throw Error('Unknown format.');
  const pick=await dialog.showSaveDialog(win,{defaultPath:'Social-TTS-Pro.'+format,filters:[{name:format.toUpperCase(),extensions:[format]}]});
  if(pick.canceled)return null;const dest=pick.filePath;
  if(format==='wav')fs.copyFileSync(file,dest);
  else await call(ffmpeg(),['-hide_banner','-loglevel','error','-y','-i',file,'-codec:a','libmp3lame','-q:a','2',dest]);
  return dest;
 }
 handle('export',format=>exclusive(call=>exportAudio(call,lastAudio,format)));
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
 if(smokeMode){
  const wav=Buffer.alloc(44+96000);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(48000,24);wav.writeUInt32LE(96000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(96000,40);
  const fixture=path.join(root,'history-smoke.wav');fs.writeFileSync(fixture,wav);
  history.add(fixture,{text:'History smoke សួស្តី 你好',engine:'vox',language:'mixed',voice:'Natural',speed:1,pause:.25,style:'News Reader',quality:'Studio',consistency:'Locked'});
  fs.rmSync(fixture);
  win.webContents.once('did-finish-load',async()=>{
   try{
    const result=await win.webContents.executeJavaScript(`(async()=>{
      const $=id=>document.getElementById(id), wait=async(fn)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,80));}throw Error('UI smoke timeout');};
      await wait(()=>document.querySelectorAll('.model-row').length===2&&$('default-speed'));
      if($('quality').value!=='Studio'||$('consistency').value!=='Locked')throw Error('Voice quality defaults missing');
      const profiles=await window.studio.voiceProfiles();if(!profiles.ok||profiles.value.saved.length!==0)throw Error('Voice profile state invalid');
      if(!window.studio||document.querySelector('.brand img.logo').naturalWidth<=0)throw Error('Brand or bridge missing');
      document.querySelector('[data-page="history"]').click();
      await wait(()=>$('historyList').textContent.includes('History smoke'));
      const history=await window.studio.historyList();if(!history.ok||history.value.length!==1||history.value[0].duration!==1)throw Error('History metadata invalid');
      const recording=$('historyList').querySelector('audio');recording.preload='metadata';recording.load();
      await wait(()=>recording.readyState>=1);if(Math.abs(recording.duration-1)>0.1)throw Error('History audio failed');
      $('historySearch').value='not found';$('historySearch').dispatchEvent(new Event('input'));if(!$('historyList').textContent.includes('No matching'))throw Error('History filter failed');
      $('historySearch').value='';$('historySearch').dispatchEvent(new Event('input'));
      Array.from($('historyList').querySelectorAll('button')).find(b=>b.textContent==='Reuse script').click();
      await wait(()=>$('text').value.includes('History smoke')&&!$('studio').hidden);
      document.querySelector('.settings-nav').click();
      if($('settings').hidden)throw Error('Settings failed to open');
      $('default-speed').value='1.2';$('saveSettings').click();
      await wait(()=>$('settingsMessage').textContent.includes('Settings saved'));
      const saved=await window.studio.settings();if(!saved.ok||saved.value.speed!==1.2)throw Error('Settings persistence failed');
      document.querySelector('[data-page="studio"]').click();
      $('text').value='Test Khmer: សួស្តី';$('text').dispatchEvent(new Event('input'));
      $('generate').click();
      await wait(()=>$('message').textContent.includes('Install this model')||$('message').textContent.includes('Intel Mac synthesis'));
      if($('studio').hidden||!$('queue').hidden)throw Error('Generate navigated to queue');
      $('addQueue').click();document.querySelector('[data-page="queue"]').click();
      await wait(()=>$('queueList').textContent.includes('Test Khmer'));
      return true;
    })()`);
    app.exit(result?0:1);
   }catch(e){console.error(e);app.exit(1);}
  });
  setTimeout(()=>app.exit(1),30000).unref();
 }

});
app.on('before-quit',()=>{stop();closeSession();});
app.on('window-all-closed',()=>app.quit());

