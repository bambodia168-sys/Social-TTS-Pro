const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {VOICES}=require('./runtime.cjs');
const LANGS = new Set(['auto','mixed','km','en','zh']);
function validate(d) {
  if (!d || typeof d.text !== 'string' || !d.text.trim() || d.text.length > 100000) throw Error('Enter 1–100,000 characters.');
  if (!['vox','kokoro'].includes(d.engine) || !LANGS.has(d.language)) throw Error('Invalid engine or language.');
  if (!Number.isFinite(d.speed) || d.speed < .65 || d.speed > 1.5 || !Number.isFinite(d.pause) || d.pause < 0 || d.pause > 2) throw Error('Invalid timing.');
  if (d.engine === 'kokoro' && (/[\u1780-\u17ff\u3400-\u9fff]/u.test(d.text) || !['auto','en'].includes(d.language))) throw Error('Choose VoxCPM2 for Khmer or Chinese.');
  const voice=d.voice??'Natural',quality=d.quality??'Studio',consistency=d.consistency??'Locked';
  if(!VOICES.includes(voice)||!['Fast','Studio','Maximum'].includes(quality)||!['Locked','Flexible'].includes(consistency))throw Error('Invalid voice settings.');
  // Paths used by the worker for references are supplied only by the main process.
  const safe=Object.fromEntries(['text','engine','language','voice','quality','consistency','style','emotion','tone','speed','pause','device','format','pronunciation','historyVoiceId','libraryVoiceId'].filter(k=>d[k]!==undefined).map(k=>[k,d[k]]));
  if(safe.pronunciation!==undefined&&(typeof safe.pronunciation!=='string'||safe.pronunciation.length>6000))throw Error('Invalid pronunciation rules.');
  if(safe.historyVoiceId!=null&&safe.historyVoiceId!==''&&(typeof safe.historyVoiceId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(safe.historyVoiceId)))throw Error('Invalid history voice.');
  if(safe.libraryVoiceId!=null&&safe.libraryVoiceId!==''&&(typeof safe.libraryVoiceId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(safe.libraryVoiceId)))throw Error('Invalid library voice.');
  if(d.engine!=='vox'||consistency!=='Locked'||!safe.libraryVoiceId)delete safe.libraryVoiceId;
  if(d.engine!=='vox'||consistency!=='Locked'||!safe.historyVoiceId||safe.libraryVoiceId)delete safe.historyVoiceId;
  return {...safe,voice,quality,consistency,text:d.text.normalize('NFC')};
}
function atomicWrite(file,data) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp=file+'.tmp';
  const fd=fs.openSync(temp,'w');
  try{fs.writeFileSync(fd,JSON.stringify(data),'utf8');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  fs.renameSync(temp,file);syncDirectory(path.dirname(file));
}
function syncDirectory(dir){try{const fd=fs.openSync(dir,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}catch{/* directory fsync is platform-dependent */}}
function syncFile(file){const fd=fs.openSync(file,'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function run(command,args,{input,onLine=()=>{},onSpawn=()=>{},env=process.env}={}) {
  return new Promise((resolve,reject)=>{
    const p=spawn(command,args,{windowsHide:true,env,stdio:['pipe','pipe','pipe']});
    onSpawn(p); let pending='', errors='';
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data',chunk=>{pending+=chunk; const lines=pending.split(/\r?\n/); pending=lines.pop(); lines.forEach(onLine);});
    p.stderr.on('data',chunk=>{errors=(errors+chunk).slice(-4000);});
    p.on('error',reject); p.on('close',code=>{if(pending) onLine(pending); code===0?resolve():reject(Error(errors.trim()||'Process exited: '+code));});
    p.stdin.on('error',()=>{}); p.stdin.end(input===undefined?'':JSON.stringify(input));
  });
}
module.exports={validate,atomicWrite,syncDirectory,syncFile,run};

