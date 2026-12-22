const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {JobStore}=require('../app/jobs.cjs'),{HistoryStore}=require('../app/history.cjs'),{atomicWrite}=require('../app/core.cjs');
const data={text:'Long Khmer script សួស្តី',engine:'vox',language:'mixed',voice:'Woman',style:'News Reader',emotion:'Neutral',tone:'Natural',quality:'Studio',consistency:'Locked',speed:1,pause:.25,device:'auto',format:'wav'};
function wav(file){const b=Buffer.alloc(44+96000);b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(48000,24);b.writeUInt32LE(96000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(96000,40);fs.writeFileSync(file,b);}
test('unfinished conversion survives reopen with independent reference; committed history is idempotent',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'social-job-'));
 try{
  const ref=path.join(root,'old-ref.wav');wav(ref);
  let jobs=new JobStore(root);const job=jobs.create(data,ref,'queue');
  fs.unlinkSync(ref);const dir=jobs.dir(job.id),cp=path.join(dir,'checkpoints');fs.mkdirSync(cp);
  atomicWrite(path.join(cp,'plan.json'),{total:3,sampleRate:48000});wav(path.join(cp,'segment-000000.wav'));fs.writeFileSync(path.join(cp,'segment-000001.tmp.wav'),'partial');
  jobs.update(job.id,'Paused');jobs=new JobStore(root);
  assert.equal(jobs.list()[0].completed,1);assert.equal(jobs.list()[0].total,3);assert.equal(jobs.get(job.id).data.text,data.text);assert.ok(fs.existsSync(path.join(dir,'reference.wav')));
  assert.throws(()=>jobs.get('../escape'));
  const history=new HistoryStore(root),record=history.record(data,path.join(cp,'segment-000000.wav'),path.join(dir,'reference.wav'),{id:job.id,source:'queue'});
  const again=history.record(data,path.join(cp,'segment-000000.wav'),path.join(dir,'reference.wav'),{id:job.id});
  assert.equal(record.id,again.id);assert.equal(history.list().length,1);
  jobs.delete(job.id);assert.equal(jobs.list().length,0);assert.equal(history.get(job.id).hasAudio,true);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('v0.1.4 checkpoint can be listened to and resumed with a different device without changing audio or settings',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'social-job-device-'));
 try{
  const jobs=new JobStore(root),job=jobs.create({...data,device:'cpu'},null),dir=jobs.dir(job.id),cp=path.join(dir,'checkpoints');
  fs.mkdirSync(cp);atomicWrite(path.join(cp,'plan.json'),{total:3,sampleRate:48000});
  const file=path.join(cp,'segment-000000.wav');wav(file);
  const previous=fs.readFileSync(file);
  assert.equal(jobs.segment(job.id,0).duration,1);
  assert.equal(jobs.list()[0].audioSeconds,1);
  assert.throws(()=>jobs.segment(job.id,1));assert.throws(()=>jobs.segment(job.id,-1));assert.throws(()=>jobs.segment(job.id,'../'));assert.throws(()=>jobs.segment('../escape',0));
  jobs.setDevice(job.id,'mps');
  const reopened=new JobStore(root).get(job.id);
  assert.deepEqual(reopened.data,{...job.data,device:'mps'});
  assert.deepEqual(fs.readFileSync(file),previous);
  assert.equal(jobs.list()[0].completed,1);assert.equal(jobs.list()[0].device,'mps');
  assert.throws(()=>jobs.setDevice(job.id,'nonsense'));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
