const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {HistoryStore,waveInfo,isHistoryId}=require('../app/history.cjs');
const {validate}=require('../app/core.cjs');
const base={text:'សួស្តី ព័ត៌មានថ្ងៃនេះ — English 中文',engine:'vox',language:'mixed',voice:'Woman',style:'News Reader',emotion:'Neutral',tone:'Natural',quality:'Studio',consistency:'Locked',speed:1,pause:.25,device:'cpu',format:'wav'};
function wav(file,frames=48000,rate=48000){
 const a=Buffer.alloc(44+frames*2);
 a.write('RIFF',0);a.writeUInt32LE(a.length-8,4);a.write('WAVEfmt ',8);a.writeUInt32LE(16,16);a.writeUInt16LE(1,20);a.writeUInt16LE(1,22);a.writeUInt32LE(rate,24);a.writeUInt32LE(rate*2,28);a.writeUInt16LE(2,32);a.writeUInt16LE(16,34);a.write('data',36);a.writeUInt32LE(frames*2,40);fs.writeFileSync(file,a);
}
function fixture(fn){const root=fs.mkdtempSync(path.join(os.tmpdir(),'social-history-test-'));try{const audio=path.join(root,'generated.wav'),ref=path.join(root,'anchor.wav');wav(audio);wav(ref,12000,24000);return fn(root,new HistoryStore(root),audio,ref);}finally{fs.rmSync(root,{recursive:true,force:true});}}
test('history independently persists completed audio, exact Unicode script, reference, metadata, and settings across restart',()=>fixture((root,store,audio,ref)=>{
 assert.deepEqual(store.list(),[]);
 const first=store.record(base,audio,ref,{source:'studio',device:'mps'});
 const second=store.record({...base,text:'Second script'},audio,null,{source:'queue'});
 assert.ok(isHistoryId(first.id));assert.notEqual(first.id,second.id);
 fs.unlinkSync(audio);fs.unlinkSync(ref);
 const reopened=new HistoryStore(root),items=reopened.list();
 assert.equal(items.length,2);assert.equal(reopened.get(first.id).data.text,base.text.normalize('NFC'));assert.equal(reopened.get(first.id).device,'mps');assert.equal(reopened.get(first.id).duration,1);assert.equal(items.find(x=>x.id===second.id).source,'queue');assert.equal(reopened.get(first.id).hasReference,true);assert.equal(waveInfo(reopened.reference(first.id)).sampleRate,24000);assert.equal(reopened.get(second.id).hasReference,false);assert.throws(()=>reopened.reference(second.id),/unavailable/);
 assert.equal(fs.statSync(reopened.audio(first.id)).size,96044);assert.equal(fs.statSync(reopened.audio(second.id)).size,96044);
}));
test('rename and deletion operate on one record; derived voices survive parent deletion',()=>fixture((root,store,audio,ref)=>{
 const original=store.record(base,audio,ref);
 const derived=store.record({...base,historyVoiceId:original.id,text:'Reuse'},audio,store.reference(original.id));
 store.rename(original.id,'Khmer news 001');assert.equal(new HistoryStore(root).get(original.id).title,'Khmer news 001');
 assert.throws(()=>store.rename(original.id,''));assert.throws(()=>store.rename(original.id,'x'.repeat(121)));
 store.delete(original.id);assert.equal(store.list().length,1);assert.equal(store.get(derived.id).hasReference,true);assert.equal(store.get(derived.id).data.historyVoiceId,undefined);assert.ok(fs.existsSync(audio));assert.ok(fs.existsSync(ref));
}));
test('incomplete audio or reference is rejected without publishing partial history',()=>fixture((root,store,audio,ref)=>{
 fs.writeFileSync(ref,'bad audio');assert.throws(()=>store.record(base,audio,ref));assert.deepEqual(store.list(),[]);
 const bad=path.join(root,'partial.wav');fs.writeFileSync(bad,fs.readFileSync(audio).subarray(0,100));assert.throws(()=>store.record(base,bad));
 assert.deepEqual(store.list(),[]);assert.equal(fs.readdirSync(store.root).length,0);
}));
test('renderer cannot access arbitrary paths through history IDs or filenames',()=>fixture((root,store,audio,ref)=>{
 for(const id of ['../', '/etc/passwd','x','../../generated.wav',null]){assert.throws(()=>store.get(id));assert.throws(()=>store.delete(id));}
 const item=store.record(base,audio,ref);assert.throws(()=>store.file(item.id,'../generated.wav'));
 assert.throws(()=>validate({...base,historyVoiceId:'../unsafe'}),/Invalid history voice/);
 assert.equal(validate({...base,historyVoiceId:item.id}).historyVoiceId,item.id);
 assert.equal(validate({...base,historyVoiceId:item.id,consistency:'Flexible'}).historyVoiceId,undefined);
 assert.equal(validate({...base,historyVoiceId:item.id,voiceReference:'/untrusted'}).voiceReference,undefined);
}));
test('a missing audio file is identified without deleting metadata or its reference',()=>fixture((root,store,audio,ref)=>{
 const item=store.record(base,audio,ref);fs.unlinkSync(store.audio(item.id));
 assert.equal(store.list()[0].hasAudio,false);assert.equal(store.get(item.id).hasReference,true);assert.throws(()=>store.audio(item.id),/missing/);
}));
test('pending or malformed entries do not pollute committed history or destroy valid records',()=>fixture((root,store,audio,ref)=>{
 const good=store.record(base,audio,ref),bad=store.record({...base,text:'bad'},audio);
 fs.writeFileSync(store.file(bad.id,'entry.json'),'{broken');fs.mkdirSync(path.join(store.root,'.pending-crashed'));
 assert.deepEqual(store.list().map(x=>x.id),[good.id]);assert.ok(fs.existsSync(store.dir(bad.id)));assert.ok(fs.existsSync(path.join(store.root,'.pending-crashed')));
}));

test('new recording can retain measured elapsed time without modifying older entries',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'tts-perf-'));
 try{
  // Fixture uses the existing WAV helper in this suite.
  const store=new HistoryStore(root),file=path.join(root,'audio.wav');
  const b=Buffer.alloc(44+96000);b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(48000,24);b.writeUInt32LE(96000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(96000,40);fs.writeFileSync(file,b);
  const settings={text:'test',engine:'vox',language:'en',voice:'Woman',style:'News Reader',emotion:'Neutral',tone:'Natural',quality:'Studio',consistency:'Locked',speed:1,pause:.25,device:'auto',format:'wav'};
  const old=store.record(settings,file);const next=store.record(settings,file,null,{performance:{elapsedSeconds:12.5,resumed:true}});
  assert.equal(store.get(old.id).performance,undefined);assert.deepEqual(store.get(next.id).performance,{elapsedSeconds:12.5,resumed:true});
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('editable segment archive and revision copy keep originals, named voices independent of recording',()=>fixture((root,history,audio,ref)=>{
 const {JobStore}=require('../app/jobs.cjs'),{VoiceLibrary}=require('../app/voices.cjs'),{atomicWrite}=require('../app/core.cjs'),{resolveAudio}=require('../app/audio.cjs');
 const cp=path.join(root,'cp');fs.mkdirSync(cp);
 atomicWrite(path.join(cp,'plan.json'),{signature:'test',total:2,sampleRate:48000,chunks:['First','Second']});
 wav(path.join(cp,'segment-000000.wav'));wav(path.join(cp,'segment-000001.wav'));
 const archived=history.record(base,audio,ref,{checkpoints:cp,initialReference:false});
 assert.equal(archived.segmentCount,2);assert.equal(history.segment(archived.id,1).text,'Second');
 const library=new VoiceLibrary(root),v=library.save(archived,history.reference(archived.id),'Khmer news voice');
 assert.equal(library.list()[0].name,'Khmer news voice');assert.equal(library.rename(v.id,'Anchor 1').name,'Anchor 1');
 const jobs=new JobStore(root),rev=jobs.createRevision(history,archived.id,1,'mps');
 assert.equal(rev.replaceSegment,1);assert.equal(rev.revisionOf,archived.id);assert.equal(rev.hasReference,false);
 assert.ok(fs.existsSync(path.join(jobs.dir(rev.id),'voice-anchor.wav')));
 assert.equal(rev.data.device,'mps');
 const old=fs.readFileSync(history.segment(archived.id,1).file);
 wav(jobs.segment(rev.id,1).file,24000);
 assert.deepEqual(fs.readFileSync(history.segment(archived.id,1).file),old);
 const ctx={history,jobs,voices:library};
 assert.equal(resolveAudio('studio-audio://history-segment/'+archived.id+'/1.wav',ctx),history.segment(archived.id,1).file);
 assert.equal(resolveAudio('studio-audio://voice/'+v.id+'.wav',ctx),library.audio(v.id));
 assert.equal(resolveAudio('studio-audio://voice/../../bad.wav',ctx),null);
 assert.throws(()=>jobs.createRevision(history,archived.id,2,'cpu'));
 history.delete(archived.id);assert.ok(fs.existsSync(library.audio(v.id)));assert.equal(jobs.segment(rev.id,1).duration,.5);
 library.delete(v.id);assert.deepEqual(library.list(),[]);
}));
test('legacy audio stays available and corrupt archives are never published',()=>fixture((root,history,audio,ref)=>{
 const legacy=history.record(base,audio,ref);assert.ok(legacy.hasAudio);assert.throws(()=>history.segmentPlan(legacy.id),/predates/);
 const cp=path.join(root,'cp');fs.mkdirSync(cp);fs.writeFileSync(path.join(cp,'plan.json'),JSON.stringify({signature:'test',total:2,sampleRate:48000,chunks:['a','b']}));
 wav(path.join(cp,'segment-000000.wav'));
 assert.throws(()=>history.record(base,audio,ref,{checkpoints:cp}));
 assert.equal(history.list().length,1);
 assert.equal(validate({...base,pronunciation:'a => b',libraryVoiceId:legacy.id,historyVoiceId:legacy.id,replaceSegment:2,checkpointDir:'/bad'}).libraryVoiceId,legacy.id);
 assert.equal(validate({...base,replaceSegment:2}).replaceSegment,undefined);
}));
