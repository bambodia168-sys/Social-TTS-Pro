'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {atomicWrite,validate,syncDirectory,syncFile}=require('./core.cjs');
const {waveInfo,isHistoryId,copySegments}=require('./history.cjs');
const keys=['text','engine','language','voice','quality','consistency','style','emotion','tone','speed','pause','device','format','pronunciation'];
class JobStore{
 constructor(root){this.root=path.join(root,'conversions');}
 dir(id){if(!isHistoryId(id))throw Error('Invalid conversion ID.');return path.join(this.root,id);}
 get(id){
  const j=JSON.parse(fs.readFileSync(path.join(this.dir(id),'job.json'),'utf8'));
  if(j.id!==id||!j.data)throw Error('Invalid saved conversion.');
  return j;
 }
 create(data,reference,source='studio',prepare=null){
  const safe=validate(data),id=randomUUID(),job={id,data:Object.fromEntries(keys.filter(k=>safe[k]!==undefined).map(k=>[k,safe[k]])),source:source==='queue'?'queue':'studio',createdAt:new Date().toISOString(),state:'Saved',hasReference:!!reference};
  fs.mkdirSync(this.root,{recursive:true});const stage=fs.mkdtempSync(path.join(this.root,'.pending-'));
  try{if(reference){const dest=path.join(stage,'reference.wav');fs.copyFileSync(reference,dest);syncFile(dest);}if(prepare)prepare(stage,job);atomicWrite(path.join(stage,'job.json'),job);fs.renameSync(stage,this.dir(id));syncDirectory(this.root);return job;}
  catch(e){fs.rmSync(stage,{recursive:true,force:true});throw e;}
 }
 createRevision(history,id,index,device){
  const entry=history.get(id),{dir,plan}=history.segmentPlan(id);
  if(entry.data.engine!=='vox'||!Number.isInteger(index)||index<0||index>=plan.total)throw Error('Select an editable VoxCPM2 segment.');
  if(entry.data.consistency==='Locked'&&!entry.hasReference)throw Error('The original locked voice reference is unavailable.');
  const ref=entry.hasReference?history.reference(id):null;
  if(entry.initialReference&&!ref)throw Error('The initial reference is missing.');
  // Clone to a new job; never overwrite the original History recording.
  return this.create({...entry.data,device:device||entry.data.device},entry.initialReference?ref:null,'studio',(stage,job)=>{
   copySegments(dir,path.join(stage,'checkpoints'));
   if(ref&&!entry.initialReference){const anchor=path.join(stage,'voice-anchor.wav');fs.copyFileSync(ref,anchor);syncFile(anchor);}
   job.revisionOf=id;job.replaceSegment=index;job.seedVariant=require('node:crypto').randomInt(1,1000000);
  });
 }
 setDevice(id,device){
  if(!['auto','cpu','cuda','mps'].includes(device))throw Error('Invalid compute device.');
  const j=this.get(id);j.data.device=j.data.engine==='kokoro'?'cpu':device;
  atomicWrite(path.join(this.dir(id),'job.json'),j);return j;
 }
 checkpoint(id){
  this.get(id);const dir=path.join(this.dir(id),'checkpoints');
  const plan=JSON.parse(fs.readFileSync(path.join(dir,'plan.json'),'utf8'));
  if(!Number.isInteger(plan.total)||plan.total<1||plan.total>100000||!Number.isInteger(plan.sampleRate)||plan.sampleRate<8000||plan.sampleRate>192000)throw Error('Invalid conversion plan.');
  return {dir,total:plan.total,sampleRate:plan.sampleRate};
 }
 segment(id,index){
  const {dir,total,sampleRate}=this.checkpoint(id);
  if(!Number.isInteger(index)||index<0||index>=total)throw Error('Invalid segment.');
  const file=path.join(dir,'segment-'+String(index).padStart(6,'0')+'.wav'),meta=waveInfo(file);
  if(meta.sampleRate!==sampleRate)throw Error('Invalid saved segment.');
  return {file,duration:meta.duration};
 }
 update(id,state,error=null){const j=this.get(id);j.state=state;j.error=error;atomicWrite(path.join(this.dir(id),'job.json'),j);return j;}
 list(){
  if(!fs.existsSync(this.root))return [];
  const list=[];
  for(const child of fs.readdirSync(this.root,{withFileTypes:true})){
   if(!child.isDirectory()||!isHistoryId(child.name))continue;
   try{
    const j=this.get(child.name);let total=0,done=0,audioSeconds=0;
    try{const plan=this.checkpoint(j.id);total=plan.total;
     for(let i=0;i<total;i++){const f=path.join(plan.dir,'segment-'+String(i).padStart(6,'0')+'.wav');try{const m=waveInfo(f);if(m.sampleRate!==plan.sampleRate)break;done++;audioSeconds+=m.duration;}catch{break;}}
    }catch{}
    list.push({id:j.id,createdAt:j.createdAt,text:j.data.text.slice(0,150),engine:j.data.engine,voice:j.data.voice,quality:j.data.quality,device:j.data.device||'auto',source:j.source,state:j.state,revisionOf:j.revisionOf,replaceSegment:j.replaceSegment,completed:done,total,audioSeconds,error:j.error||null});
   }catch{}
  }
  return list.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 }
 delete(id){this.get(id);fs.rmSync(this.dir(id),{recursive:true});}
}
module.exports={JobStore};
