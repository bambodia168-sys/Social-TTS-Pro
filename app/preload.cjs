const {contextBridge,ipcRenderer}=require('electron');
const api={};
for(const name of ['voiceLibraryList','voiceLibrarySave','voiceLibraryRename','voiceLibraryDelete','historySegment','regenerateSegment','audioInfo','audioBuffer','openAudio','previewInfo','latestPreview','status','setTheme','pendingJobs','jobSegment','discardJob','resumeJob','historyList','historyGet','historyRename','historyDelete','historyRestore','historyExport','voiceProfiles','saveVoice','resetVoice','info','settings','saveSettings','chooseFfmpeg','openData','logs','loadQueue','saveQueue','check','repair','removeModel','install','verify','cancel','generate','batch','export','import','save','load']) api[name]=(...args)=>ipcRenderer.invoke('studio:'+name,...args);
api.progress=fn=>{const listener=(_,event)=>fn(event);ipcRenderer.on('studio:progress',listener);return ()=>ipcRenderer.removeListener('studio:progress',listener);};
contextBridge.exposeInMainWorld('studio',api);

