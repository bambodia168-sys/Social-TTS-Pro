'use strict';
(()=>{
 const icon={play:'M9 5v14l12-7z',pause:'M9 5v14M16 5v14',back:'M3 12a9 9 0 1 1 4 7M3 4v8h8',forward:'M21 12a9 9 0 1 0-4 7M21 4v8h-8',volume:'M3 9v6h4l5 4V5L7 9H3M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12',muted:'M3 9v6h4l5 4V5L7 9H3M16 9l6 6m0-6-6 6'};
 const make=(tag,cls)=>{const n=document.createElement(tag);if(cls)n.className=cls;return n;};
 const setIcon=(b,key)=>{b.replaceChildren();const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),p=document.createElementNS(svg.namespaceURI,'path');svg.setAttribute('viewBox','0 0 24 24');p.setAttribute('d',icon[key]);svg.append(p);b.append(svg);};
 const button=(label,key,cls='')=>{const b=make('button','player-button '+cls);b.type='button';b.title=label;b.setAttribute('aria-label',label);setIcon(b,key);return b;};
 const time=s=>Number.isFinite(s)?(s>=3600?Math.floor(s/3600)+':':'')+String(Math.floor(s/60)%60).padStart(2,'0')+':'+String(Math.floor(s%60)).padStart(2,'0'):'00:00';
 document.querySelectorAll('[data-player]').forEach(root=>{
  const audio=document.getElementById(root.dataset.player),play=button('Play','play','player-play'),back=button('Back 10 seconds','back'),next=button('Forward 10 seconds','forward'),mute=button('Mute','volume'),seek=make('input','player-seek'),volume=make('input','player-volume'),stamp=make('span','player-time'),transport=make('div','player-transport'),timeline=make('div','player-timeline');
  audio.hidden=true;audio.controls=false;
  seek.type='range';seek.min=0;seek.max=1;seek.step=.01;seek.value=0;seek.setAttribute('aria-label','Playback position');
  volume.type='range';volume.min=0;volume.max=1;volume.step=.05;volume.value=1;volume.setAttribute('aria-label','Volume');
  transport.append(back,play,next);timeline.append(seek,stamp);root.append(transport,timeline,mute,volume);
  function update(){
   const ok=!!audio.getAttribute('src')&&Number.isFinite(audio.duration)&&audio.duration>0;
   for(const n of [play,back,next,seek,mute,volume])n.disabled=!ok;
   seek.max=ok?audio.duration:1;seek.value=ok?audio.currentTime:0;
   stamp.textContent=time(audio.currentTime)+' / '+time(audio.duration);
   setIcon(play,audio.paused?'play':'pause');play.setAttribute('aria-label',audio.paused?'Play':'Pause');play.title=audio.paused?'Play':'Pause';
   setIcon(mute,audio.muted||audio.volume===0?'muted':'volume');mute.setAttribute('aria-label',audio.muted?'Unmute':'Mute');
   volume.value=audio.muted?0:audio.volume;
  }
  play.onclick=()=>{if(audio.paused)audio.play().catch(()=>update());else audio.pause();};
  back.onclick=()=>{audio.currentTime=Math.max(0,audio.currentTime-10);};next.onclick=()=>{audio.currentTime=Math.min(audio.duration,audio.currentTime+10);};
  seek.oninput=()=>{if(Number.isFinite(audio.duration))audio.currentTime=Number(seek.value);};
  mute.onclick=()=>{audio.muted=!audio.muted;update();};volume.oninput=()=>{audio.muted=false;audio.volume=Number(volume.value);};
  for(const name of ['loadedmetadata','durationchange','timeupdate','play','pause','ended','volumechange','emptied','error'])audio.addEventListener(name,update);
  update();
 });
})();
