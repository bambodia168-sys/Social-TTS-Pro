const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {PINS,findShared,workerEnvironment,cleanSettings,concise}=require('../app/runtime.cjs');
const {SpeechSession}=require('../app/session.cjs');
test('Vox runtime versions match the repaired Apple Silicon configuration',()=>{
 assert.deepEqual(PINS.vox,['voxcpm==2.0.3','torch==2.8.0','torchaudio==2.8.0','torchcodec==0.7.0']);
 assert.ok(PINS.kokoro.includes('torch==2.8.0'));
});
test('shared library detection requires all FFmpeg 7 dylibs, sets subprocess env only',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tts-'));
 try{
  fs.writeFileSync(path.join(dir,'libavutil.59.dylib'),'');
  assert.equal(findShared({ffmpegDir:dir},{},'darwin')===dir,false);
  for(const f of ['libavcodec.61.dylib','libavformat.61.dylib'])fs.writeFileSync(path.join(dir,f),'');
  assert.equal(findShared({ffmpegDir:dir},{},'darwin'),dir);
  const original={DYLD_LIBRARY_PATH:'/previous'};
  const env=workerEnvironment({ffmpegDir:dir},true,original,'darwin');
  assert.equal(env.DYLD_LIBRARY_PATH,dir+':/previous');assert.equal(original.DYLD_LIBRARY_PATH,'/previous');assert.equal(env.HF_HUB_OFFLINE,'1');
  assert.equal(workerEnvironment({},false,{HF_HUB_OFFLINE:'1'},'darwin').HF_HUB_OFFLINE,undefined);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('settings validates options and never trusts renderer-provided library paths',()=>{
 const s=cleanSettings({speed:9,pause:.5,device:'auto',engine:'bad',ffmpegDir:'/untrusted',fallback:false});
 assert.equal(s.speed,1);assert.equal(s.pause,.5);assert.equal(s.device,'auto');assert.equal(s.engine,'vox');assert.equal(s.ffmpegDir,'');assert.equal(s.fallback,false);
 assert.match(concise("module 'torch.jit' has no attribute 'script'"),/Repair runtime/);
 assert.match(concise('Could not load libtorchcodec'),/FFmpeg/);
});
test('persistent session reuses one child, reports progress, and handles failed requests',async()=>{
 const script="const r=require('node:readline').createInterface({input:process.stdin});r.on('line',l=>{let d=JSON.parse(l);console.log(JSON.stringify({kind:'progress',percent:30}));console.log(JSON.stringify(d.fail?{kind:'error',message:'fixture fail'}:{kind:'complete',pid:process.pid}));})";
 const session=new SpeechSession(process.execPath,['-e',script],process.env);
 try{let progress=0;const one=await session.request({},e=>progress=e.percent);const two=await session.request({});assert.equal(one.pid,two.pid);assert.equal(progress,30);
 await assert.rejects(session.request({fail:true}),/fixture fail/);}
 finally{session.close();}
});
test('session cancel rejects pending work',async()=>{
 const session=new SpeechSession(process.execPath,['-e',"process.stdin.resume()"],process.env);
 const work=session.request({});session.close();await assert.rejects(work,/stopped/);
});

test('voice quality and consistency defaults are validated and persist',()=>{assert.equal(cleanSettings({}).quality,'Studio');assert.equal(cleanSettings({}).consistency,'Locked');assert.equal(cleanSettings({quality:'Maximum'}).quality,'Maximum');assert.equal(cleanSettings({consistency:'Flexible'}).consistency,'Flexible');assert.equal(cleanSettings({quality:'bad'}).quality,'Studio');});
test('long-running worker request has no total timeout and accepts heartbeats',async()=>{
 const session=new SpeechSession(process.execPath,['-e',"const r=require('node:readline').createInterface({input:process.stdin});r.on('line',()=>{console.log(JSON.stringify({kind:'heartbeat'}));setTimeout(()=>console.log(JSON.stringify({kind:'complete'})),20);})"],process.env);
 try{let beat=0;const pending=session.request({},e=>{if(e.kind==='heartbeat')beat++;});assert.equal(Object.hasOwn(session.pending,'timeout'),false);await pending;assert.equal(beat,1);}
 finally{session.close();}
});
test('new defaults prefer acceleration, theme and background persist without lowering quality',()=>{
 const s=cleanSettings({theme:'light',background:false});
 assert.equal(s.device,'auto');assert.equal(s.quality,'Studio');assert.equal(s.theme,'light');assert.equal(s.background,false);
 assert.equal(cleanSettings({device:'cpu'}).device,'cpu');
});
test('Apple MPS operator fallback is configured before Python import and honors user opt-out',()=>{
 const original={PYTORCH_ENABLE_MPS_FALLBACK:'0'};
 assert.equal(workerEnvironment({fallback:true},true,original,'darwin').PYTORCH_ENABLE_MPS_FALLBACK,'1');
 assert.equal(workerEnvironment({fallback:false},true,original,'darwin').PYTORCH_ENABLE_MPS_FALLBACK,'0');
 assert.equal(original.PYTORCH_ENABLE_MPS_FALLBACK,'0');
 assert.equal(workerEnvironment({},true,{},'win32').PYTORCH_ENABLE_MPS_FALLBACK,undefined);
});

test('bounded CPU thread setting remains opt-in and reaches worker environment',()=>{
 const {cleanSettings,workerEnvironment}=require('../app/runtime.cjs');
 assert.equal(cleanSettings({}).cpuThreads,0);
 assert.equal(cleanSettings({cpuThreads:8}).cpuThreads,8);
 assert.equal(cleanSettings({cpuThreads:1000}).cpuThreads,0);
 assert.equal(workerEnvironment({cpuThreads:8},true,{},'darwin').SOCIAL_TTS_CPU_THREADS,'8');
});
