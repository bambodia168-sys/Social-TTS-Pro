'use strict';
const $=id=>document.getElementById(id), api=window.studio;
const icons={wave:'M3 12h2l3-8 4 16 4-13 3 5h2',mic:'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM5 11v1a7 7 0 0 0 14 0v-1M12 19v3M8 22h8',layers:'M12 3 2 8l10 5 10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',folder:'M3 6h7l2 2h9v12H3Z',save:'M4 3h14l3 3v15H3V3ZM7 3v7h10V3M7 21v-7h10v7',globe:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM2 12h20M12 2c-6 6-6 14 0 20M12 2c6 6 6 14 0 20',spark:'M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5Z',download:'M12 3v12M7 10l5 5 5-5M3 17v4h18v-4'};
document.querySelectorAll('[data-icon]').forEach(el=>{const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');const p=document.createElementNS(svg.namespaceURI,'path');p.setAttribute('d',icons[el.dataset.icon]);svg.append(p);el.append(svg);});
const voices=['Natural','Woman','Man','Child','Senior','Narrator','Lead Character','Supporting Character'];
const styles=['News Reader','Conversational','Professional','Educational','Storytelling','Documentary','Announcement'];
const emotions=['Neutral','Happy','Sad','Serious','Excited','Angry','Whispering'];
const tones=['Natural','High Pitch','Low Pitch'];
let busy=false,ready=[],audioReady=false,saveTimer; const queue=[];
const fields=['text','language','engine','voice','style','emotion','tone','speed','pause','device'];
function options(id,list){let old=$(id).value;$(id).replaceChildren(...list.map(v=>new Option(v,v)));if(list.includes(old))$(id).value=old;}
function data(){return Object.fromEntries(fields.map(id=>[id,['speed','pause'].includes(id)?Number($(id).value):$(id).value]));}
function update(){
 const vox=$('engine').value==='vox';
 options('voice',vox?voices:voices.slice(0,3));options('style',vox?styles:['News Reader']);options('emotion',vox?emotions:['Neutral']);options('tone',vox?tones:['Natural']);
 $('style').disabled=!vox;$('emotion').disabled=!vox;$('tone').disabled=!vox;$('device').disabled=!vox;if(!vox)$('device').value='cpu';
 $('capability').textContent=vox?'Voice, emotion and tone are experimental model prompts, not guaranteed presets.':'English voices only. Delivery, emotion and tone controls are unavailable.';
 const installed=ready.find(m=>m.engine===$('engine').value);$('modelStatus').textContent=installed?.model&&installed?.runtime?'Model downloaded · runtime present':'Model required · open Models to install';
 $('count').textContent=$('text').value.length.toLocaleString()+' characters';
 $('speedValue').textContent=Number($('speed').value).toFixed(2)+'×';$('pauseValue').textContent=Number($('pause').value).toFixed(2)+' s';
 $('generate').disabled=busy||!$('text').value.trim()||!installed?.model||!installed?.runtime;$('export').disabled=busy||!audioReady;$('addQueue').disabled=busy||!$('text').value.trim()||queue.length>=100;$('runQueue').disabled=busy||!queue.length;$('clearQueue').disabled=busy||!queue.length;
}
function setBusy(v){busy=v; $('cancel').disabled=!v;$('modelCancel').disabled=!v;$('queueCancel').disabled=!v;$('progress').hidden=!v;document.querySelectorAll('.model-action').forEach(b=>b.disabled=v);update();}
function msg(m){$('message').textContent=m;$('modelMessage').textContent=m;$('queueMessage').textContent=m;}
async function invoke(name,...args){const r=await api[name](...args);if(!r.ok)throw Error(r.error);return r.value;}
function err(e){msg(e.message);}
function page(name){document.querySelectorAll('.page').forEach(e=>e.hidden=e.id!==name);document.querySelectorAll('.nav').forEach(e=>e.classList.toggle('active',e.dataset.page===name));$('heading').textContent=name==='studio'?'Text to speech':name==='queue'?'Batch queue':'Model manager';$('subheading').textContent=name==='studio'?'Write, direct and produce natural narration.':name==='queue'?'Manage and generate multiple scripts.':'Install and verify local speech engines.';document.querySelector('.header-actions').hidden=name!=='studio';}
document.querySelectorAll('.nav').forEach(n=>n.onclick=()=>page(n.dataset.page));
async function refresh(){ready=await invoke('status');$('modelList').replaceChildren();for(const m of ready){
 const line=document.createElement('div');line.className='model-row';const desc=document.createElement('div');
 const title=document.createElement('h3');title.textContent=m.engine==='vox'?'VoxCPM2':'Kokoro 82M';
 const p=document.createElement('p');p.textContent=m.engine==='vox'?'Khmer · English · Chinese · expressive voice design':'English · lightweight neural narration';
 const state=document.createElement('span');state.className='tag';state.textContent=m.runtime&&m.model?'Downloaded · runtime present':'Not installed';desc.append(title,p,state);line.append(desc);
 for(const [label,action] of [[m.model?'Repair / reinstall':'Install','install'],['Verify files','verify']]){const b=document.createElement('button');b.className='model-action';b.textContent=label;b.disabled=busy||(action==='verify'&&!m.model);b.onclick=async()=>{setBusy(true);try{await invoke(action,m.engine);msg(action==='verify'?'Model file checks passed.':'Installation completed. Generate a sample to test runtime.');}catch(e){err(e);}finally{setBusy(false);await refresh().catch(err);}};line.append(b);}
 $('modelList').append(line);
 }update();}
async function save(){await invoke('save',data());}
for(const id of fields)$(id).addEventListener('input',()=>{update();clearTimeout(saveTimer);saveTimer=setTimeout(()=>save().catch(()=>{}),500);});
$('save').onclick=()=>save().then(()=>msg('Draft saved locally.')).catch(err);
$('import').onclick=async()=>{try{const t=await invoke('import');if(t!==null){$('text').value=t;update();await save();}}catch(e){err(e);}};
$('generate').onclick=async()=>{setBusy(true);$('progress').value=0;msg('Starting local synthesis…');try{const url=await invoke('generate',data());$('audio').src=url;audioReady=true;msg('Speech generated. Preview or export.');}catch(e){err(e);}finally{setBusy(false);}};
$('export').onclick=async()=>{setBusy(true);try{const file=await invoke('export',$('format').value);if(file)msg('Exported '+file);}catch(e){err(e);}finally{setBusy(false);}};
$('cancel').onclick=$('modelCancel').onclick=$('queueCancel').onclick=()=>invoke('cancel').catch(err);
api.progress(e=>{if(Number.isInteger(e.batchIndex)&&queue[e.batchIndex]){queue[e.batchIndex].state=e.state;renderQueue();}if(e.message)msg(e.message);if(Number.isFinite(e.percent))$('progress').value=e.percent;});
(async()=>{update();try{const saved=await invoke('load');if(saved){for(const id of ['engine','language','text','speed','pause','device'])if(saved[id]!==undefined)$(id).value=saved[id];update();for(const id of ['voice','style','emotion','tone'])if(saved[id]!==undefined&&Array.from($(id).options).some(o=>o.value===saved[id]))$(id).value=saved[id];}await refresh();}catch(e){err(e);}})();

function renderQueue(){
 $('queueList').replaceChildren();
 for(const [i,item] of queue.entries()){
  const row=document.createElement('div');row.className='queue-row';
  const info=document.createElement('div'),title=document.createElement('strong'),detail=document.createElement('p');
  title.textContent=item.data.text.slice(0,130);detail.textContent=item.data.engine+' · '+item.data.voice+' · '+item.state;info.append(title,detail);
  const remove=document.createElement('button');remove.textContent='Remove';remove.disabled=busy;remove.onclick=()=>{queue.splice(i,1);renderQueue();};row.append(info,remove);$('queueList').append(row);
 }update();
}
$('addQueue').onclick=()=>{if(queue.length<100&&$('text').value.trim()){queue.push({data:data(),state:'Queued'});renderQueue();msg('Script added to queue.');}};
$('clearQueue').onclick=()=>{queue.length=0;renderQueue();};
$('runQueue').onclick=async()=>{setBusy(true);renderQueue();try{let result=await invoke('batch',queue.map(q=>q.data));if(result){for(const r of result)queue[r.i].state=r.state;const count=result.filter(r=>r.state==='Exported').length;if(count){$('audio').src='studio-audio://preview/audio.wav?t='+Date.now();audioReady=true;}msg('Batch finished. '+count+' exported.');}}catch(e){err(e);}finally{setBusy(false);renderQueue();}};
