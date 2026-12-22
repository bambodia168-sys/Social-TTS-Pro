'use strict';
const fs=require('node:fs'), path=require('node:path');
const ENGINES=['vox','kokoro'];
const PINS={vox:['voxcpm==2.0.3','torch==2.8.0','torchaudio==2.8.0','torchcodec==0.7.0'],kokoro:['kokoro==0.9.4','torch==2.8.0','misaki[en]']};
function libraries(dir,platform=process.platform) {
 if(!dir || !path.isAbsolute(dir))return false;
 const names=platform==='darwin'?['libavutil.59.dylib','libavcodec.61.dylib','libavformat.61.dylib']:platform==='win32'?['avutil-59.dll','avcodec-61.dll','avformat-61.dll']:['libavutil.so.59','libavcodec.so.61','libavformat.so.61'];
 return names.every(name=>fs.existsSync(path.join(dir,name)));
}
function findShared(config={},env=process.env,platform=process.platform) {
 const dirs=[config.ffmpegDir,env.SOCIAL_TTS_FFMPEG_DIR,
  ...(platform==='darwin'?['/opt/homebrew/opt/ffmpeg@7/lib','/usr/local/opt/ffmpeg@7/lib','/opt/homebrew/lib','/usr/local/lib']:[]),
  ...(platform==='win32'?(env.PATH||env.Path||'').split(';'):[])];
 return dirs.find(dir=>libraries(dir,platform))||'';
}
function workerEnvironment(config={},offline=true,env=process.env,platform=process.platform){
 const result={...env,PYTHONUTF8:'1',PYTHONUNBUFFERED:'1',HF_HUB_DISABLE_XET:'1',SOCIAL_TTS_CPU_THREADS:String(config.cpuThreads||0)};
 // Enable PyTorch's per-operator fallback before importing Torch. This may retain
 // GPU acceleration for supported operations instead of restarting the entire job.
 if(platform==='darwin')result.PYTORCH_ENABLE_MPS_FALLBACK=config.fallback===false?'0':'1';
 if(offline)Object.assign(result,{HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',HF_DATASETS_OFFLINE:'1'});
 else for(const k of ['HF_HUB_OFFLINE','TRANSFORMERS_OFFLINE','HF_DATASETS_OFFLINE'])delete result[k];
 const dir=findShared(config,env,platform);
 if(dir){
  result.SOCIAL_TTS_FFMPEG_DIR=dir;
  const key=platform==='darwin'?'DYLD_LIBRARY_PATH':platform==='win32'?'PATH':'LD_LIBRARY_PATH';
  const sep=platform==='win32'?';':':';
  result[key]=[dir,result[key]||result.Path].filter(Boolean).join(sep);
 }
 return result;
}
function findPython(env=process.env,platform=process.platform){
 if(env.SOCIAL_TTS_PYTHON)return {command:env.SOCIAL_TTS_PYTHON,args:[]};
 if(platform==='win32')return {command:'py',args:['-3.11']};
 const known=platform==='darwin'?['/opt/homebrew/bin/python3.11','/usr/local/bin/python3.11','/Library/Frameworks/Python.framework/Versions/3.11/bin/python3.11']:[];
 return {command:known.find(p=>fs.existsSync(p))||'python3.11',args:[]};
}
const VOICES=['Natural','Woman','Man','Child','Senior','Narrator','Lead Character','Supporting Character'];
const DEFAULTS={engine:'vox',language:'auto',voice:'Natural',quality:'Studio',consistency:'Locked',style:'News Reader',emotion:'Neutral',tone:'Natural',speed:1,pause:.25,device:'auto',format:'wav',theme:'dark',background:true,fallback:true,keepWarm:true,cpuThreads:0,ffmpegDir:''};
function cleanSettings(value={},prev=DEFAULTS){
 const out={...DEFAULTS,...prev};
 const choices={engine:ENGINES,language:['auto','mixed','km','en','zh'],voice:VOICES,quality:['Fast','Studio','Maximum'],consistency:['Locked','Flexible'],style:['News Reader','Conversational','Professional','Educational','Storytelling','Documentary','Announcement'],emotion:['Neutral','Happy','Sad','Serious','Excited','Angry','Whispering'],tone:['Natural','High Pitch','Low Pitch'],device:['auto','cpu','cuda','mps'],format:['wav','mp3'],theme:['dark','light']};
 for(const [key,allowed] of Object.entries(choices))if(allowed.includes(value[key]))out[key]=value[key];
 for(const [key,min,max] of [['speed',.65,1.5],['pause',0,2]])if(Number.isFinite(value[key])&&value[key]>=min&&value[key]<=max)out[key]=value[key];
 if(Number.isInteger(value.cpuThreads)&&value.cpuThreads>=0&&value.cpuThreads<=32)out.cpuThreads=value.cpuThreads;
 for(const k of ['fallback','keepWarm','background'])if(typeof value[k]==='boolean')out[k]=value[k];
 return out; // shared library path is assigned only via native folder selection
}
function concise(error){const text=String(error||'Operation failed.');if(/torch\.jit|JIT script/i.test(text))return 'Incompatible PyTorch runtime. Use Repair runtime in Models.';if(/libtorchcodec|libavutil|FFmpeg shared/i.test(text))return 'TorchCodec cannot load FFmpeg shared libraries. Configure FFmpeg 7 in Settings, then check runtime.';return text.split(/\r?\n/).find(l=>l.trim())?.slice(0,230)||'Operation failed. Check diagnostics.';}
module.exports={VOICES,ENGINES,PINS,DEFAULTS,libraries,findShared,workerEnvironment,findPython,cleanSettings,concise};
