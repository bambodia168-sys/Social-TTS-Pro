const {app,BrowserWindow,ipcMain,dialog,protocol,shell,nativeTheme,Tray,Menu,powerSaveBlocker} = require('electron');
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {spawn}=require('node:child_process'), {validate,atomicWrite,run}=require('./core.cjs');
const {VOICES,ENGINES,PINS,DEFAULTS,findShared,workerEnvironment,findPython,cleanSettings,concise}=require('./runtime.cjs');
const {SpeechSession}=require('./session.cjs');
const {HistoryStore,isHistoryId}=require('./history.cjs');
const {JobStore}=require('./jobs.cjs');
const {VoiceLibrary}=require('./voices.cjs');
const {resolveAudio,audioResponse,audioInfo,audioBuffer}=require('./audio.cjs');
protocol.registerSchemesAsPrivileged([{scheme:'studio-audio',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);
const smokeMode=process.argv.includes('--studio-smoke-test');
if(smokeMode){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'social-tts-smoke-'));
 app.setPath('userData',tmp);
 process.on('exit',()=>{try{fs.rmSync(tmp,{recursive:true,force:true});}catch{}});
}
let win,root,history,jobs,voices,tray=null,quitting=false,previewTemp=null,lastHistoryId=null,active=null,lastAudio=null,lastVoice=null,session=null,settings={...DEFAULTS};
if(!smokeMode&&!app.requestSingleInstanceLock()){app.quit();}
app.on('second-instance',()=>{if(win&&!win.isDestroyed()){win.show();win.focus();}});
app.on('activate',()=>{if(win&&!win.isDestroyed())win.show();});
const healthy=new Map(), failures=new Map(), computeStatus=new Map(), recentLogs=[];
function read(file,fallback){try{return JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));}catch{return fallback;}}
function log(line){const text=String(line||'').trim();if(!text)return;recentLogs.push(text.slice(-10000));while(recentLogs.length>100)recentLogs.shift();}
function closeSession(){if(session){session.worker.close();session=null;}}
function markHealth(e,value){healthy.set(e,value);failures.delete(e);}
function markFailure(e,error){healthy.delete(e);computeStatus.delete(e);failures.set(e,concise(error));log(error);}
function updateSettings(changes){closeSession();settings=cleanSettings(changes,settings);atomicWrite(path.join(root,'settings.json'),settings);return settings;}
function pickRuntimeData(){let freeBytes=null;try{const st=fs.statfsSync(root);freeBytes=st.bavail*st.bsize;}catch{}return {root,models:modelRoot(),ffmpeg:findShared(settings),platform:process.platform,architecture:process.arch,version:app.getVersion(),cpuCount:os.availableParallelism(),freeBytes};}
const worker=()=>path.join(app.isPackaged?process.resourcesPath:path.join(__dirname,'..'),'runtime','worker.py');
const modelRoot=()=>path.join(root,'models');
function voicePath(voice){
 if(!VOICES.includes(voice))throw Error('Unknown voice profile.');
 return path.join(root,'voice-profiles',voice.toLowerCase().replaceAll(' ','-')+'.wav');
}
function previewUrl(){return lastHistoryId?'studio-audio://history/'+lastHistoryId+'.wav':'studio-audio://preview/audio.wav?t='+Date.now();}
function ownedAudio(url){return resolveAudio(url,{preview:lastAudio,history,jobs,voices});}
function setPreview(file,voice,historyId=null,temp=null){
 const old=previewTemp;
 lastAudio=file;lastVoice=voice;lastHistoryId=historyId;previewTemp=temp;
 // Only remove transient generation folders we created, never persisted history.
 if(old&&old!==temp)try{fs.rmSync(old,{recursive:true,force:true});}catch(error){log(error.message);}
}
function voiceProfiles(){
 return {saved:VOICES.filter(v=>fs.existsSync(voicePath(v))),canSave:lastVoice&&fs.existsSync(lastVoice.anchor)?lastVoice.voice:null};
}
const runtimeRoot=e=>path.join(root,'runtime',e);
const python=e=>path.join(runtimeRoot(e),process.platform==='win32'?'Scripts/python.exe':'bin/python');
const ffmpeg=()=>require('ffmpeg-static').replace('app.asar','app.asar.unpacked');
const engineCheck=e=>{if(!['vox','kokoro'].includes(e)) throw Error('Unknown engine'); return e;};
function status(){
 return ENGINES.map(engine=>({engine,runtime:fs.existsSync(python(engine)),model:fs.existsSync(path.join(modelRoot(),engine,'.social-model.json')),health:healthy.get(engine)||null,error:failures.get(engine)||null,compute:computeStatus.get(engine)||null}));
}
function emit(data){if(win&&!win.isDestroyed())win.webContents.send('studio:progress',data);}
async function exclusive(fn){
 if(active)throw Error('Another operation is already running.');
 const job={cancelled:false,proc:null,session:null,conversion:false};active=job;
 const call=async(command,args,opts={})=>{
  if(job.cancelled)throw Error('Cancelled');
  await run(command,args,{...opts,onSpawn:p=>{job.proc=p;if(job.cancelled)p.kill();}});
  if(job.cancelled)throw Error('Cancelled');
 };
 try{return await fn(call,job);}finally{if(job.blocker!=null&&powerSaveBlocker.isStarted(job.blocker))powerSaveBlocker.stop(job.blocker);active=null;}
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
 root=app.getPath('userData');fs.mkdirSync(root,{recursive:true});history=new HistoryStore(root);jobs=new JobStore(root);voices=new VoiceLibrary(root);settings=cleanSettings(read('settings.json',{}));const savedDir=read('settings.json',{}).ffmpegDir;if(typeof savedDir==='string'&&path.isAbsolute(savedDir))settings.ffmpegDir=savedDir;
 nativeTheme.themeSource=settings.theme;
 protocol.handle('studio-audio',request=>audioResponse(request,ownedAudio(request.url)));
 handle('audioInfo',url=>{const file=ownedAudio(url);if(!file)throw Error('Recording unavailable.');return audioInfo(file);});
 handle('audioBuffer',url=>{const file=ownedAudio(url);if(!file)throw Error('Recording unavailable.');return audioBuffer(file);});
 handle('openAudio',async url=>{const file=ownedAudio(url);if(!file)throw Error('Recording unavailable.');const result=await shell.openPath(file);if(result)throw Error(result);return true;});
 handle('previewInfo',()=>lastAudio?{url:previewUrl()}:null);
 handle('latestPreview',()=>{
  if(active||lastAudio)return null;
  const entry=history.list().find(item=>item.hasAudio);
  if(!entry)return null;
  const file=history.audio(entry.id);
  setPreview(file,null,entry.id); // Restore the last recording, not its script or voice selection.
  return {url:previewUrl(),title:entry.title};
 });
 handle('voiceLibraryList',()=>voices.list());
 handle('voiceLibrarySave',(id,name)=>{if(active)throw Error('Wait for generation to finish.');return voices.save(history.get(id),history.reference(id),name);});
 handle('voiceLibraryRename',(id,name)=>{if(active)throw Error('Wait for generation to finish.');return voices.rename(id,name);});
 handle('voiceLibraryDelete',async id=>{
  if(active)throw Error('Wait for generation to finish.');
  const voice=voices.get(id),confirm=await dialog.showMessageBox(win,{type:'warning',buttons:['Keep voice','Delete voice'],defaultId:0,cancelId:0,message:'Delete '+voice.name+'?',detail:'This removes the library copy only. Existing recordings and conversions are unchanged. Drafts or queued scripts using this voice must select another.'});
  if(confirm.response!==1||active)return false;voices.delete(id);return true;
 });
 handle('historySegment',(id,index)=>{const segment=history.segment(id,index);return {url:'studio-audio://history-segment/'+id+'/'+index+'.wav',duration:segment.duration,text:segment.text};});
 handle('historyList',()=>history.list());
 handle('historyGet',id=>history.get(id));
 handle('historyRename',(id,title)=>{if(active)throw Error('Wait for generation to finish.');return history.rename(id,title);});
 handle('historyDelete',async id=>{
  if(active)throw Error('Wait for generation to finish.');
  const entry=history.get(id);
  const confirm=await dialog.showMessageBox(win,{type:'warning',buttons:['Cancel','Delete recording'],defaultId:0,cancelId:0,message:'Delete '+entry.title+'?',detail:'This removes the local history audio and its saved reference. Exported files and voice profiles are unchanged. Scripts linked to this reference will need another voice.'});
  if(confirm.response!==1)return {deleted:false};
  if(active)throw Error('Wait for generation to finish.');
  const clearedPreview=lastHistoryId===id;
  history.delete(id);
  if(clearedPreview)setPreview(null,null);
  return {deleted:true,clearedPreview};
 });
 handle('historyRestore',id=>{
  if(active)throw Error('Wait for generation to finish.');
  const entry=history.get(id),file=history.audio(id);
  setPreview(file,entry.hasReference?{voice:entry.data.voice,anchor:history.reference(id)}:null,id);
  return {entry,url:previewUrl()};
 });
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
 handle('setTheme',theme=>{if(!['dark','light'].includes(theme))throw Error('Invalid appearance.');settings={...settings,theme};nativeTheme.themeSource=theme;atomicWrite(path.join(root,'settings.json'),settings);return theme;});
 function pendingJobs(){return jobs.list().filter(j=>{try{if(history.get(j.id).hasAudio){if(!active)try{jobs.delete(j.id);}catch{}return false;}return true;}catch{return true;}});}
 handle('pendingJobs',pendingJobs);
 handle('jobSegment',(id,index)=>{
  const segment=jobs.segment(id,index);
  return {url:'studio-audio://segment/'+id+'/'+index+'.wav',duration:segment.duration};
 });
 handle('discardJob',async id=>{
  if(active)throw Error('Pause the active conversion first.');
  jobs.get(id);const confirm=await dialog.showMessageBox(win,{type:'warning',buttons:['Keep conversion','Discard conversion'],defaultId:0,cancelId:0,message:'Discard this unfinished conversion?',detail:'Completed segments saved for this conversion will be removed. History, exported audio and models remain unchanged.'});
  if(confirm.response!==1||active)return {discarded:false};
  const clearedPreview=lastAudio===path.join(jobs.dir(id),'speech.wav');
  if(clearedPreview)setPreview(null,null);
  jobs.delete(id);return {discarded:true,clearedPreview};
 });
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
  const safe=items.map(item=>({data:validate(item.data),pendingJobId:isHistoryId(item.pendingJobId)?item.pendingJobId:null,state:['Queued','Generating','Exported','Failed','Cancelled','Interrupted'].includes(item.state)?item.state:'Queued'}));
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
 async function generateSpeech(call,d,job,source='studio',resumeId=null){
  const started=performance.now();
  const saved=resumeId?jobs.get(resumeId):null;
  d=validate(saved?saved.data:d);const e=d.engine;engineCheck(e);requireCompatiblePlatform();
  if(!fs.existsSync(python(e))||!fs.existsSync(path.join(modelRoot(),e,'.social-model.json')))throw Error('Install this model and runtime in Models first.');
  const device=['auto','cpu','cuda','mps'].includes(d.device)?d.device:'auto',locked=e==='vox'&&d.consistency==='Locked';
  let initialRef=null;
  if(!saved&&locked){
   if(d.libraryVoiceId&&voices.get(d.libraryVoiceId).voice!==d.voice)throw Error('The selected library voice does not match the character preset.');
   if(d.historyVoiceId&&history.get(d.historyVoiceId).data.voice!==d.voice)throw Error('The selected history voice does not match the character preset.');
   initialRef=d.libraryVoiceId?voices.audio(d.libraryVoiceId):d.historyVoiceId?history.reference(d.historyVoiceId):(fs.existsSync(voicePath(d.voice))?voicePath(d.voice):null);
  }
  const record=saved||jobs.create(d,initialRef,source);
  const dir=jobs.dir(record.id),raw=path.join(dir,'raw.wav'),out=path.join(dir,'speech.wav'),anchor=path.join(dir,'voice-anchor.wav'),reference=record.hasReference?path.join(dir,'reference.wav'):null;
  job.conversion=true;
  if(job.blocker==null)job.blocker=powerSaveBlocker.start('prevent-app-suspension');
  jobs.update(record.id,'Running');
  emit({stage:'load',message:saved?'Restoring saved conversion…':'Conversion saved locally',jobId:record.id,...(source==='queue'?{batchIndex:job.batchIndex,state:'Generating'}:{})});
  try{
   if(!session||session.worker.dead||session.engine!==e){closeSession();session={engine:e,worker:new SpeechSession(python(e),['-u',worker(),'serve'],workerEnvironment(settings,true),log)};}
   job.session=session.worker;job.proc=session.worker.proc;
   const result=await session.worker.request({...d,engine:e,models:modelRoot(),output:raw,device,fallback:settings.fallback,checkpointDir:path.join(dir,'checkpoints'),voiceReference:reference,voiceAnchor:locked&&!reference?anchor:null,replaceSegment:record.replaceSegment,seedVariant:record.seedVariant},event=>{
    if(event.health)markHealth(e,event.health);
    if(event.modelLoadSeconds!=null)log('Model ready: '+event.modelLoadSeconds+'s · '+(event.warmModel?'warm':'cold')+' · CPU threads '+event.cpuThreads);
    if(event.deviceReason){computeStatus.set(e,{device:event.device,reason:event.deviceReason});log('Compute: '+event.deviceReason);}
    emit({...event,engine:e,jobId:record.id});
   });
   job.session=null;
   if(job.cancelled)throw Error('Paused');
   if(result.health)markHealth(e,result.health);
   if(settings.keepWarm)session.worker.idle();else closeSession();
   emit({stage:'encode',message:'Assembling and mastering saved speech',percent:97,jobId:record.id});
   await call(ffmpeg(),['-hide_banner','-loglevel','error','-y','-i',raw,'-af','atempo='+d.speed+',highpass=f=60,alimiter=limit=0.95:level=false','-ar','48000','-ac','1','-c:a','pcm_s16le',out]);
   if(fs.statSync(out).size<=44)throw Error('Empty speech output.');
   const ref=locked?(reference||(result.voiceAnchor&&fs.existsSync(anchor)?anchor:null)):null;
   let entry;
   try{entry=history.record(d,out,ref,{id:record.id,source:record.source,device:result.device||device,performance:{elapsedSeconds:Math.max(.001,(performance.now()-started)/1000),resumed:!!saved||!!record.revisionOf},checkpoints:path.join(dir,'checkpoints'),initialReference:record.hasReference,revisionOf:record.revisionOf,replacedSegment:record.replaceSegment});}catch(error){log('History save failed: '+error.message);}
   if(entry){
    const file=history.file(entry.id,'audio.wav'),savedRef=entry.hasReference?history.file(entry.id,'reference.wav'):null;
    setPreview(file,savedRef?{voice:d.voice,anchor:savedRef}:null,entry.id);
    try{jobs.delete(record.id);}catch(error){log(error.message);}
    return {file,historyId:entry.id,url:previewUrl(),data:record.data};
   }
   jobs.update(record.id,'Saved','History could not be written. Resume to retry archiving.');
   setPreview(out,ref?{voice:d.voice,anchor:ref}:null);
   return {file:out,historyId:null,url:previewUrl(),data:record.data,warning:'Audio is saved in unfinished conversions. Export now or resume to retry archiving.'};
  }catch(error){
   closeSession();
   if(!job.cancelled&&!healthy.has(e))markFailure(e,error.message);
   try{jobs.update(record.id,job.cancelled?'Paused':'Interrupted',job.cancelled?null:error.message);}catch(e){log(e.message);}
   if(job.cancelled)throw Error('Conversion paused. Completed segments are saved.');
   throw error;
  }finally{job.session=null;}
 }
 handle('generate',d=>exclusive((call,job)=>generateSpeech(call,d,job).then(({file,...result})=>result)));
 handle('regenerateSegment',(id,index,device)=>exclusive(async(call,job)=>{
  if(!['auto','cpu','cuda','mps'].includes(device))throw Error('Invalid compute device.');
  requireCompatiblePlatform();
  if(!fs.existsSync(python('vox'))||!fs.existsSync(path.join(modelRoot(),'vox','.social-model.json')))throw Error('Install VoxCPM2 and runtime in Models first.');
  const revision=jobs.createRevision(history,id,index,device);
  return generateSpeech(call,null,job,'studio',revision.id).then(({file,...result})=>result);
 }));
 handle('resumeJob',(id,device)=>exclusive((call,job)=>{
  try{const entry=history.get(id);if(entry.hasAudio){setPreview(history.audio(id),entry.hasReference?{voice:entry.data.voice,anchor:history.reference(id)}:null,id);return {historyId:id,url:previewUrl(),data:entry.data};}}catch{}
  if(device!==undefined)jobs.setDevice(id,device);
  return generateSpeech(call,null,job,'studio',id).then(({file,...result})=>result);
 }));
 handle('batch',entries=>exclusive(async(call,job)=>{
  if(!Array.isArray(entries)||entries.length<1||entries.length>100)throw Error('Queue must contain 1–100 scripts.');
  entries.forEach(validate);
  const pick=await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory']});
  if(pick.canceled)return null;
  const results=[];
  for(let i=0;i<entries.length;i++){
   if(job.cancelled)break;
   job.batchIndex=i;
   emit({message:'Queue item '+(i+1)+' / '+entries.length,batchIndex:i,state:'Generating'});
   let result;try{
    const pending=isHistoryId(entries[i].pendingJobId)?entries[i].pendingJobId:null;
    let archived=false;
    if(pending){
     try{const entry=history.get(pending);if(entry.hasAudio){const file=history.audio(pending);setPreview(file,entry.hasReference?{voice:entry.data.voice,anchor:history.reference(pending)}:null,pending);result={file,historyId:pending};archived=true;}}catch{}
    }
    if(!archived){
     const resume=pending&&fs.existsSync(path.join(jobs.dir(pending),'job.json'))?pending:null;
     result=await generateSpeech(call,entries[i],job,'queue',resume);
    }
    const dest=path.join(pick.filePaths[0],'Social-TTS-'+Date.now()+'-'+(i+1)+'.wav');fs.copyFileSync(result.file,dest);results.push({i,state:'Exported',file:dest,historyId:result.historyId,warning:result.warning,preview:true});emit({batchIndex:i,state:'Exported',message:'Exported '+path.basename(dest)});}
   catch(e){results.push({i,state:job.cancelled?'Cancelled':'Failed',error:e.message,historyId:result?.historyId,preview:!!result});emit({batchIndex:i,state:job.cancelled?'Cancelled':'Failed',message:e.message});}
  }
  return results;
 }));
 async function exportAudio(call,file,format,title='Social-TTS-Pro'){
  if(!file)throw Error('Generate audio first.');if(!['wav','mp3'].includes(format))throw Error('Unknown format.');
  const stem=title.replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').replace(/[. ]+$/,'').slice(0,80)||'Social-TTS-Pro';
  const pick=await dialog.showSaveDialog(win,{defaultPath:stem+'.'+format,filters:[{name:format.toUpperCase(),extensions:[format]}]});
  if(pick.canceled)return null;const dest=pick.filePath;
  if(format==='wav')fs.copyFileSync(file,dest);
  else await call(ffmpeg(),['-hide_banner','-loglevel','error','-y','-i',file,'-codec:a','libmp3lame','-q:a','2',dest]);
  return dest;
 }
 handle('export',format=>exclusive(call=>exportAudio(call,lastAudio,format)));
 handle('historyExport',(id,format)=>exclusive(call=>exportAudio(call,history.audio(id),format,history.get(id).title)));
 handle('import',async()=>{
  const p=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'Text scripts',extensions:['txt','md']}]});
  if(p.canceled)return null;
  if(fs.statSync(p.filePaths[0]).size>1000000)throw Error('Script is too large.');
  return fs.readFileSync(p.filePaths[0],'utf8');
 });
 handle('save',data=>{if(!data||typeof data.text!=='string'||data.text.length>100000)throw Error('Draft too large or invalid.');atomicWrite(path.join(root,'draft.json'),data);return true;});
 handle('load',()=>{try{return JSON.parse(fs.readFileSync(path.join(root,'draft.json'),'utf8'));}catch{return null;}});
 win=new BrowserWindow({width:1280,height:850,minWidth:820,minHeight:620,backgroundColor:settings.theme==='light'?'#f3f6fb':'#10151d',title:'Social TTS Pro',icon:path.join(__dirname,'assets','icon.png'),webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 if(process.platform==='darwin'&&!app.isPackaged)app.dock.setIcon(path.join(__dirname,'assets','icon.png'));
 win.on('close',event=>{
  if(!quitting&&active?.conversion&&settings.background){
   event.preventDefault();
   if(!tray){
    try{
     tray=new Tray(path.join(__dirname,'assets','icon.png'));
     tray.setToolTip('Social TTS Pro · conversion in background');
     tray.setContextMenu(Menu.buildFromTemplate([{label:'Open Social TTS Pro',click:()=>{win.show();win.focus();}},{label:'Pause and quit',click:()=>app.quit()}]));
     tray.on('click',()=>{win.show();win.focus();});
    }catch(error){log(error.message);return;}
   }
   win.hide();
  }
 });
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 win.webContents.on('will-navigate',event=>event.preventDefault());
 if(smokeMode){
  const fixture=path.join(root,'smoke-history.wav'),longFixture=path.join(root,'smoke-3m08.wav'),rate=48000,frames=rate;
  const b=Buffer.alloc(44+frames*2);b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(frames*2,40);
  for(let i=0;i<frames;i++)b.writeInt16LE(Math.round(3000*Math.sin(2*Math.PI*220*i/rate)),44+i*2);
  fs.writeFileSync(fixture,b);
  // Match the reported 3m08s 48 kHz mono WAV. Real FFmpeg output can include
  // metadata chunks between fmt and data; exercise long-range seeking.
  const seconds=188,pcmBytes=rate*seconds*2,long=Buffer.alloc(56+pcmBytes);
  b.copy(long,0,0,36);long.writeUInt32LE(long.length-8,4);long.write('LIST',36);long.writeUInt32LE(4,40);long.write('INFO',44);long.write('data',48);long.writeUInt32LE(pcmBytes,52);
  for(let i=0;i<seconds;i++)b.copy(long,56+i*rate*2,44);
  fs.writeFileSync(longFixture,long);
  const fixtureData={...DEFAULTS,text:'History test Khmer: សួស្តី',engine:'vox',language:'mixed',voice:'Woman'};
  const archived=path.join(root,'fixture-segments');fs.mkdirSync(archived);
  atomicWrite(path.join(archived,'plan.json'),{signature:'smoke-fixture',total:2,sampleRate:rate,chunks:['History test Khmer: សួស្តី','Segment two']});
  fs.copyFileSync(fixture,path.join(archived,'segment-000000.wav'));fs.copyFileSync(fixture,path.join(archived,'segment-000001.wav'));
  history.record(fixtureData,longFixture,fixture,{checkpoints:archived});
  history.record({...fixtureData,text:'Queue history test'},fixture,null,{source:'queue'});
  const interrupted=jobs.create({...fixtureData,text:'Interrupted fixture'},fixture);
  const cp=path.join(jobs.dir(interrupted.id),'checkpoints');fs.mkdirSync(cp);atomicWrite(path.join(cp,'plan.json'),{total:3,sampleRate:rate});fs.copyFileSync(fixture,path.join(cp,'segment-000000.wav'));
  jobs.update(interrupted.id,'Paused');
  fs.unlinkSync(fixture);fs.unlinkSync(longFixture);
 }
 win.loadFile(path.join(__dirname,'index.html'));
 if(smokeMode){
  win.webContents.once('did-finish-load',async()=>{
   try{
    const result=await win.webContents.executeJavaScript(`(async()=>{
      const $=id=>document.getElementById(id), wait=async(fn,label='UI')=>{for(let i=0;i<150;i++){if(fn())return;await new Promise(r=>setTimeout(r,80));}throw Error(label+' smoke timeout');};
      async function playback(id,seekAt=0,expectedDuration=188){
       const audio=$(id),player=document.querySelector('[data-player="'+id+'"]'),play=player.querySelector('.player-play'),seek=player.querySelector('.player-seek');
       await wait(()=>audio.readyState>=1&&Math.abs(audio.duration-expectedDuration)<.1,id+' metadata');
       await wait(()=>player.querySelectorAll('.player-wave rect').length>0,id+' waveform');
       audio.muted=true;
       if(seekAt){seek.value=String(seekAt);seek.dispatchEvent(new Event('input'));await wait(()=>Math.abs(audio.currentTime-seekAt)<.5&&!audio.seeking,id+' seek');}
       if(!audio.paused)play.click();
       play.click();await wait(()=>!audio.paused&&audio.currentTime>seekAt+.12,id+' playback');
       play.click();await wait(()=>audio.paused,id+' pause');
      }
      await wait(()=>document.querySelectorAll('.model-row').length===2&&$('default-speed'));
      if($('quality').value!=='Studio'||$('consistency').value!=='Locked')throw Error('Voice quality defaults missing');
      const profiles=await window.studio.voiceProfiles();if(!profiles.ok||profiles.value.saved.length!==0)throw Error('Voice profile state invalid');
      await wait(()=>$('themeLabel').textContent==='Light mode'&&!$('recoveryPanel').hidden);
      await wait(()=>!$('export').disabled&&Number.isFinite($('audio').duration)&&$('audio').duration>0,'existing Studio preview');
      if($('message').textContent.includes('Last recording:')||document.querySelector('.audio-info')||!$('cancel').hidden)throw Error('Old preview labels or idle pause are visible');
      const recovery=await window.studio.pendingJobs();if(!recovery.ok||recovery.value[0].completed!==1||recovery.value[0].total!==3||recovery.value[0].audioSeconds!==1)throw Error('Checkpoint recovery failed');
      if($('device').value!=='auto'||!$('computeHint').textContent.includes('Check hardware'))throw Error('Compute mode not visible');
      const invalid=await window.studio.jobSegment(recovery.value[0].id,1);if(invalid.ok)throw Error('Unfinished segment exposed');
      const segment=await window.studio.jobSegment(recovery.value[0].id,0);if(!segment.ok||segment.value.duration!==1)throw Error('Saved segment preview missing');
      document.querySelector('.recovery-actions button[title="Play the latest saved segment"]').click();
      await wait(()=>!$('segmentPreview').hidden&&Number.isFinite($('segmentAudio').duration)&&$('segmentAudio').duration>0);
      await wait(()=>!document.querySelector('[data-player=segmentAudio] .player-play').disabled);
      $('segmentAudio').muted=true;window.studioPlayer.pause('segmentAudio');$('segmentAudio').currentTime=0;
      await playback('segmentAudio',0,1);
      $('closeSegment').click();if(!$('segmentPreview').hidden)throw Error('Segment player close failed');
      $('themeToggle').click();await wait(()=>document.documentElement.dataset.theme==='light');
      const theme=await window.studio.settings();if(!theme.ok||theme.value.theme!=='light')throw Error('Theme persistence failed');
      $('themeToggle').click();await wait(()=>document.documentElement.dataset.theme==='dark');
      if(!window.studio||document.querySelector('.brand img.logo').naturalWidth<=0)throw Error('Brand or bridge missing');
      document.querySelector('[data-page="history"]').click();
      await wait(()=>document.querySelectorAll('.history-item').length===2&&!$('historyDetail').hidden);
      $('historySearch').value='History test Khmer';$('historySearch').dispatchEvent(new Event('input'));
      await wait(()=>document.querySelectorAll('.history-item').length===1);
      document.querySelector('.history-item').click();
      await wait(()=>$('historyTitle').textContent.includes('History test Khmer')&&!$('historyReuse').disabled);
      $('historyName').value='Saved Khmer news';$('historyRename').click();
      await wait(()=>$('historyTitle').textContent==='Saved Khmer news');
      await wait(()=>Number.isFinite($('historyAudio').duration)&&$('historyAudio').duration>0);
      await wait(()=>!document.querySelector('[data-player=historyAudio] .player-play').disabled);
      await playback('historyAudio',74);
      $('historySegments').open=true;
      await wait(()=>$('historySegmentText').textContent.includes('History test Khmer'),'segment script');
      await playback('historySegmentAudio',0,1);
      $('historySegmentIndex').value='2';$('historySegmentIndex').dispatchEvent(new Event('change'));
      await wait(()=>$('historySegmentText').textContent==='Segment two','second segment');
      $('libraryVoiceName').value='News Anchor';$('saveLibraryVoice').click();
      await wait(()=>$('historyMessage').textContent.includes('Saved News Anchor'),'save voice');
      document.querySelector('[data-page="voices"]').click();
      await wait(()=>$('voiceTitle').textContent==='News Anchor'&&!$('voiceDetail').hidden,'voice library');
      await playback('voiceAudio',0,1);
      $('voiceRenameInput').value='Khmer Anchor';$('voiceRename').click();
      await wait(()=>$('voiceTitle').textContent==='Khmer Anchor','rename voice');
      $('voiceUse').click();
      await wait(()=>$('historyVoiceName').textContent.includes('Khmer Anchor')&&!$('studio').hidden,'reuse voice');
      document.querySelector('[data-page="history"]').click();
      await wait(()=>$('historyTitle').textContent==='Saved Khmer news'&&!$('historyDetail').hidden);
      $('historyRestore').click();
      await wait(()=>$('history').hidden&&$('text').value.includes('History test Khmer')&&!$('export').disabled);
      if($('historyVoiceSelected').hidden)throw Error('History voice restore failed');
      await playback('audio',130);
      // Force a media-load failure in the test only; verify independent local
      // byte-buffer fallback really decodes and plays the same long recording.
      if(!$('audio').src.startsWith('blob:')){
       $('audio').dispatchEvent(new Event('error'));
       await wait(()=>$('audio').src.startsWith('blob:')&&$('audio').readyState>=1,'local byte fallback');
      }
      await playback('audio',100);
      if(!$('audio').src.startsWith('blob:'))throw Error('Local fallback not used');
      $('clearHistoryVoice').click();
      document.querySelector('.settings-nav').click();
      if($('settings').hidden)throw Error('Settings failed to open');
      $('default-speed').value='1.2';$('cpuThreads').value='4';$('saveSettings').click();
      await wait(()=>$('settingsMessage').textContent.includes('Settings saved'));
      const saved=await window.studio.settings();if(!saved.ok||saved.value.speed!==1.2||saved.value.cpuThreads!==4)throw Error('Settings persistence failed');
      document.querySelector('[data-page="studio"]').click();
      $('text').value='Test Khmer: សួស្តី';$('text').dispatchEvent(new Event('input'));
      $('generate').click();
      await wait(()=>$('message').textContent.includes('Install this model')||$('message').textContent.includes('Intel Mac synthesis'));
      if($('studio').hidden||!$('queue').hidden)throw Error('Generate navigated to queue');
      const stored=await window.studio.historyList();if(!stored.ok||stored.value.length!==2)throw Error('Failed generation changed history');
      $('addQueue').click();document.querySelector('[data-page="queue"]').click();
      await wait(()=>$('queueList').textContent.includes('Test Khmer'));
      return true;
    })()`,true);
    if(!result)throw Error('Functional smoke failed');
    // Reuse the actual packaged Chromium renderer and verify geometry at both
    // supported sizes in both themes, not just class names.
    for(const [width,height] of [[1280,850],[820,620]]){
     win.setSize(width,height);
     await new Promise(r=>setTimeout(r,250));
     for(const theme of ['dark','light']){
      const layout=await win.webContents.executeJavaScript(`(async()=>{
       const $=id=>document.getElementById(id),rect=e=>e.getBoundingClientRect();
       document.querySelector('[data-page="studio"]').click();
       if(document.documentElement.dataset.theme!=='${theme}')$('themeToggle').click();
       for(let i=0;i<50&&document.documentElement.dataset.theme!=='${theme}';i++)await new Promise(r=>setTimeout(r,40));
       if(document.documentElement.dataset.theme!=='${theme}')throw Error('Failed layout theme switch');
       // Hide only the synthetic interrupted-job fixture, exercising the normal
       // idle dock without changing any conversion data.
       $('recoveryPanel').hidden=true;$('message').textContent='';$('studio').scrollTop=0;
       await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
       const player=document.querySelector('[data-player=audio]'),dock=document.querySelector('.transport'),seek=player.querySelector('.player-seek'),wave=player.querySelector('.player-wave'),footer=$('appFooter'),gear=document.querySelector('.settings-nav'),actions=document.querySelector('.studio-actions .actions');
       const p=rect(player),d=rect(dock),s=rect(seek),w=rect(wave),f=rect(footer),g=rect(gear),a=rect(actions);
       const fail=reason=>{throw Error(reason+' · '+innerWidth+'×'+innerHeight+' · '+document.documentElement.dataset.theme+' '+JSON.stringify({player:p.width,dock:d.width,seek:s.width,wave:w.width,footer:f.bottom,actions:a.bottom,screen:innerHeight}));};
       if(Math.abs(p.width-d.width)>3||s.width<p.width-34||w.width<p.width-34)fail('Audio player, waveform or scrubber is not full width');
       if(p.x<d.x-1||p.right>d.right+1||player.scrollWidth>player.clientWidth+2)fail('Player overflows horizontally');
       if(a.top<p.bottom-1||a.bottom>f.top+2)fail('Action row overlaps player or footer');
       if(Math.abs(f.bottom-innerHeight)>2||!footer.textContent.includes('v0.1.8')||!footer.textContent.includes('Ton Samith'))fail('Main footer not at bottom');
       if(innerHeight-g.bottom>50||!gear.closest('aside')||document.querySelector('aside').innerText.includes('Offline-first'))fail('Settings is not at bottom left');
       if(!$('cancel').hidden||$('cancel').closest('.studio-actions')||document.querySelector('.audio-info'))fail('Redundant controls or preview caption');
       // Exercise active and idle state transitions independently of real inference.
       if(!begin('studio','generate','Simulated render','vox'))fail('Could not enter render state');
       if($('cancel').hidden||$('cancel').disabled||$('cancel').textContent!=='Pause conversion'||!$('cancel').closest('#studioTask'))fail('Conversion pause not available in progress card');
       finish();if(!$('cancel').hidden)fail('Pause should be hidden when idle');
       return {width:innerWidth,height:innerHeight,theme:document.documentElement.dataset.theme,player:Math.round(p.width),scrubber:Math.round(s.width)};
      })()`,true);
      console.log('Responsive Studio layout PASS '+JSON.stringify(layout));
     }
    }
    app.exit(0);
   }catch(e){console.error(e);app.exit(1);}
  });
  setTimeout(()=>app.exit(1),85000).unref();
 }

});
app.on('before-quit',()=>{quitting=true;stop();closeSession();if(tray){tray.destroy();tray=null;}});
app.on('window-all-closed',()=>app.quit());

