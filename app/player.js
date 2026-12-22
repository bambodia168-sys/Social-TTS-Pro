'use strict';
(()=>{
 const icon={play:'M9 5v14l12-7z',pause:'M9 5v14M16 5v14',back:'M3 12a9 9 0 1 1 4 7M3 4v8h8',forward:'M21 12a9 9 0 1 0-4 7M21 4v8h-8',volume:'M3 9v6h4l5 4V5L7 9H3M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12',muted:'M3 9v6h4l5 4V5L7 9H3M16 9l6 6m0-6-6 6',retry:'M20 11a8 8 0 0 0-14-5L3 9m0-5v5h5',external:'M13 5h6v6M19 5l-9 9M11 5H5v14h14v-6'};
 const make=(tag,cls)=>{const n=document.createElement(tag);if(cls)n.className=cls;return n;};
 const svgEl=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag);
 const setIcon=(b,key)=>{if(b.dataset.glyph===key)return;b.dataset.glyph=key;b.replaceChildren();const svg=svgEl('svg'),p=svgEl('path');svg.setAttribute('viewBox','0 0 24 24');p.setAttribute('d',icon[key]);svg.append(p);b.append(svg);};
 const button=(label,key,cls='')=>{const b=make('button','player-button '+cls);b.type='button';b.title=label;b.setAttribute('aria-label',label);setIcon(b,key);return b;};
 const time=s=>Number.isFinite(s)?(s>=3600?Math.floor(s/3600)+':':'')+String(Math.floor(s/60)%60).padStart(2,'0')+':'+String(Math.floor(s%60)).padStart(2,'0'):'00:00';
 const players=new Map();
 const invoke=async(name,...args)=>{const r=await window.studio[name](...args);if(!r.ok)throw Error(r.error||'Unable to open recording.');return r.value;};
 document.querySelectorAll('[data-player]').forEach(root=>{
  const audio=document.getElementById(root.dataset.player),play=button('Play','play','player-play'),back=button('Back 10 seconds','back'),next=button('Forward 10 seconds','forward'),mute=button('Mute','volume'),seek=make('input','player-seek'),volume=make('input','player-volume'),stamp=make('span','player-time'),transport=make('div','player-transport'),timeline=make('div','player-timeline'),controls=make('div','player-controls'),foot=make('div','player-footer'),status=make('span','player-status'),speed=make('select','player-speed'),retry=button('Retry playback','retry','player-retry'),open=button('Open recording in system player','external','player-open'),wave=svgEl('svg');
  let source=null,objectUrl=null,token=0,timer=null,playTimer=null,resumePosition=0,fallback=false,fallbackLoading=false,failure=null,desiredPlay=false,info=null,peaks=[],lastPaint=-1,loading=false;
  audio.hidden=true;audio.controls=false;audio.preload='auto';
  seek.type='range';seek.min=0;seek.max=1;seek.step=.01;seek.value=0;seek.setAttribute('aria-label','Playback position');
  volume.type='range';volume.min=0;volume.max=1;volume.step=.05;volume.value=1;volume.setAttribute('aria-label','Volume');
  speed.setAttribute('aria-label','Playback speed');speed.title='Playback speed';for(const n of [.75,1,1.25,1.5,2])speed.append(new Option(n+'×',String(n)));speed.value='1';
  wave.setAttribute('class','player-wave');wave.setAttribute('viewBox','0 0 288 38');wave.setAttribute('preserveAspectRatio','none');wave.setAttribute('aria-hidden','true');
  status.setAttribute('role','status');status.textContent='No recording selected';
  transport.append(back,play,next);timeline.append(wave,seek);controls.append(speed,mute,volume,retry,open);foot.append(status);root.append(timeline,transport,stamp,controls,foot);
  seek.title='Drag to seek';
  function paintWave(){
   wave.replaceChildren();lastPaint=-1;
   if(!peaks.length){wave.classList.add('unavailable');return;}
   wave.classList.remove('unavailable');const step=288/peaks.length;
   peaks.forEach((peak,i)=>{const r=svgEl('rect'),height=Math.max(2,Math.min(36,peak*36));r.setAttribute('x',String(i*step));r.setAttribute('y',String((38-height)/2));r.setAttribute('width',String(Math.max(.5,step-1)));r.setAttribute('height',String(height));r.setAttribute('rx','1.2');wave.append(r);});
  }
  function update(){
   const duration=Number.isFinite(audio.duration)&&audio.duration>0?audio.duration:info?.duration||0;
   const seekable=!!source&&!failure&&Number.isFinite(audio.duration)&&audio.duration>0;
   play.disabled=!source||!!failure;for(const n of [back,next,seek])n.disabled=!seekable;
   for(const n of [mute,volume,speed,open])n.disabled=!source;
   retry.hidden=!failure;open.hidden=!source;
   seek.max=duration||1;seek.value=seekable?audio.currentTime:0;seek.style.setProperty('--position',String(duration?Math.min(100,Math.max(0,audio.currentTime/duration*100)):0)+'%');
   stamp.textContent=time(audio.currentTime)+' / '+time(duration);
   setIcon(play,audio.paused?'play':'pause');play.setAttribute('aria-label',audio.paused?'Play':'Pause');play.title=audio.paused?'Play':'Pause';
   setIcon(mute,audio.muted||audio.volume===0?'muted':'volume');mute.setAttribute('aria-label',audio.muted?'Unmute':'Mute');
   volume.value=audio.muted?0:audio.volume;
   status.textContent=failure||(!source?'No audio yet':loading?'Loading recording…':'');foot.hidden=!!source&&!failure&&!loading;
   root.dataset.state=failure?'error':loading?'loading':source?'ready':'empty';
   const pos=duration?Math.floor(audio.currentTime/duration*peaks.length):0;
   if(pos!==lastPaint){lastPaint=pos;Array.from(wave.children).forEach((bar,i)=>bar.classList.toggle('played',i<pos));}
  }
  function stopTimer(){clearTimeout(timer);timer=null;}
  function stopPlayTimer(){clearTimeout(playTimer);playTimer=null;}
  function armPlayTimeout(current){stopPlayTimer();const position=audio.currentTime;playTimer=setTimeout(()=>{if(current===token&&source&&desiredPlay&&(audio.paused||audio.currentTime<=position+.01))tryFallback('Playback did not start.');},8000);}
  function releaseObject(){if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=null;}}
  function reset(){
   token++;stopTimer();stopPlayTimer();resumePosition=0;desiredPlay=false;source=null;audio.pause();audio.removeAttribute('src');audio.load();releaseObject();source=null;failure=null;info=null;peaks=[];fallback=false;fallbackLoading=false;loading=false;paintWave();update();
  }
  function errorText(){return audio.error?.message||'The player could not decode this recording.';}
  function fail(message){stopTimer();stopPlayTimer();failure=message;loading=false;desiredPlay=false;update();}
  function armTimeout(current){stopTimer();timer=setTimeout(()=>{if(current===token&&source&&audio.readyState<1)tryFallback('Playback did not load.');},6500);}
  async function tryFallback(reason){
   if(!source||failure||fallbackLoading)return;
   if(fallback){fail('Unable to play recording. Retry or open it in your system player.');return;}
   const current=token,url=source;
   fallback=true;fallbackLoading=true;loading=true;resumePosition=audio.currentTime||0;stopTimer();stopPlayTimer();update();
   try{
    if(info&&info.bufferFallback===false)throw Error('Recording exceeds memory playback limit.');
    const bytes=await invoke('audioBuffer',url);if(current!==token||source!==url)return;
    audio.pause();releaseObject();objectUrl=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
    audio.src=objectUrl;audio.load();fallbackLoading=false;armTimeout(current);
   }catch(e){if(current===token){fallbackLoading=false;fail('Playback unavailable · '+e.message);}}
  }
  async function startPlay(){
   if(!source||failure)return;
   desiredPlay=true;const current=token;armPlayTimeout(current);
   try{await audio.play();}
   catch(e){if(current!==token||e.name==='AbortError')return;if(e.name==='NotAllowedError'){desiredPlay=false;loading=false;stopPlayTimer();update();return;}await tryFallback(errorText());}
  }
  function setSource(url){
   reset();if(!url)return;
   source=url;loading=true;const current=token;audio.src=url;audio.load();armTimeout(current);update();
   invoke('audioInfo',url).then(meta=>{if(current!==token)return;info=meta;peaks=Array.isArray(meta.peaks)?meta.peaks:[];paintWave();update();}).catch(()=>{});
  }
  play.onclick=()=>{if(!source||failure)return;if(audio.paused)startPlay();else{desiredPlay=false;stopPlayTimer();audio.pause();}};
  back.onclick=()=>{audio.currentTime=Math.max(0,audio.currentTime-10);};next.onclick=()=>{audio.currentTime=Math.min(audio.duration,audio.currentTime+10);};
  seek.oninput=()=>{if(Number.isFinite(audio.duration))audio.currentTime=Number(seek.value);};
  wave.onclick=e=>{if(Number.isFinite(audio.duration)&&audio.duration>0){const bounds=wave.getBoundingClientRect();audio.currentTime=Math.min(audio.duration,Math.max(0,((e.clientX-bounds.left)/bounds.width)*audio.duration));}};
  mute.onclick=()=>{audio.muted=!audio.muted;update();};volume.oninput=()=>{audio.muted=false;audio.volume=Number(volume.value);};
  speed.onchange=()=>{audio.playbackRate=Number(speed.value);audio.preservesPitch=true;};
  retry.onclick=()=>{const url=source;setSource(url);};
  open.onclick=()=>invoke('openAudio',source).catch(e=>{status.textContent=e.message;});
  audio.addEventListener('loadedmetadata',()=>{if(!source||fallbackLoading)return;stopTimer();loading=false;failure=null;audio.playbackRate=Number(speed.value);if(resumePosition>0){audio.currentTime=Math.min(resumePosition,audio.duration);resumePosition=0;}update();if(desiredPlay&&audio.paused)startPlay();});
  audio.addEventListener('error',()=>{if(source)tryFallback(errorText());});
  audio.addEventListener('playing',()=>{loading=false;stopTimer();stopPlayTimer();update();});
  audio.addEventListener('waiting',()=>{if(desiredPlay&&source&&!fallbackLoading)armPlayTimeout(token);});
  audio.addEventListener('ended',()=>{desiredPlay=false;update();});
  for(const name of ['durationchange','timeupdate','play','pause','volumechange','emptied','seeking','seeked'])audio.addEventListener(name,update);
  players.set(audio.id,{setSource,reset,play:startPlay,pause:()=>{desiredPlay=false;stopPlayTimer();audio.pause();}});
  update();
 });
 window.studioPlayer={
  set:(id,url)=>players.get(id)?.setSource(url),
  clear:id=>players.get(id)?.reset(),
  play:id=>players.get(id)?.play(),
  pause:id=>players.get(id)?.pause(),
 };
})();
