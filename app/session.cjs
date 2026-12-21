'use strict';
const {spawn}=require('node:child_process');
class SpeechSession {
 constructor(command,args,env,onLog=()=>{}){
  this.dead=false;this.pending=null;this.timer=null;this.onLog=onLog;
  this.proc=spawn(command,args,{windowsHide:true,env,stdio:['pipe','pipe','pipe']});
  this.proc.stdout.setEncoding('utf8');this.proc.stderr.setEncoding('utf8');
  let buffer='';
  this.proc.stdout.on('data',chunk=>{buffer+=chunk;let lines=buffer.split(/\r?\n/);buffer=lines.pop();for(const line of lines)this.line(line);});
  this.proc.stderr.on('data',chunk=>onLog(chunk));
  this.proc.on('error',e=>this.fail(e));this.proc.on('close',code=>this.fail(Error('Speech runtime exited: '+code)));
  this.proc.stdin.on('error',e=>this.fail(e));
 }
 line(line){
  let e;try{e=JSON.parse(line);}catch{this.onLog(line);return;}
  const p=this.pending;if(!p){this.onLog(line);return;}
  if(e.kind==='progress'){p.onProgress(e);return;}
  if(e.kind==='error'){this.pending=null;clearTimeout(p.timeout);this.onLog(e.detail||e.message);const error=Error(e.message);error.detail=e.detail;p.reject(error);return;}
  if(e.kind==='complete'){this.pending=null;clearTimeout(p.timeout);p.resolve(e);}
 }
 request(data,onProgress=()=>{}){
  if(this.dead||this.pending)return Promise.reject(Error('Speech runtime is unavailable or busy.'));
  clearTimeout(this.timer);
  return new Promise((resolve,reject)=>{
   const timeout=setTimeout(()=>{this.fail(Error('Speech generation timed out.'));},45*60*1000);
   this.pending={resolve,reject,onProgress,timeout};
   this.proc.stdin.write(JSON.stringify(data)+'\n',e=>{if(e)this.fail(e);});
  });
 }
 idle(ms=300000){clearTimeout(this.timer);this.timer=setTimeout(()=>this.close(),ms);this.timer.unref();}
 fail(error){if(this.dead)return;this.dead=true;clearTimeout(this.timer);if(this.pending){const p=this.pending;this.pending=null;clearTimeout(p.timeout);p.reject(error);}if(this.proc.exitCode===null)this.proc.kill();}
 close(){this.fail(Error('Speech runtime stopped.'));}
}
module.exports={SpeechSession};
