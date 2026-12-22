'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {resolveAudio,byteRange,audioResponse,audioInfo,audioBuffer,FALLBACK_LIMIT}=require('../app/audio.cjs');
function fixture(seconds=188){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'tts audio Unicode សួស្តី ')),file=path.join(root,'recording សួស្តី.wav'),rate=48000,n=rate*seconds*2;
 const b=Buffer.alloc(56+n);b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('LIST',36);b.writeUInt32LE(4,40);b.write('INFO',44);b.write('data',48);b.writeUInt32LE(n,52);
 for(let i=56;i<b.length;i+=2)b.writeInt16LE(i%8===0?12000:-12000,i);
 fs.writeFileSync(file,b);return {root,file,b};
}
const req=(range,method='GET')=>new Request('studio-audio://preview/audio.wav',{method,headers:range?{Range:range}:{}});
test('single, open-ended, suffix, invalid and out-of-bounds byte ranges',()=>{
 assert.deepEqual(byteRange(null,100),{start:0,end:99,partial:false});
 assert.deepEqual(byteRange('bytes=12-',100),{start:12,end:99,partial:true});
 assert.deepEqual(byteRange('bytes=-12',100),{start:88,end:99,partial:true});
 assert.deepEqual(byteRange('bytes=10-120',100),{start:10,end:99,partial:true});
 for(const r of ['bytes=-0','bytes=100-','bytes=5-2','bytes=0-5,8-10','bytes=-','foo=0-100','bytes=9007199254740992-'])assert.equal(byteRange(r,100),null,r);
});
test('WAV streaming returns exact bytes and 206 metadata for long recording seeks',async()=>{
 const {root,file,b}=fixture();
 try{
  let r=await audioResponse(req('bytes=0-55'),file);assert.equal(r.status,206);assert.equal(r.headers.get('content-type'),'audio/wav');assert.equal(r.headers.get('content-range'),'bytes 0-55/'+b.length);assert.equal(r.headers.get('content-length'),'56');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()),b.subarray(0,56));
  const offset=56+74*48000*2;r=await audioResponse(req('bytes='+offset+'-'+(offset+4095)),file);assert.equal(r.status,206);assert.deepEqual(Buffer.from(await r.arrayBuffer()),b.subarray(offset,offset+4096));
  r=await audioResponse(req('bytes=-64'),file);assert.deepEqual(Buffer.from(await r.arrayBuffer()),b.subarray(-64));
  r=await audioResponse(req('bytes='+b.length+'-'),file);assert.equal(r.status,416);assert.equal(r.headers.get('content-range'),'bytes */'+b.length);
  r=await audioResponse(req(null,'HEAD'),file);assert.equal(r.status,200);assert.equal(r.headers.get('content-length'),String(b.length));assert.equal(r.body,null);
  r=await audioResponse(req(),file);assert.equal(r.status,200);assert.equal(r.headers.get('accept-ranges'),'bytes');assert.deepEqual(Buffer.from(await r.arrayBuffer()),b);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('metadata and actual waveform handle FFmpeg style chunks; memory fallback is byte-exact',async()=>{
 const {root,file,b}=fixture();
 try{
  const info=await audioInfo(file);assert.equal(info.duration,188);assert.equal(info.sampleRate,48000);assert.equal(info.peaks.length,96);assert.ok(info.peaks.every(p=>p>0&&p<1));assert.equal(info.bufferFallback,true);
  assert.deepEqual(Buffer.from(await audioBuffer(file)),b);
  const huge=path.join(root,'large.wav');fs.closeSync(fs.openSync(huge,'w'));fs.truncateSync(huge,FALLBACK_LIMIT+1);
  await assert.rejects(audioBuffer(huge),/too large/);
  const broken=path.join(root,'broken.wav');fs.writeFileSync(broken,b.subarray(0,55));await assert.rejects(audioInfo(broken),/Invalid|Incomplete/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('media route is scoped to app managed preview, history and saved segment URLs',()=>{
 const id='12345678-1234-4234-9234-123456789012';const context={preview:'/preview.wav',history:{audio:v=>v},jobs:{segment:(v,n)=>({file:v+'/'+n})}};
 assert.equal(resolveAudio('studio-audio://preview/audio.wav?t=123',context),'/preview.wav');
 assert.equal(resolveAudio('studio-audio://history/'+id+'.wav',context),id);
 assert.equal(resolveAudio('studio-audio://segment/'+id+'/4.wav',context),id+'/4');
 for(const url of ['file:///secret.wav','https://history/'+id+'.wav','studio-audio://history/../secret.wav','studio-audio://preview/private.wav','studio-audio://segment/'+id+'/../4.wav','studio-audio://history/%2Fsecret.wav','studio-audio://user@preview/audio.wav'])assert.equal(resolveAudio(url,context),null,url);
});
