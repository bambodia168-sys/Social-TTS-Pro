'use strict';
const $=id=>document.getElementById(id), api=window.studio;
const icons={sun:'M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8',history:'M3 12a9 9 0 1 1 2.7 6.4M3 4v8h8M12 7v5l3 2',refresh:'M20 11a8 8 0 0 0-14-5L3 9m0-5v5h5M4 13a8 8 0 0 0 14 5l3-3m0 5v-5h-5',restore:'M4 7h8a6 6 0 0 1 0 12H9M4 7l5-5M4 7l5 5',trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM9 3h6l.5 3 2 .9 2.5-1.1 2 3.4-2 2v1.6l2 2-2 3.4-2.5-1.1-2 .9-.5 3H9l-.5-3-2-.9L4 18.2l-2-3.4 2-2v-1.6l-2-2 2-3.4 2.5 1.1 2-.9L9 3',sliders:'M4 7h16M4 17h16M8 4v6M16 14v6',cpu:'M6 6h12v12H6ZM9 9h6v6H9ZM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4',shield:'M12 3 3 7v5c0 5 9 9 9 9s9-4 9-9V7ZM8 12l3 3 5-6',wave:'M3 12h2l3-8 4 16 4-13 3 5h2',mic:'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM5 11v1a7 7 0 0 0 14 0v-1M12 19v3M8 22h8',layers:'M12 3 2 8l10 5 10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',folder:'M3 6h7l2 2h9v12H3Z',save:'M4 3h14l3 3v15H3V3ZM7 3v7h10V3M7 21v-7h10v7',globe:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM2 12h20M12 2c-6 6-6 14 0 20M12 2c6 6 6 14 0 20',spark:'M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5Z',download:'M12 3v12M7 10l5 5 5-5M3 17v4h18v-4'};
document.querySelectorAll('[data-icon]').forEach(el=>{const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');const p=document.createElementNS(svg.namespaceURI,'path');p.setAttribute('d',icons[el.dataset.icon]);svg.append(p);el.append(svg);});
const voices=['Natural','Woman','Man','Child','Senior','Narrator','Lead Character','Supporting Character'];
const styles=['News Reader','Conversational','Professional','Educational','Storytelling','Documentary','Announcement'];
const emotions=['Neutral','Happy','Sad','Serious','Excited','Angry','Whispering'];
const tones=['Natural','High Pitch','Low Pitch'];
const fields=['text','pronunciation','language','engine','voice','quality','consistency','style','emotion','tone','speed','pause','device','format'];
const messages={voices:'voiceMessage',history:'historyMessage',studio:'message',models:'modelMessage',queue:'queueMessage',settings:'settingsMessage'};
const tasks={studio:['studioTask','studioPhase','studioElapsed','progress','studioDetail'],models:['modelTask','modelPhase','modelElapsed','modelProgress','modelDetail'],queue:['queueTask','queuePhase','queueElapsed','queueProgress','queueDetail']};
const errors={studio:'studioError',models:'modelError',queue:'queueError'};
let profiles={saved:[],canSave:null};
let pendingConversions=[],lastWorkerSignal=0,segmentRequest=0,lastVoxDevice='auto',segmentSelection=null;
let voiceItems=[],voiceSelected=null,libraryVoiceId=null,historySegmentRequest=0;
let historyItems=[],historySelected=null,historyEntry=null,historyVoiceId=null,historyLimit=30,historyFetch=0,historyDetailFetch=0;
let active=null,currentPage='studio',ready=[],audioReady=false,saveTimer,settings={},info={},queueWrites=Promise.resolve();
const queue=[];
const audioPlayers=['audio','historyAudio','segmentAudio','voiceAudio','historySegmentAudio'];
for(const id of audioPlayers)$(id).addEventListener('play',()=>{for(const other of audioPlayers)if(other!==id)window.studioPlayer.pause(other);});
const busy=()=>Boolean(active);
function options(id,list){const old=$(id).value;$(id).replaceChildren(...list.map(v=>new Option(v,v)));if(list.includes(old))$(id).value=old;}
function data(){const value=Object.fromEntries(fields.map(id=>[id,['speed','pause'].includes(id)?Number($(id).value):$(id).value]));if(value.engine==='kokoro')value.device='cpu';if(value.engine==='vox'&&value.consistency==='Locked'){if(libraryVoiceId)value.libraryVoiceId=libraryVoiceId;else if(historyVoiceId)value.historyVoiceId=historyVoiceId;}return value;}
function msg(page,message){$(messages[page]).textContent=message;}
function modelState(m){return !m?.model?'Model required':!m.runtime?'Runtime missing':m.error?'Runtime needs attention':m.health?'Runtime checked · weights present':'Weights present · runtime not checked';}
function update(){
 const vox=$('engine').value==='vox';
 options('voice',vox?voices:voices.slice(0,3));options('style',vox?styles:['News Reader']);options('emotion',vox?emotions:['Neutral']);options('tone',vox?tones:['Natural']);
 const locked=vox&&$('consistency').value==='Locked',role=$('voice').value,saved=profiles.saved.includes(role);
 $('voiceProfileControls').hidden=!vox;
 $('consistency').disabled=busy()||!vox;$('quality').disabled=busy()||!vox;
 $('historyVoiceSelected').hidden=!locked||!(historyVoiceId||libraryVoiceId);
 $('historyVoiceName').textContent=libraryVoiceId?'Library · '+(voiceItems.find(e=>e.id===libraryVoiceId)?.name||'Unavailable reference'):historyVoiceId?'History · '+(historyItems.find(e=>e.id===historyVoiceId)?.title||'Selected reference'):'';
 $('clearHistoryVoice').disabled=busy();
 $('voiceProfileStatus').textContent=locked&&(historyVoiceId||libraryVoiceId)?'Reusing the selected reference. Clear it to return to the preset.':!locked?'Voice identity may change between sentences.':saved?'Saved profile · reused for every script with this voice.':'First suitable sentence becomes the voice reference. Preview, then save this voice to reuse it.';
 $('saveVoice').disabled=busy()||!locked||saved||profiles.canSave!==role;
 $('resetVoice').disabled=busy()||!vox||!saved;
 $('style').disabled=busy()||!vox;$('emotion').disabled=busy()||!vox;$('tone').disabled=busy()||!vox;$('device').disabled=busy()||!vox;
 for(const id of ['text','pronunciation','language','engine','voice','speed','pause','format','import','save'])$(id).disabled=busy();
 $('capability').textContent=vox?'Studio quality keeps 20 synthesis steps. Voice locking reduces drift but does not guarantee pronunciation or identity.':'English-only; advanced delivery controls are unavailable.';
 if(vox&&$('device').value==='cpu')$('capability').textContent+=' CPU can be slow; select Auto to try hardware acceleration.';
 const installed=ready.find(m=>m.engine===$('engine').value);$('modelStatus').textContent=modelState(installed)+(installed?.error?' · '+installed.error:'');
 const mode=$('device').value,health=installed?.health,usable=d=>health?.[d]&&health[d+'Probe']!==false;
 $('computeHint').textContent=!vox?'Kokoro runs on CPU.':mode==='cpu'?'CPU selected · may be slow for long scripts.':!health?'Check hardware to detect available acceleration.':mode==='auto'?(usable('cuda')?'NVIDIA CUDA detected.':usable('mps')?'Apple MPS detected.':'No usable GPU accelerator; Auto uses CPU.'):(usable(mode)?mode.toUpperCase()+' detected.':mode.toUpperCase()+' unavailable. CPU fallback depends on Settings.');
 if(vox&&health?.mpsProbe===false)$('computeHint').textContent+=' MPS device test failed.';
 else if(vox&&health?.mpsProbe===true)$('computeHint').textContent+=' MPS device test passed.';
 if(vox&&installed?.compute)$('computeHint').textContent+=' Last selection: '+String(installed.compute.device).toUpperCase()+'.';
 $('checkDevice').disabled=busy()||!installed?.runtime;
 $('count').textContent=$('text').value.length.toLocaleString()+' characters';
 $('speedValue').textContent=Number($('speed').value).toFixed(2)+'×';$('pauseValue').textContent=Number($('pause').value).toFixed(2)+' s';
 $('generate').disabled=busy()||!$('text').value.trim();
 $('generate').lastChild.textContent=active?.page==='studio'&&active?.type==='generate'?' Generating…':' Generate speech';
 $('export').disabled=busy()||!audioReady;$('addQueue').disabled=busy()||!$('text').value.trim()||queue.length>=100;
 $('runQueue').disabled=busy()||!queue.some(q=>q.state!=='Exported');$('clearQueue').disabled=busy()||!queue.length;
 for(const id of ['modelCancel','queueCancel','backgroundCancel'])$(id).disabled=!busy();
 const studioActive=active?.page==='studio';
 $('cancel').hidden=!studioActive;$('cancel').disabled=!studioActive||Boolean(active?.cancelling);
 $('cancel').textContent=active?.cancelling?'Stopping…':active?.type==='generate'?'Pause conversion':'Cancel operation';
 $('message').classList.toggle('task-running',studioActive);
 for(const id of ['applyDefaults','saveSettings','chooseFfmpeg','cpuThreads'])$(id).disabled=busy();
 document.querySelectorAll('.model-action').forEach(b=>b.disabled=busy()||b.dataset.enabled!=='yes');
 for(const id of ['historyReuse','historyRestore','historyName','historyRename','historyFormat','historyExport','historyDelete'])$(id).disabled=busy()||!historyEntry||((id==='historyReuse')&&!historyEntry.hasReference)||((id==='historyExport'||id==='historyRestore')&&!historyEntry.hasAudio);
 document.querySelectorAll('.recovery-actions button,.recovery-actions select').forEach(b=>b.disabled=busy()||b.dataset.unavailable==='yes');
 $('saveLibraryVoice').disabled=busy()||!historyEntry?.hasReference;
 $('libraryVoiceName').disabled=busy();
 $('repairSegment').disabled=busy()||!historyEntry?.segmentCount||historyEntry.data.engine!=='vox'||(historyEntry.data.consistency==='Locked'&&!historyEntry.hasReference)||!Number.isInteger(Number($('historySegmentIndex').value))||Number($('historySegmentIndex').value)<1||Number($('historySegmentIndex').value)>historyEntry.segmentCount;
 $('historySegmentIndex').disabled=busy();$('repairDevice').disabled=busy();
 const selectedVoice=voiceItems.find(v=>v.id===voiceSelected);
 for(const id of ['voiceUse','voiceRename','voiceRemove','voiceRenameInput'])$(id).disabled=busy()||!selectedVoice||(id==='voiceUse'&&!selectedVoice.available);
 $('backgroundTask').hidden=!active||currentPage===active.page;
}
async function invoke(name,...args){const r=await api[name](...args);if(!r.ok){const e=Error(r.error||'Operation failed');e.detail=r.detail;throw e;}return r.value;}
function showError(page,e){msg(page,e.message);if(errors[page]){const el=$(errors[page]);el.hidden=false;el.open=false;el.querySelector('pre').textContent=e.detail||e.message;}}
function clearError(page){if(errors[page]){$(errors[page]).hidden=true;$(errors[page]).querySelector('pre').textContent='';}}
function page(name){
 if(name!=='history'){window.studioPlayer.pause('historyAudio');window.studioPlayer.pause('historySegmentAudio');}
 if(name!=='voices')window.studioPlayer.pause('voiceAudio');
 if(name!=='studio'){window.studioPlayer.pause('audio');window.studioPlayer.pause('segmentAudio');}
 currentPage=name;document.querySelectorAll('.page').forEach(e=>e.hidden=e.id!==name);document.querySelectorAll('.nav').forEach(e=>e.classList.toggle('active',e.dataset.page===name));
 const headings={voices:['Voice library','Name, preview and reuse saved character voices.'],history:['History','Find, replay and reuse your generated voices.'],studio:['Text to speech','Write, direct and produce natural narration.'],queue:['Batch queue','Generate and recover multiple scripts.'],models:['Model manager','Install, repair and verify local speech engines.'],settings:['Settings','Configure your local voice studio.']};
 $('heading').textContent=headings[name][0];$('subheading').textContent=headings[name][1];document.querySelector('.header-actions').hidden=name!=='studio';update();if(name==='history')refreshHistory().catch(e=>showError('history',e));if(name==='voices')refreshVoices().catch(e=>showError('voices',e));
}
document.querySelectorAll('.nav').forEach(n=>n.onclick=()=>page(n.dataset.page));
$('backgroundView').onclick=()=>{if(active)page(active.page);};
$('backgroundCancel').onclick=$('cancel').onclick=$('modelCancel').onclick=$('queueCancel').onclick=()=>{if(active&&!active.cancelling){active.cancelling=true;const pending=active;msg(active.page,active.type==='generate'||active.type==='batch'?'Pausing · saved segments retained…':'Cancelling…');if(active.page==='studio')$('studioDetail').textContent=$('message').textContent;update();invoke('cancel').catch(e=>{if(active===pending){active.cancelling=false;update();}showError(active?.page||currentPage,e);});}};
function begin(page,type,message,engine){
 if(active)return false;
 active={page,type,start:Date.now(),engine,message};lastWorkerSignal=Date.now();if(page==='studio'){
  closeSegment();$('checkpointCount').textContent=type==='generate'?'Preparing conversion':'Checking runtime';$('workerStatus').textContent='Starting worker';
  $('deviceReason').hidden=true;$('deviceReason').textContent='';$('modelLoadMetric').hidden=true;
  for(const id of ['savedDuration','renderRate','lastSegmentTime','renderEta'])$(id).textContent='—';
  $('listenSegment').disabled=true;$('segmentAvailability').textContent='Preview a completed segment before the full render finishes.';
  $('studioTask').classList.toggle('is-render',type==='generate');$('studioTask').classList.remove('rendering-active');
 }clearError(page);msg(page,message);
 const task=tasks[page];if(task){$(task[0]).hidden=false;$(task[1]).textContent=message;$(task[3]).removeAttribute('value');$(task[4]).textContent='';}
 if(page==='models')$('downloadMetrics').hidden=true;
 $('backgroundText').textContent=message;update();renderQueue();renderRecovery();if(page==='studio'&&currentPage==='studio')$('studioTask').scrollIntoView({block:'nearest'});return true;
}
function finish(message){if(!active)return;const page=active.page,task=tasks[page];if(task){$(task[0]).hidden=true;$(task[3]).removeAttribute('value');}if(page==='studio')closeSegment();if(message)msg(page,message);active=null;update();renderQueue();renderRecovery();}
const bytes=n=>n==null||!Number.isFinite(n)?'—':n>=1024**3?(n/1024**3).toFixed(2)+' GB':n>=1024**2?(n/1024**2).toFixed(1)+' MB':n>=1024?(n/1024).toFixed(1)+' KB':Math.round(n)+' B';
const time=s=>s==null||!Number.isFinite(s)?'—':s>=3600?Math.floor(s/3600)+'h '+Math.floor(s%3600/60)+'m':s>=60?Math.floor(s/60)+'m '+Math.round(s%60)+'s':Math.round(s)+'s';
function updateProgress(e){
 if(!active)return;
 lastWorkerSignal=Date.now();
 if(e.kind==='heartbeat'){if(active.page==='studio')$('workerStatus').textContent=(active.device?active.device.toUpperCase()+' · ':'')+'Worker responding';return;}
 if(e.health&&e.engine){const m=ready.find(m=>m.engine===e.engine);if(m){m.health=e.health;m.error=null;update();}}
 if(active.page==='studio'){
  if(e.device&&active.device&&active.device!==e.device){
   for(const id of ['renderRate','lastSegmentTime','renderEta'])$(id).textContent='—';
  }
  if(e.device)active.device=e.device;
  if(e.deviceReason){$('deviceReason').hidden=false;$('deviceReason').textContent=e.deviceReason;const m=ready.find(m=>m.engine===e.engine);if(m)m.compute={device:e.device,reason:e.deviceReason};}
  $('studioTask').classList.toggle('rendering-active',e.stage==='synthesis'&&Number.isInteger(e.completed)&&e.completed<e.sentences);
  if(Number.isFinite(e.modelLoadSeconds)){ $('modelLoadMetric').hidden=false;$('modelLoadMetric').textContent='Model '+(e.warmModel?'reused':'loaded')+' in '+e.modelLoadSeconds.toFixed(2)+' s'+(e.cpuThreads?' · '+e.cpuThreads+' CPU threads':''); }
  if(Number.isFinite(e.audioSeconds))$('savedDuration').textContent=time(e.audioSeconds);
  if(Number.isFinite(e.renderRate))$('renderRate').textContent=e.renderRate.toFixed(3)+'× realtime';
  if(Number.isFinite(e.segmentSeconds))$('lastSegmentTime').textContent=time(e.segmentSeconds);
  if(Number.isFinite(e.etaSeconds))$('renderEta').textContent=time(e.etaSeconds);
  if(Number.isInteger(e.completed)&&e.completed>0&&e.jobId){
   active.latest={id:e.jobId,index:e.completed-1,total:e.sentences};$('listenSegment').disabled=false;if(segmentSelection?.id===e.jobId)$('nextSegment').disabled=segmentSelection.index>=e.completed-1;
   $('segmentAvailability').textContent='Segment '+e.completed+' of '+e.sentences+' saved and ready to preview.';
  }
 }
 if(active.page==='studio'&&Number.isInteger(e.completed)){$('checkpointCount').textContent=e.completed+' / '+e.sentences+' segments saved';$('workerStatus').textContent=(e.device?e.device.toUpperCase()+' · ':'')+'Local processing';}
 if(active.page==='queue'&&Number.isInteger(e.batchIndex)&&queue[active.indices?.[e.batchIndex]]){const item=queue[active.indices[e.batchIndex]];item.state=e.state||item.state;if(e.jobId)item.pendingJobId=e.jobId;renderQueue();persistQueue();}
 const task=tasks[active.page];if(!task)return;
 const labels={runtime:'Installing Python runtime',health:'Checking runtime',metadata:'Checking model inventory',download:e.waiting?'Waiting for data':'Downloading model',verify:'Verifying files',load:'Loading speech model',synthesis:'Generating speech',encode:'Preparing preview audio'};
 if(e.message){active.message=e.message;$(task[4]).textContent=e.message;msg(active.page,e.message.slice(0,220));$('backgroundText').textContent=e.message;}
 $(task[1]).textContent=(labels[e.stage]||e.message||active.type)+(Number.isFinite(e.percent)?' · '+e.percent+'%':'');
 if(Number.isFinite(e.percent))$(task[3]).value=Math.max(0,Math.min(100,e.percent));else $(task[3]).removeAttribute('value');
 if(active.page==='models'){
  $('downloadMetrics').hidden=e.stage!=='download';
  if(e.stage==='download'){
   $('bytesDone').textContent=bytes(e.downloadedBytes);$('bytesTotal').textContent=bytes(e.totalBytes);$('bytesRemaining').textContent=bytes(e.remainingBytes);$('downloadSpeed').textContent=e.waiting?'Waiting':e.bytesPerSecond>0?bytes(e.bytesPerSecond)+'/s':'—';$('downloadEta').textContent=time(e.etaSeconds);$('filesDone').textContent=(e.filesDone??'—')+' / '+(e.filesTotal??'—');
  }
 }
 if(e.stage==='synthesis'&&e.etaSeconds!=null)$(task[4]).textContent=(e.message||'')+' · Estimated '+time(e.etaSeconds)+' remaining';
}
api.progress(updateProgress);
setInterval(()=>{if(active&&tasks[active.page]){$(tasks[active.page][2]).textContent=time((Date.now()-active.start)/1000)+' elapsed';if(active.page==='studio'&&active.type==='generate'&&Date.now()-lastWorkerSignal>30000)$('workerStatus').textContent='Waiting for worker signal · not timed out';}},1000);
async function refresh(){
 profiles=await invoke('voiceProfiles');ready=await invoke('status');$('modelList').replaceChildren();
 for(const m of ready){
  const line=document.createElement('div');line.className='model-row';const desc=document.createElement('div'),title=document.createElement('h3'),p=document.createElement('p'),state=document.createElement('span');
  title.textContent=m.engine==='vox'?'VoxCPM2':'Kokoro 82M';p.textContent=m.engine==='vox'?'Khmer · English · Chinese · expressive voice design':'English · lightweight neural narration';state.className='tag';state.dataset.state=m.error?'error':m.health&&m.model?'ready':'check';state.textContent=modelState(m);desc.append(title,p,state);
  if(m.health){const d=document.createElement('p');d.textContent='PyTorch '+m.health.torch+' · '+(m.health.mps?'MPS detected':m.health.cuda?'CUDA detected':'CPU');desc.append(d);}
  if(m.error){const d=document.createElement('p');d.textContent=m.error;desc.append(d);}line.append(desc);
  for(const [label,action,enabled] of [[m.model?'Repair model files':'Install / resume','install',true],['Repair runtime','repair',true],['Check runtime','check',m.runtime],['Verify files','verify',m.model&&m.runtime],['Remove model','removeModel',m.model]]){
   const b=document.createElement('button');b.className='model-action';b.textContent=label;b.dataset.enabled=enabled?'yes':'no';b.onclick=async()=>{
    if(!begin('models',action,label+' · '+title.textContent,m.engine))return;
    try{await invoke(action,m.engine);finish(action==='check'||action==='repair'?'Runtime import checks passed. Downloaded weights were preserved.':action==='verify'?'Model file integrity verified.':action==='removeModel'?'Model storage updated.':'Installation completed. Generate a short sample to verify speech quality.');}
    catch(e){showError('models',e);finish();}
    await refresh().catch(e=>showError('models',e));
   };line.append(b);
  }$('modelList').append(line);
 }
 update();
}
$('saveVoice').onclick=async()=>{try{profiles=await invoke('saveVoice',$('voice').value);update();msg('studio','Voice saved locally for this character.');}catch(e){showError('studio',e);}};
$('resetVoice').onclick=async()=>{try{profiles=await invoke('resetVoice',$('voice').value);update();}catch(e){showError('studio',e);}};
async function save(){await invoke('save',data());}
for(const id of fields)$(id).addEventListener('input',()=>{if(id==='engine'){
 if($('engine').value==='kokoro')lastVoxDevice=$('device').value;
 else $('device').value=lastVoxDevice;
 }if(id==='device')lastVoxDevice=$('device').value;
 if(['voice','engine','consistency'].includes(id)){historyVoiceId=null;libraryVoiceId=null;}update();clearTimeout(saveTimer);saveTimer=setTimeout(()=>save().catch(e=>showError('studio',e)),500);});
$('save').onclick=()=>save().then(()=>msg('studio','Draft saved locally.')).catch(e=>showError('studio',e));
$('import').onclick=async()=>{try{const t=await invoke('import');if(t!==null){$('text').value=t;update();await save();}}catch(e){showError('studio',e);}};
$('checkDevice').onclick=async()=>{
 if(!begin('studio','check','Checking available compute devices…',$('engine').value))return;
 try{await invoke('check',$('engine').value);finish('Runtime checked. See available devices in Voice direction.');}
 catch(e){showError('studio',e);finish();}
 await refresh().catch(e=>showError('studio',e));
};
function closeSegment(){segmentRequest++;segmentSelection=null;window.studioPlayer.clear('segmentAudio');$('segmentPreview').hidden=true;}
function segmentLimit(id){return active?.latest?.id===id?active.latest.index+1:pendingConversions.find(job=>job.id===id)?.completed||0;}
async function listenToSegment(id,index,total){
 const token=++segmentRequest;
 try{
  const result=await invoke('jobSegment',id,index);
  if(token!==segmentRequest)return;
  window.studioPlayer.pause('audio');window.studioPlayer.pause('historyAudio');
  segmentSelection={id,index,total};
  $('prevSegment').disabled=index<=0;$('nextSegment').disabled=index>=segmentLimit(id)-1;
  $('segmentTitle').textContent='Saved segment '+(index+1)+' / '+total+' · '+time(result.duration);
  window.studioPlayer.set('segmentAudio',result.url);$('segmentPreview').hidden=false;
  await window.studioPlayer.play('segmentAudio');
  if(token===segmentRequest)$('segmentPreview').scrollIntoView({block:'nearest'});
 }catch(e){if(token===segmentRequest)showError('studio',e);}
}
$('closeSegment').onclick=closeSegment;
$('prevSegment').onclick=()=>{const s=segmentSelection;if(s&&s.index>0)listenToSegment(s.id,s.index-1,s.total);};
$('nextSegment').onclick=()=>{const s=segmentSelection;if(s&&s.index+1<segmentLimit(s.id))listenToSegment(s.id,s.index+1,s.total);};
$('listenSegment').onclick=()=>{if(active?.latest){const {id,index,total}=active.latest;listenToSegment(id,index,total);}};
$('generate').onclick=async()=>{
 if(busy()||!$('text').value.trim())return;
 if(!begin('studio','generate','Starting local synthesis…',$('engine').value))return;
 try{const result=await invoke('generate',data());window.studioPlayer.set('audio',result.url);audioReady=true;finish(result.warning||'Speech generated and saved to History. Preview or export.');await refreshHistory();}
 catch(e){showError('studio',e);finish();}
 await refresh().catch(e=>showError('studio',e));await refreshRecovery().catch(e=>showError('studio',e));
};
$('export').onclick=async()=>{if(!begin('studio','export','Exporting audio…'))return;try{const file=await invoke('export',$('format').value);finish(file?'Exported '+file:'Export cancelled.');}catch(e){showError('studio',e);finish();}};
function renderQueue(){
 $('queueList').replaceChildren();
 for(const [i,item] of queue.entries()){
  const row=document.createElement('div');row.className='queue-row';const info=document.createElement('div'),title=document.createElement('strong'),detail=document.createElement('p');
  title.textContent=item.data.text.slice(0,130);detail.textContent=item.data.engine+' · '+item.data.voice+' · '+item.state;info.append(title,detail);
  const remove=document.createElement('button');remove.textContent='Remove';remove.disabled=busy();remove.onclick=()=>{queue.splice(i,1);renderQueue();persistQueue();};row.append(info,remove);$('queueList').append(row);
 }update();
}
function persistQueue(){const snapshot=JSON.parse(JSON.stringify(queue));queueWrites=queueWrites.catch(()=>{}).then(()=>invoke('saveQueue',snapshot)).catch(e=>showError('queue',e));}
$('addQueue').onclick=()=>{if(!busy()&&queue.length<100&&$('text').value.trim()){queue.push({data:data(),state:'Queued'});renderQueue();persistQueue();msg('studio','Script saved to queue. Generate speech still works directly.');}};
$('clearQueue').onclick=()=>{if(!busy()){queue.length=0;renderQueue();persistQueue();}};
$('runQueue').onclick=async()=>{
 const indices=queue.map((q,i)=>q.state!=='Exported'?i:-1).filter(i=>i!==-1);if(!indices.length||!begin('queue','batch','Starting queue…'))return;
 active.indices=indices;
 try{const result=await invoke('batch',indices.map(i=>({...queue[i].data,pendingJobId:queue[i].pendingJobId})));if(result){for(const r of result)if(queue[indices[r.i]]){queue[indices[r.i]].state=r.state;if(r.historyId)queue[indices[r.i]].pendingJobId=r.historyId;}const count=result.filter(r=>r.state==='Exported').length;if(result.some(r=>r.preview)){const preview=await invoke('previewInfo');if(preview){window.studioPlayer.set('audio',preview.url);audioReady=true;}}finish('Batch finished. '+count+' exported; '+result.filter(r=>r.historyId).length+' saved in History.'+(result.some(r=>r.warning)?' Some audio could not be archived; exported files are retained.':'')+' Failed or interrupted scripts remain available for retry.');await refreshHistory();}else finish('Batch cancelled.');}
 catch(e){showError('queue',e);finish();}
 for(const item of queue)if(item.state==='Generating')item.state='Interrupted';
 persistQueue();renderQueue();await refresh().catch(e=>showError('queue',e));await refreshRecovery().catch(e=>showError('queue',e));
};
const historyLanguage={auto:'Auto detect',mixed:'Mixed',km:'Khmer',en:'English',zh:'Chinese'};
const engineName=e=>e==='vox'?'VoxCPM2':'Kokoro';
const formatDate=d=>new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(d));
function durationText(seconds){const n=Math.round(seconds);return (n>=3600?Math.floor(n/3600)+':':'')+String(Math.floor(n/60)%60).padStart(2,'0')+':'+String(n%60).padStart(2,'0');}
function historyUrl(id){return 'studio-audio://history/'+id+'.wav';}
function renderHistoryList(){
 $('historyCount').textContent=historyItems.length.toLocaleString()+' recording'+(historyItems.length===1?'':'s');
 $('historyStorage').textContent=bytes(historyItems.reduce((tot,e)=>tot+(e.hasAudio?e.bytes:0),0))+' audio · '+bytes(historyItems.reduce((tot,e)=>tot+(e.segmentBytes||0),0))+' editable segments · Local';
 $('historyEmpty').hidden=historyItems.length!==0;$('historyWorkspace').hidden=!historyItems.length;
 const query=$('historySearch').value.trim().toLocaleLowerCase(),engine=$('historyEngine').value;
 const filtered=historyItems.filter(e=>(engine==='all'||e.engine===engine)&&[e.title,e.script,e.voice,e.style,e.language].some(v=>String(v||'').toLocaleLowerCase().includes(query)));
 $('historyList').replaceChildren();
 $('historyNoMatches').hidden=filtered.length!==0;$('historyMore').hidden=filtered.length<=historyLimit;
 for(const entry of filtered.slice(0,historyLimit)){
  const row=document.createElement('button');row.type='button';row.className='history-item';row.dataset.historyId=entry.id;row.setAttribute('aria-pressed',String(entry.id===historySelected));
  const top=document.createElement('div'),title=document.createElement('strong'),duration=document.createElement('span'),meta=document.createElement('small'),date=document.createElement('small'),snippet=document.createElement('span');
  top.className='history-item-top';title.textContent=entry.title;duration.textContent=durationText(entry.duration);top.append(title,duration);
  meta.textContent=engineName(entry.engine)+' · '+entry.voice+' · '+(historyLanguage[entry.language]||entry.language);
  date.textContent=formatDate(entry.createdAt)+(entry.source==='queue'?' · Queue':' · Studio');
  snippet.className='history-snippet';snippet.textContent=entry.script;
  row.append(top,meta,date,snippet);row.onclick=()=>selectHistory(entry.id).catch(e=>showError('history',e));$('historyList').append(row);
 }
}
function clearHistoryDetail(){
 historySelected=null;historyEntry=null;historyDetailFetch++;historySegmentRequest++;window.studioPlayer.clear('historyAudio');window.studioPlayer.clear('historySegmentAudio');$('historyDetail').hidden=true;
}
async function refreshHistory(){
 const token=++historyFetch,items=await invoke('historyList');if(token!==historyFetch)return;
 historyItems=items;
 if(historyVoiceId&&!historyItems.some(e=>e.id===historyVoiceId&&e.hasReference))msg('studio','Selected history voice unavailable. Clear it or select another voice before generating.');
 if(historySelected&&!historyItems.some(e=>e.id===historySelected))clearHistoryDetail();
 renderHistoryList();update();
 if(currentPage==='history'&&!historySelected&&historyItems.length)await selectHistory(historyItems[0].id);
}
async function selectHistory(id){
 const token=++historyDetailFetch,entry=await invoke('historyGet',id);if(token!==historyDetailFetch)return;
 const changed=historySelected!==id;historySelected=id;historyEntry=entry;
 $('historyDetail').hidden=false;$('historyTitle').textContent=entry.title;$('historyMeta').textContent=formatDate(entry.createdAt)+' · '+durationText(entry.duration)+' · '+bytes(entry.bytes);
 $('historyReference').textContent=entry.hasReference?'Reusable voice':'Audio only';$('historyReference').dataset.ready=String(entry.hasReference);
 $('historyReferenceNote').textContent=entry.hasReference?'Reuse the original reference with new text, or restore the entire script and settings.':'This recording has no separate VoxCPM2 voice reference. You can replay it and restore its settings.';
 $('saveLibraryPanel').hidden=!entry.hasReference;
 if(changed){
  $('libraryVoiceName').value=entry.title.slice(0,100);
  $('historySegments').open=false;window.studioPlayer.clear('historySegmentAudio');historySegmentRequest++;
  $('historySegmentIndex').value='1';$('historySegmentIndex').max=String(entry.segmentCount||1);
  $('repairDevice').value=['cpu','mps','cuda','auto'].includes(entry.data.device)?entry.data.device:'auto';
 }
 $('historySegments').hidden=!entry.segmentCount;$('legacySegmentNote').hidden=!!entry.segmentCount;
 $('repairNote').textContent=entry.data.engine!=='vox'?'Kokoro segments can be reviewed; regeneration is available for VoxCPM2.':entry.data.consistency==='Locked'&&!entry.hasReference?'The original locked reference is unavailable.':'Creates a separate revised recording. All other segments remain unchanged; the whole output is re-mastered.';
 if(entry.segmentCount)$('historyMeta').textContent+=' · '+entry.segmentCount+' segments';
 if(entry.revisionOf)$('historyMeta').textContent+=' · Repaired segment '+(entry.replacedSegment+1);
 $('historyName').value=entry.title;$('historyScript').textContent=entry.data.text;
 $('historyAudioMissing').hidden=entry.hasAudio;$('historyAudio').closest('.premium-player').hidden=!entry.hasAudio;
 if(changed){if(entry.hasAudio)window.studioPlayer.set('historyAudio',historyUrl(id));else window.studioPlayer.clear('historyAudio');}
 $('historyFormat').value=entry.data.format==='mp3'?'mp3':'wav';
 $('historySettings').replaceChildren();
 const facts=[['Engine',engineName(entry.data.engine)],['Voice',entry.data.voice],['Language',historyLanguage[entry.data.language]],['Speech type',entry.data.style],['Emotion',entry.data.emotion],['Tone',entry.data.tone],['Quality',entry.data.quality],['Voice mode',entry.data.consistency],['Speed',entry.data.speed+'×'],['Pause',entry.data.pause+' s'],['Device',String(entry.device).toUpperCase()],['Sample rate',Math.round(entry.sampleRate/1000)+' kHz']];
 if(entry.performance){facts.push([entry.performance.resumed?'Last resume elapsed':'Conversion elapsed',time(entry.performance.elapsedSeconds)]);if(!entry.performance.resumed&&entry.performance.elapsedSeconds>0)facts.push(['Overall render speed',(entry.duration/entry.performance.elapsedSeconds).toFixed(3)+'× realtime']);}
 for(const [key,value] of facts){if(value==null)continue;const group=document.createElement('div'),label=document.createElement('small'),detail=document.createElement('strong');label.textContent=key;detail.textContent=value;group.append(label,detail);$('historySettings').append(group);}
 renderHistoryList();update();
}
$('historySearch').oninput=$('historyEngine').onchange=()=>{historyLimit=30;renderHistoryList();};
$('historyMore').onclick=()=>{historyLimit+=30;renderHistoryList();};
$('historyRefresh').onclick=()=>refreshHistory().catch(e=>showError('history',e));
$('historyGoStudio').onclick=()=>page('studio');
$('clearHistoryVoice').onclick=async()=>{historyVoiceId=null;libraryVoiceId=null;update();await save().catch(e=>showError('studio',e));};
$('historyReuse').onclick=async()=>{
 if(busy()||!historyEntry?.hasReference)return;
 const entry=historyEntry;
 $('engine').value='vox';$('consistency').value='Locked';update();$('voice').value=entry.data.voice;libraryVoiceId=null;historyVoiceId=entry.id;
 page('studio');msg('studio','Using the saved voice from '+entry.title+'. Your current script is unchanged.');await save().catch(e=>showError('studio',e));
};
$('historyRestore').onclick=async()=>{
 if(busy()||!historyEntry)return;const id=historyEntry.id;
 if($('text').value.trim()&&$('text').value!==historyEntry.data.text&&!window.confirm('Replace the current editor text and voice settings with this saved recording?'))return;
 try{const {entry,url}=await invoke('historyRestore',id);$('text').value=entry.data.text;applySettings({...entry.data,historyVoiceId:entry.hasReference?entry.id:null});window.studioPlayer.set('audio',url);audioReady=true;await save();profiles=await invoke('voiceProfiles');page('studio');msg('studio','Restored '+entry.title+'.');}
 catch(e){showError('history',e);}
};
$('historyRename').onclick=async()=>{if(busy()||!historyEntry)return;const id=historyEntry.id;try{await invoke('historyRename',id,$('historyName').value);await refreshHistory();await selectHistory(id);msg('history','Recording name saved.');}catch(e){showError('history',e);}};
$('historyExport').onclick=async()=>{
 if(busy()||!historyEntry)return;const id=historyEntry.id,format=$('historyFormat').value;
 if(!begin('history','export','Exporting recording…'))return;
 try{const file=await invoke('historyExport',id,format);finish(file?'Exported '+file:'Export cancelled.');}catch(e){showError('history',e);finish();}
};
$('historyDelete').onclick=async()=>{
 if(busy()||!historyEntry)return;const id=historyEntry.id;
 try{const result=await invoke('historyDelete',id);if(!result.deleted)return;if(result.clearedPreview){window.studioPlayer.clear('audio');audioReady=false;}if(historySelected===id)clearHistoryDetail();await refreshHistory();profiles=await invoke('voiceProfiles');update();msg('history','Recording deleted.');}catch(e){showError('history',e);}
};

async function loadHistorySegment(){
 const entry=historyEntry;if(!entry?.segmentCount)return;
 const index=Number($('historySegmentIndex').value)-1,token=++historySegmentRequest;
 window.studioPlayer.clear('historySegmentAudio');$('historySegmentText').textContent='';
 if(!Number.isInteger(index)||index<0||index>=entry.segmentCount){update();return;}
 try{const result=await invoke('historySegment',entry.id,index);if(token!==historySegmentRequest||entry.id!==historySelected)return;$('historySegmentText').textContent=result.text;window.studioPlayer.set('historySegmentAudio',result.url);}
 catch(e){if(token===historySegmentRequest)showError('history',e);}update();
}
$('historySegmentIndex').oninput=update;$('historySegmentIndex').onchange=loadHistorySegment;
$('historySegments').ontoggle=()=>{if($('historySegments').open)loadHistorySegment();else window.studioPlayer.pause('historySegmentAudio');};
$('repairSegment').onclick=async()=>{
 const entry=historyEntry,index=Number($('historySegmentIndex').value)-1,device=$('repairDevice').value;
 if(busy()||!entry||!Number.isInteger(index)||index<0||index>=entry.segmentCount)return;
 if(!window.confirm('Regenerate segment '+(index+1)+' and create a separate revised recording? Your original audio and editor script will remain unchanged.'))return;
 if(!begin('studio','generate','Creating a separate segment revision…','vox'))return;
 page('studio');
 try{const result=await invoke('regenerateSegment',entry.id,index,device);window.studioPlayer.set('audio',result.url);audioReady=true;finish(result.warning||'Segment repaired. A separate revision has been saved to History.');await refreshHistory();if(result.historyId){page('history');await selectHistory(result.historyId);msg('history','Revised recording saved; original recording preserved.');}}
 catch(e){showError('studio',e);finish();}
 await refreshRecovery().catch(e=>showError('studio',e));await refresh().catch(e=>showError('studio',e));
};
$('saveLibraryVoice').onclick=async()=>{
 if(busy()||!historyEntry?.hasReference)return;
 try{const v=await invoke('voiceLibrarySave',historyEntry.id,$('libraryVoiceName').value);await refreshVoices();msg('history','Saved '+v.name+' to Voices.');}catch(e){showError('history',e);}
};
function renderVoices(){
 $('voiceCount').textContent=voiceItems.length+' voice'+(voiceItems.length===1?'':'s');
 $('voiceEmpty').hidden=voiceItems.length!==0;$('voiceWorkspace').hidden=!voiceItems.length;$('voiceList').replaceChildren();
 const term=$('voiceSearch').value.trim().toLocaleLowerCase();
 const matches=voiceItems.filter(v=>[v.name,v.voice,v.style,historyLanguage[v.language]].some(x=>String(x||'').toLocaleLowerCase().includes(term)));
 for(const v of matches){const button=document.createElement('button'),name=document.createElement('strong'),meta=document.createElement('small');button.type='button';button.className='history-item';button.setAttribute('aria-pressed',String(v.id===voiceSelected));name.textContent=v.name;meta.textContent=v.voice+' · '+(historyLanguage[v.language]||v.language)+' · '+durationText(v.duration);button.append(name,meta);button.onclick=()=>selectVoice(v.id);$('voiceList').append(button);}
 if(!matches.length&&voiceItems.length){const p=document.createElement('p');p.className='muted';p.textContent='No matching voices.';$('voiceList').append(p);}
}
function selectVoice(id){
 const v=voiceItems.find(x=>x.id===id);if(!v)return;
 const changed=voiceSelected!==id;voiceSelected=id;$('voiceDetail').hidden=false;$('voiceTitle').textContent=v.name;$('voiceMeta').textContent=v.voice+' · '+(historyLanguage[v.language]||v.language)+' · '+v.style+' · '+(v.available?'Saved reference':'Missing sample');$('voiceRenameInput').value=v.name;
 if(changed||(!v.available&&$('voiceAudio').src)){if(v.available)window.studioPlayer.set('voiceAudio','studio-audio://voice/'+v.id+'.wav');else window.studioPlayer.clear('voiceAudio');}
 renderVoices();update();
}
async function refreshVoices(){
 voiceItems=await invoke('voiceLibraryList');
 if(voiceSelected&&!voiceItems.some(v=>v.id===voiceSelected)){voiceSelected=null;window.studioPlayer.clear('voiceAudio');$('voiceDetail').hidden=true;}
 if(currentPage==='voices'&&voiceItems.length)selectVoice(voiceSelected||voiceItems[0].id);else renderVoices();
 update();
}
$('voiceSearch').oninput=renderVoices;
$('voiceGoHistory').onclick=()=>page('history');
$('voiceUse').onclick=async()=>{const v=voiceItems.find(x=>x.id===voiceSelected);if(busy()||!v?.available)return;$('engine').value='vox';$('consistency').value='Locked';update();$('voice').value=v.voice;historyVoiceId=null;libraryVoiceId=v.id;page('studio');msg('studio','Using '+v.name+'. Your current script is unchanged.');await save().catch(e=>showError('studio',e));};
$('voiceRename').onclick=async()=>{if(busy()||!voiceSelected)return;try{await invoke('voiceLibraryRename',voiceSelected,$('voiceRenameInput').value);await refreshVoices();msg('voices','Voice name saved.');}catch(e){showError('voices',e);}};
$('voiceRemove').onclick=async()=>{if(busy()||!voiceSelected)return;try{if(await invoke('voiceLibraryDelete',voiceSelected)){await refreshVoices();msg('voices','Voice removed. Existing recordings are unchanged.');}}catch(e){showError('voices',e);}};
function applyTheme(theme){document.documentElement.dataset.theme=theme;$('themeLabel').textContent=theme==='light'?'Dark mode':'Light mode';$('themeToggle').setAttribute('aria-label',theme==='light'?'Switch to dark mode':'Switch to light mode');$('themeToggle').setAttribute('aria-pressed',String(theme==='light'));}
$('themeToggle').onclick=async()=>{try{const theme=await invoke('setTheme',document.documentElement.dataset.theme==='light'?'dark':'light');settings.theme=theme;applyTheme(theme);}catch(e){showError(currentPage,e);}};
async function refreshRecovery(){pendingConversions=await invoke('pendingJobs');renderRecovery();}
function renderRecovery(){
 $('recoveryPanel').hidden=pendingConversions.length===0||busy();$('recoveryList').replaceChildren();
 for(const job of pendingConversions){
  const row=document.createElement('div'),details=document.createElement('div'),title=document.createElement('strong'),meta=document.createElement('p'),actions=document.createElement('div'),resume=document.createElement('button'),discard=document.createElement('button'),compute=document.createElement('select'),listen=document.createElement('button');
  row.className='recovery-row';details.className='recovery-text';title.textContent=job.revisionOf?'Segment '+(job.replaceSegment+1)+' repair · '+job.text:job.text;meta.textContent=(job.total?job.completed+' / '+job.total+' segments saved':'No completed segments yet')+' · '+engineName(job.engine)+' · '+job.voice+' · '+job.quality+(job.audioSeconds?' · '+time(job.audioSeconds)+' audio':'');
  if(job.error)meta.textContent+=' · '+String(job.error).slice(0,140);
  actions.className='recovery-actions';resume.type=discard.type='button';resume.textContent='Resume';resume.className='primary';discard.textContent='Discard';resume.disabled=discard.disabled=busy();
  compute.setAttribute('aria-label','Resume using compute device');
  compute.replaceChildren(...(job.engine==='vox'?Array.from($('device').options).map(o=>new Option(o.textContent,o.value)):[new Option('CPU','cpu')]));
  compute.value=job.engine==='kokoro'?'cpu':job.device||'auto';
  if(job.engine==='kokoro')compute.dataset.unavailable='yes';
  listen.textContent='Listen';listen.type='button';listen.title='Play the latest saved segment';
  listen.dataset.unavailable=job.completed>0?'no':'yes';listen.disabled=busy()||!job.completed;
  listen.onclick=()=>listenToSegment(job.id,job.completed-1,job.total);
  resume.onclick=async()=>{
   if(!begin('studio','generate','Resuming saved conversion…',job.engine))return;
   try{const result=await invoke('resumeJob',job.id,compute.value);window.studioPlayer.set('audio',result.url);audioReady=true;finish(result.warning||'Resumed conversion completed and saved to History.');await refreshHistory();}
   catch(e){showError('studio',e);finish();}
   await refreshRecovery().catch(e=>showError('studio',e));await refresh().catch(e=>showError('studio',e));
  };
  discard.onclick=async()=>{try{const result=await invoke('discardJob',job.id);if(result.discarded){closeSegment();if(result.clearedPreview){window.studioPlayer.clear('audio');audioReady=false;}for(const item of queue)if(item.pendingJobId===job.id)item.pendingJobId=null;persistQueue();await refreshRecovery();msg('studio','Unfinished conversion discarded.');}}catch(e){showError('studio',e);}};
  details.append(title,meta);actions.append(compute,listen,resume,discard);row.append(details,actions);$('recoveryList').append(row);
 }
}
const defaultIds={engine:'Engine',language:'Language',voice:'Voice',quality:'Voice quality',consistency:'Voice consistency',style:'Speech type',emotion:'Emotion',tone:'Tone',device:'Compute device',speed:'Speed',pause:'Sentence pause',format:'Export format'};
function createDefaults(){
 for(const [key,label] of Object.entries(defaultIds)){
  const wrapper=document.createElement('label');wrapper.textContent=label;
  let control;
  if(['speed','pause'].includes(key)){control=document.createElement('input');control.type='number';control.min=key==='speed'?.65:0;control.max=key==='speed'?1.5:2;control.step=.05;}
  else{control=document.createElement('select');const source=$(key);control.replaceChildren(...Array.from(source.options).map(o=>new Option(o.textContent,o.value)));if(key==='voice')control.replaceChildren(...voices.map(v=>new Option(v,v)));if(key==='style')control.replaceChildren(...styles.map(v=>new Option(v,v)));if(key==='emotion')control.replaceChildren(...emotions.map(v=>new Option(v,v)));if(key==='tone')control.replaceChildren(...tones.map(v=>new Option(v,v)));}
  control.id='default-'+key;wrapper.append(control);$('defaultFields').append(wrapper);
 }
}
function displaySettings(){for(const key of Object.keys(defaultIds))if(settings[key]!==undefined)$('default-'+key).value=settings[key];$('defaultFallback').checked=settings.fallback!==false;$('defaultKeepWarm').checked=settings.keepWarm!==false;$('defaultBackground').checked=settings.background!==false;$('cpuThreads').value=String(settings.cpuThreads||0);applyTheme(settings.theme||'dark');}
function getSettings(){const out={};for(const key of Object.keys(defaultIds))out[key]=['speed','pause'].includes(key)?Number($('default-'+key).value):$('default-'+key).value;out.fallback=$('defaultFallback').checked;out.keepWarm=$('defaultKeepWarm').checked;out.background=$('defaultBackground').checked;out.cpuThreads=Number($('cpuThreads').value);return out;}
function applySettings(value){if(value.engine==='vox'&&value.device)lastVoxDevice=value.device;historyVoiceId=value.historyVoiceId||null;libraryVoiceId=value.libraryVoiceId||null;$('pronunciation').value=value.pronunciation||'';for(const id of ['engine','language','quality','consistency','speed','pause','device','format'])if(value[id]!==undefined)$(id).value=value[id];update();for(const id of ['voice','style','emotion','tone'])if(value[id]!==undefined&&Array.from($(id).options).some(o=>o.value===value[id]))$(id).value=value[id];update();}
async function readInfo(){info=await invoke('info');$('dataPath').textContent=info.root;$('modelsPath').textContent=info.models;$('diskFree').textContent=info.freeBytes!=null?bytes(info.freeBytes)+' available':'Available disk space unknown';$('ffmpegPath').textContent=info.ffmpeg||'Not detected · choose a folder';$('hardwareInfo').textContent=info.platform+' · '+info.architecture+' · '+info.cpuCount+' available CPU threads';$('appVersion').textContent='v'+info.version;$('footerVersion').textContent='v'+info.version;}
$('saveSettings').onclick=async()=>{try{settings=await invoke('saveSettings',getSettings());displaySettings();msg('settings','Settings saved.');}catch(e){showError('settings',e);}};
$('applyDefaults').onclick=async()=>{try{settings=await invoke('saveSettings',getSettings());displaySettings();applySettings(settings);await save();page('studio');msg('studio','Studio defaults applied.');}catch(e){showError('settings',e);}};
$('chooseFfmpeg').onclick=async()=>{try{await invoke('chooseFfmpeg');await readInfo();await refresh();msg('settings','FFmpeg location checked. Use Check runtime in Models.');}catch(e){showError('settings',e);}};
$('openStorage').onclick=()=>invoke('openData').then(result=>{if(result)throw Error(result);}).catch(e=>showError('settings',e));
$('viewLogs').onclick=()=>invoke('logs').then(log=>$('technicalLog').textContent=log||'No logs yet.').catch(e=>showError('settings',e));
(async()=>{update();createDefaults();try{settings=await invoke('settings');displaySettings();applySettings(settings);const saved=await invoke('load');if(saved){if(typeof saved.text==='string')$('text').value=saved.text;applySettings(saved);}queue.push(...(await invoke('loadQueue')).filter(q=>q&&q.data).slice(0,100).map(q=>({...q,state:q.state==='Generating'?'Interrupted':q.state})));renderQueue();await refresh();await readInfo();await refreshHistory();await refreshVoices();await refreshRecovery();const last=await invoke('latestPreview');if(last&&!busy()&&!audioReady){window.studioPlayer.set('audio',last.url);audioReady=true;update();}}catch(e){showError('studio',e);}})();
