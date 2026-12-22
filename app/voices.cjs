'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {atomicWrite,syncFile,syncDirectory}=require('./core.cjs');
const {isHistoryId,waveInfo}=require('./history.cjs');
const {VOICES}=require('./runtime.cjs');
function nameOf(name){if(typeof name!=='string'||!name.trim()||Array.from(name.trim()).length>120)throw Error('Enter a voice name of 1–120 characters.');return name.trim();}
class VoiceLibrary{
 constructor(root){this.root=path.join(root,'voice-library');}
 dir(id){if(!isHistoryId(id))throw Error('Invalid voice ID.');return path.join(this.root,id);}
 get(id){const p=this.dir(id),v=JSON.parse(fs.readFileSync(path.join(p,'voice.json'),'utf8'));if(v.id!==id||!VOICES.includes(v.voice)||typeof v.name!=='string')throw Error('Invalid voice metadata.');return {...v,available:fs.existsSync(path.join(p,'reference.wav'))};}
 list(){if(!fs.existsSync(this.root))return [];return fs.readdirSync(this.root,{withFileTypes:true}).filter(x=>x.isDirectory()&&isHistoryId(x.name)).flatMap(x=>{try{return [this.get(x.name)];}catch{return [];}}).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));}
 audio(id){if(!this.get(id).available)throw Error('Voice sample unavailable.');return path.join(this.dir(id),'reference.wav');}
 save(entry,reference,name){
  name=nameOf(name);if(entry.data.engine!=='vox'||!VOICES.includes(entry.data.voice))throw Error('Only saved VoxCPM2 reference voices can be added.');
  const meta=waveInfo(reference),id=randomUUID(),v={id,name,voice:entry.data.voice,language:entry.data.language,style:entry.data.style,sourceId:entry.id,createdAt:new Date().toISOString(),...meta};
  fs.mkdirSync(this.root,{recursive:true});const stage=fs.mkdtempSync(path.join(this.root,'.pending-'));
  try{const file=path.join(stage,'reference.wav');fs.copyFileSync(reference,file);syncFile(file);atomicWrite(path.join(stage,'voice.json'),v);fs.renameSync(stage,this.dir(id));syncDirectory(this.root);}catch(e){fs.rmSync(stage,{recursive:true,force:true});throw e;}
  return this.get(id);
 }
 rename(id,name){const {available,...v}=this.get(id);v.name=nameOf(name);atomicWrite(path.join(this.dir(id),'voice.json'),v);return this.get(id);}
 delete(id){this.get(id);fs.rmSync(this.dir(id),{recursive:true});}
}
module.exports={VoiceLibrary};
