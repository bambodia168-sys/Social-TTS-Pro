'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {validate}=require('./core.cjs');
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const keys=['text','engine','language','voice','quality','consistency','style','emotion','tone','speed','pause','device','format'];
class History {
 constructor(root){this.root=path.join(root,'history');fs.mkdirSync(this.root,{recursive:true,mode:0o700});}
 dir(id){if(typeof id!=='string'||!ID.test(id))throw Error('Invalid history entry.');return path.join(this.root,id);}
 read(id){
  const dir=this.dir(id),file=path.join(dir,'audio.wav');
  const meta=JSON.parse(fs.readFileSync(path.join(dir,'entry.json'),'utf8'));
  if(meta.id!==id||!fs.statSync(file).isFile())throw Error('History recording unavailable.');
  return {...meta,file};
 }
 get(id){const {file,...entry}=this.read(id);return entry;}
 list(){return fs.readdirSync(this.root,{withFileTypes:true}).filter(d=>d.isDirectory()&&ID.test(d.name)).flatMap(d=>{try{const {data,...item}=this.get(d.name);return [{...item,excerpt:data.text.slice(0,180),language:data.language,voice:data.voice,engine:data.engine,style:data.style}];}catch{return [];}}).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));}
 add(audio,input){
  const d=validate(input),data=Object.fromEntries(keys.filter(k=>d[k]!==undefined).map(k=>[k,d[k]]));
  const id=randomUUID(),dir=this.dir(id),temp=fs.mkdtempSync(path.join(this.root,'.pending-'));
  try{
   const file=path.join(temp,'audio.wav');fs.copyFileSync(audio,file,fs.constants.COPYFILE_EXCL);
   const size=fs.statSync(file).size;if(size<=44)throw Error('Empty speech output.');
   // Encoder outputs 48 kHz mono PCM16; read the actual data chunk rather than assuming a 44-byte header.
   const fd=fs.openSync(file,'r');let duration=null;
   try{const head=Buffer.alloc(12);fs.readSync(fd,head,0,12,0);if(head.toString('ascii',0,4)==='RIFF'&&head.toString('ascii',8,12)==='WAVE'){let offset=12,rate=0;const chunk=Buffer.alloc(8);while(offset+8<=size){if(fs.readSync(fd,chunk,0,8,offset)!==8)break;const n=chunk.readUInt32LE(4),tag=chunk.toString('ascii',0,4);if(offset+8+n>size)break;if(tag==='fmt '&&n>=16){const fmt=Buffer.alloc(16);fs.readSync(fd,fmt,0,16,offset+8);rate=fmt.readUInt32LE(8);}if(tag==='data'&&rate){duration=n/rate;break;}offset+=8+n+(n%2);}}}finally{fs.closeSync(fd);}
   const entry={id,createdAt:new Date().toISOString(),size,duration,data};
   fs.writeFileSync(path.join(temp,'entry.json'),JSON.stringify(entry),{mode:0o600});
   fs.renameSync(temp,dir);return entry;
  }catch(e){fs.rmSync(temp,{recursive:true,force:true});throw e;}
 }
 remove(id){this.read(id);fs.rmSync(this.dir(id),{recursive:true});}
}
module.exports={History};
