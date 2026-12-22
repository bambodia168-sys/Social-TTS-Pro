const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {validate,atomicWrite,run}=require('../app/core.cjs');
const base={text:'សួស្តី English 中文',engine:'vox',language:'mixed',speed:1,pause:.25};
test('accept mixed Unicode and preserve script',()=>assert.equal(validate(base).text,base.text.normalize('NFC')));
test('reject unsupported language in fast engine',()=>assert.throws(()=>validate({...base,engine:'kokoro'})));
test('reject empty and invalid timing',()=>{assert.throws(()=>validate({...base,text:' '}));assert.throws(()=>validate({...base,speed:Infinity}));});
test('draft round-trip UTF-8',()=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'tts-'));try{const f=path.join(d,'draft.json');atomicWrite(f,base);assert.deepEqual(JSON.parse(fs.readFileSync(f,'utf8')),base);}finally{fs.rmSync(d,{recursive:true,force:true});}});
test('worker process handles JSON lines and failures',async()=>{const lines=[];await run(process.execPath,['-e','console.log(JSON.stringify({kind:"complete"}))'],{onLine:l=>lines.push(JSON.parse(l))});assert.equal(lines[0].kind,'complete');await assert.rejects(run(process.execPath,['-e','process.exit(2)']));});


test('old drafts default to locked Studio quality; reject unsafe profiles and ignore renderer paths',()=>{const d=validate({...base,voiceReference:'/untrusted',voiceAnchor:'/untrusted'});assert.equal(d.quality,'Studio');assert.equal(d.consistency,'Locked');assert.equal(d.voiceReference,undefined);assert.equal(d.voiceAnchor,undefined);assert.throws(()=>validate({...base,voice:'../../escape'}));assert.throws(()=>validate({...base,quality:'unbounded'}));});
