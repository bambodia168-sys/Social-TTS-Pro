'use strict';
const fs=require('node:fs');
const {Readable}=require('node:stream');
const {isHistoryId}=require('./history.cjs');
const FALLBACK_LIMIT=64*1024*1024;
const PEAKS=96;

// Only resolve generated audio that the application already owns. Never accept a
// native filesystem path or arbitrary scheme from the renderer.
function resolveAudio(value,{preview,history,jobs,voices}){
 try{
  const u=new URL(value);
  if(u.protocol!=='studio-audio:'||u.username||u.password||u.port||u.hash)return null;
  if(u.hostname==='preview'&&u.pathname==='/audio.wav')return preview||null;
  if(u.hostname==='history'&&u.pathname.endsWith('.wav')){
   const id=u.pathname.slice(1,-4);if(isHistoryId(id))return history.audio(id);
  }
  if(u.hostname==='voice'&&u.pathname.endsWith('.wav')){
   const id=u.pathname.slice(1,-4);if(isHistoryId(id))return voices.audio(id);
  }
  if(['segment','history-segment'].includes(u.hostname)){
   const match=/^\/([0-9a-f-]{36})\/(\d{1,6})\.wav$/.exec(u.pathname);
   if(match&&isHistoryId(match[1]))return (u.hostname==='segment'?jobs:history).segment(match[1],Number(match[2])).file;
  }
 }catch{}
 return null;
}
function byteRange(value,size){
 if(value==null||value==='')return {start:0,end:size-1,partial:false};
 const m=/^bytes=(\d*)-(\d*)$/i.exec(value.trim());
 if(!m||(!m[1]&&!m[2])||!size)return null;
 let start,end;
 if(!m[1]){
  const suffix=Number(m[2]);if(!Number.isSafeInteger(suffix)||suffix<=0)return null;
  start=Math.max(0,size-suffix);end=size-1;
 }else{
  start=Number(m[1]);end=m[2]?Number(m[2]):size-1;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=size||end<start)return null;
  end=Math.min(end,size-1);
 }
 return {start,end,partial:true};
}
async function audioResponse(request,file){
 const method=(request.method||'GET').toUpperCase();
 if(!['GET','HEAD'].includes(method))return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
 if(!file)return new Response(null,{status:404});
 let handle;
 try{
  handle=await fs.promises.open(file,'r');
  const stat=await handle.stat();
  if(!stat.isFile()||stat.size<=0){await handle.close();return new Response(null,{status:404});}
  const size=stat.size,range=byteRange(request.headers?.get('range'),size);
  const headers={'Content-Type':'audio/wav','Accept-Ranges':'bytes','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
  if(!range){await handle.close();return new Response(null,{status:416,headers:{...headers,'Content-Range':'bytes */'+size,'Content-Length':'0'}});}
  const {start,end,partial}=range;
  headers['Content-Length']=String(end-start+1);
  if(partial)headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
  const status=partial?206:200;
  if(method==='HEAD'){await handle.close();return new Response(null,{status,headers});}
  // Stream from the already opened file descriptor. Range requests work the
  // same for the initial load and for seeking; memory stays bounded.
  const stream=handle.createReadStream({start,end,autoClose:true,highWaterMark:64*1024});
  if(request.signal?.aborted)stream.destroy();
  else if(request.signal){const abort=()=>stream.destroy();request.signal.addEventListener('abort',abort,{once:true});stream.once('close',()=>request.signal.removeEventListener('abort',abort));}
  return new Response(Readable.toWeb(stream),{status,headers});
 }catch{
  if(handle)await handle.close().catch(()=>{});
  return new Response(null,{status:404});
 }
}

// Parse actual RIFF chunks instead of assuming a 44-byte header. FFmpeg
// writes LIST/INFO metadata and may write WAVE_FORMAT_EXTENSIBLE fmt chunks.
async function wavLayout(handle,size){
 const head=Buffer.alloc(12);
 if((await handle.read(head,0,12,0)).bytesRead!==12||head.toString('ascii',0,4)!=='RIFF'||head.toString('ascii',8,12)!=='WAVE')throw Error('Invalid WAV audio.');
 let fmt=null,data=null;
 const chunk=Buffer.alloc(8);
 for(let pos=12,count=0;pos+8<=size&&count<4096;count++){
  if((await handle.read(chunk,0,8,pos)).bytesRead!==8)break;
  const tag=chunk.toString('ascii',0,4),length=chunk.readUInt32LE(4),offset=pos+8;
  if(offset+length>size)throw Error('Incomplete WAV audio.');
  if(tag==='fmt '&&length>=16){
   const buf=Buffer.alloc(Math.min(length,40));
   if((await handle.read(buf,0,buf.length,offset)).bytesRead!==buf.length)throw Error('Incomplete WAV format.');
   const type=buf.readUInt16LE(0);
   fmt={type:type===0xfffe&&buf.length>=40?buf.readUInt16LE(24):type,channels:buf.readUInt16LE(2),sampleRate:buf.readUInt32LE(4),align:buf.readUInt16LE(12),bits:buf.readUInt16LE(14)};
  }
  if(tag==='data')data={offset,length};
  if(fmt&&data)break;
  pos=offset+length+(length%2);
 }
 if(!fmt||!data||!fmt.sampleRate||!fmt.align||!data.length||data.length%fmt.align)throw Error('Invalid WAV format.');
 return {...fmt,...data,frames:data.length/fmt.align,duration:data.length/fmt.align/fmt.sampleRate};
}
async function audioInfo(file){
 const h=await fs.promises.open(file,'r');
 try{
  const {size}=await h.stat(),w=await wavLayout(h,size),peaks=[];
  // Actual peak samples across the recording; bounded disk reads even for
  // multi-hour recordings. Unsupported formats retain duration and playback.
  if(w.type===1&&w.bits===16&&w.channels>=1&&w.channels<=8&&w.align===w.channels*2){
   const bins=Math.min(PEAKS,w.frames);
   for(let i=0;i<bins;i++){
    const first=Math.floor(i*w.frames/bins),last=Math.floor((i+1)*w.frames/bins),frames=last-first;
    const count=Math.min(frames,1024),buf=Buffer.alloc(count*w.align);
    let peak=0;
    // Sample up to 4 short windows distributed throughout each bucket.
    const windows=frames<=count?1:4;
    for(let j=0;j<windows;j++){
     const frame=first+Math.floor((frames-count)*(j+.5)/windows);
     const n=(await h.read(buf,0,buf.length,w.offset+frame*w.align)).bytesRead;
     for(let k=0;k+1<n;k+=2)peak=Math.max(peak,Math.abs(buf.readInt16LE(k))/32768);
    }
    peaks.push(Math.min(1,peak));
   }
  }
  return {duration:w.duration,bytes:size,sampleRate:w.sampleRate,peaks,bufferFallback:size<=FALLBACK_LIMIT};
 }finally{await h.close();}
}
async function audioBuffer(file){
 const h=await fs.promises.open(file,'r');
 try{
  const stat=await h.stat();
  if(!stat.isFile()||stat.size<=0||stat.size>FALLBACK_LIMIT)throw Error('This recording is too large for memory playback. Use Open audio or export it.');
  const data=Buffer.alloc(stat.size);
  let offset=0;
  while(offset<data.length){
   const {bytesRead}=await h.read(data,offset,data.length-offset,offset);
   if(!bytesRead)throw Error('Audio file changed during playback.');
   offset+=bytesRead;
  }
  return new Uint8Array(data);
 }finally{await h.close();}
}
module.exports={resolveAudio,byteRange,audioResponse,audioInfo,audioBuffer,FALLBACK_LIMIT};
