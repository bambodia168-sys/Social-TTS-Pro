'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {atomicWrite,validate,syncFile,syncDirectory}=require('./core.cjs');
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DATA_KEYS=['text','language','engine','voice','quality','consistency','style','emotion','tone','speed','pause','device','format'];
const isHistoryId=id=>typeof id==='string'&&ID.test(id);
const excerpt=(text,limit)=>Array.from(text.trim().replace(/\s+/gu,' ')).slice(0,limit).join('');
function waveInfo(file){
 const fd=fs.openSync(file,'r');
 try{
  const bytes=fs.fstatSync(fd).size,b=Buffer.alloc(16);
  if(fs.readSync(fd,b,0,12,0)!==12||b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,12)!=='WAVE')throw Error('Invalid WAV audio.');
  let rate=0,align=0,frames=0;
  for(let offset=12;offset+8<=bytes;){
   if(fs.readSync(fd,b,0,8,offset)!==8)break;
   const tag=b.toString('ascii',0,4),n=b.readUInt32LE(4),data=offset+8;
   if(data+n>bytes)throw Error('Incomplete WAV audio.');
   if(tag==='fmt '&&n>=16){fs.readSync(fd,b,0,16,data);rate=b.readUInt32LE(4);align=b.readUInt16LE(12);}
   if(tag==='data')frames=n;
   offset=data+n+(n%2);
   if(rate&&align&&frames)break;
  }
  if(!rate||!align||!frames||frames%align)throw Error('Empty or invalid WAV audio.');
  return {bytes,duration:frames/align/rate,sampleRate:rate};
 }finally{fs.closeSync(fd);}
}
class HistoryStore{
 constructor(root){this.root=path.join(root,'history');}
 dir(id){if(!isHistoryId(id))throw Error('Invalid history entry.');return path.join(this.root,id);}
 file(id,name){if(!['entry.json','audio.wav','reference.wav'].includes(name))throw Error('Invalid history file.');return path.join(this.dir(id),name);}
 record(data,audio,reference=null,{source='studio',device=null,id=randomUUID(),performance=null}={}){
  const safe=validate(data),meta=waveInfo(audio);
  if(!isHistoryId(id))throw Error('Invalid history entry.');
  if(fs.existsSync(this.dir(id))){
   const existing=this.get(id);
   if(existing.data.text===safe.text&&existing.hasAudio)return existing;
   throw Error('History entry already exists.');
  }
  const entry={id,title:excerpt(safe.text,72)||'Untitled narration',createdAt:new Date().toISOString(),source:source==='queue'?'queue':'studio',device:device||safe.device||'cpu',...meta,data:Object.fromEntries(DATA_KEYS.filter(k=>safe[k]!==undefined).map(k=>[k,safe[k]]))};
  if(performance&&Number.isFinite(performance.elapsedSeconds)&&performance.elapsedSeconds>0)entry.performance={elapsedSeconds:performance.elapsedSeconds,resumed:!!performance.resumed};
  fs.mkdirSync(this.root,{recursive:true});
  const stage=fs.mkdtempSync(path.join(this.root,'.pending-'));
  try{
   fs.copyFileSync(audio,path.join(stage,'audio.wav'));syncFile(path.join(stage,'audio.wav'));
   if(reference){waveInfo(reference);fs.copyFileSync(reference,path.join(stage,'reference.wav'));syncFile(path.join(stage,'reference.wav'));}
   atomicWrite(path.join(stage,'entry.json'),entry);
   fs.renameSync(stage,this.dir(id));syncDirectory(this.root);
  }catch(error){fs.rmSync(stage,{recursive:true,force:true});throw error;}
  return this.get(id);
 }
 get(id){
  const data=JSON.parse(fs.readFileSync(this.file(id,'entry.json'),'utf8'));
  if(data.id!==id||typeof data.title!=='string'||typeof data.data?.text!=='string'||!Number.isFinite(data.duration)||!Number.isFinite(data.bytes)||!Number.isFinite(Date.parse(data.createdAt)))throw Error('Invalid history metadata.');
  return {...data,hasAudio:fs.existsSync(this.file(id,'audio.wav')),hasReference:data.data.engine==='vox'&&fs.existsSync(this.file(id,'reference.wav'))};
 }
 list(){
  if(!fs.existsSync(this.root))return [];
  const items=[];
  for(const child of fs.readdirSync(this.root,{withFileTypes:true})){
   if(!child.isDirectory()||!isHistoryId(child.name))continue;
   try{
    const e=this.get(child.name),{data,...meta}=e;
    items.push({...meta,script:excerpt(data.text,220),engine:data.engine,voice:data.voice,language:data.language,style:data.style,quality:data.quality,consistency:data.consistency});
   }catch{/* An incomplete or corrupt entry is not a valid recording. Leave it on disk. */}
  }
  return items.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||b.id.localeCompare(a.id));
 }
 audio(id){if(!this.get(id).hasAudio)throw Error('This history recording is missing.');return this.file(id,'audio.wav');}
 reference(id){if(!this.get(id).hasReference)throw Error('This history voice is unavailable. Clear the selected history voice or choose another recording.');return this.file(id,'reference.wav');}
 rename(id,title){
  if(typeof title!=='string'||!title.trim()||Array.from(title.trim()).length>120)throw Error('Enter a name of 1–120 characters.');
  const {hasAudio,hasReference,...entry}=this.get(id);entry.title=title.trim();atomicWrite(this.file(id,'entry.json'),entry);return this.get(id);
 }
 delete(id){this.get(id);fs.rmSync(this.dir(id),{recursive:true});}
}
module.exports={HistoryStore,isHistoryId,waveInfo};
