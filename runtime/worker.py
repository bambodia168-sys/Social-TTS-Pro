"""Local speech worker; stdin JSON, stdout JSON events, no speech API."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import unicodedata
import time
import threading
import fnmatch
import platform
import traceback
from importlib.metadata import version

# Keep Windows DLL search handles alive for TorchCodec.
_DLL_HANDLES = []
if sys.platform == "win32":
    directory = os.environ.get("SOCIAL_TTS_FFMPEG_DIR")
    if directory and Path(directory).is_dir():
        _DLL_HANDLES.append(os.add_dll_directory(directory))
_CACHE = {}
_REPORT_LOCK = threading.Lock()

MODELS = {"vox": "openbmb/VoxCPM2", "kokoro": "hexgrad/Kokoro-82M"}
LANGS = {"auto", "km", "en", "zh", "mixed"}
VOICES = {"Natural", "Woman", "Man", "Child", "Senior", "Narrator", "Lead Character", "Supporting Character"}
STYLES = {"News Reader", "Conversational", "Professional", "Educational", "Storytelling", "Documentary", "Announcement"}
EMOTIONS = {"Neutral", "Happy", "Sad", "Serious", "Excited", "Angry", "Whispering"}
TONES = {"Natural", "High Pitch", "Low Pitch"}

def report(kind, **values):
    with _REPORT_LOCK:
        print(json.dumps({"kind": kind, **values}, ensure_ascii=True), flush=True)

def normalize(text):
    return unicodedata.normalize("NFC", text.replace("\r\n", "\n").replace("\r", "\n")).strip()

def languages(text):
    result = set()
    for c in text:
        n = ord(c)
        if 0x1780 <= n <= 0x17ff: result.add("km")
        elif 0x3400 <= n <= 0x9fff or 0x20000 <= n <= 0x323af: result.add("zh")
        elif c.isascii() and c.isalpha(): result.add("en")
    return result

def segments(text):
    # Preserve code switching and Khmer combining marks; split only at sentence/paragraph boundaries.
    sentences=[s.strip() for s in re.split(r"(?<=[។！？!?])\s*|(?<=\.)\s+|\n+", normalize(text)) if s.strip()]
    parts=[]
    for sentence in sentences:
        while len(sentence)>320:
            # Prefer a clause boundary; never cut through a word or Khmer combining sequence.
            boundaries=[m.end() for m in re.finditer(r"[,，;；៖]\s*|\s+",sentence[:320]) if m.end()>=130]
            if not boundaries:break
            cut=boundaries[-1]
            parts.append(sentence[:cut].strip());sentence=sentence[cut:].strip()
        if sentence:parts.append(sentence)
    return parts

def apply_pronunciation(text, rules):
    """Explicit literal pronunciations; no regex, cascades or implicit translation."""
    if not rules: return text
    if not isinstance(rules,str) or len(rules)>6000: raise ValueError("Invalid pronunciation rules.")
    mapping={}
    for line in rules.splitlines():
        if not line.strip():continue
        if line.count("=>")!=1:raise ValueError("Use one pronunciation rule per line: original => spoken")
        source,replacement=map(normalize,line.split("=>"))
        if not source or not replacement or len(source)>80 or len(replacement)>80 or source in mapping:
            raise ValueError("Pronunciation rules must be unique, non-empty and at most 80 characters per side.")
        mapping[source]=replacement
    if len(mapping)>32:raise ValueError("Use at most 32 pronunciation rules.")
    if not mapping:return text
    result=re.sub("|".join(re.escape(k) for k in sorted(mapping,key=len,reverse=True)),lambda m:mapping[m.group()],text)
    if len(result)>100000:raise ValueError("Script is too long after pronunciation substitutions.")
    return result

def validate(data):
    if data.get("quality", "Studio") not in {"Fast", "Studio", "Maximum"} or data.get("consistency", "Locked") not in {"Locked", "Flexible"}:
        raise ValueError("Invalid voice quality or consistency setting.")
    text = normalize(data["text"])
    if not text or len(text) > 100000: raise ValueError("Enter 1–100,000 characters.")
    text=apply_pronunciation(text,data.get("pronunciation"))
    engine = data["engine"]
    if engine not in MODELS: raise ValueError("Unknown engine.")
    if data.get("replaceSegment") is not None and engine!="vox": raise ValueError("Segment regeneration requires VoxCPM2.")
    if data["language"] not in LANGS: raise ValueError("Unknown language.")
    if engine == "kokoro" and (languages(text) - {"en"} or data["language"] not in {"auto", "en"}):
        raise ValueError("Kokoro English cannot synthesize Khmer or Chinese. Choose VoxCPM2.")
    if data["voice"] not in VOICES or data["style"] not in STYLES or data["emotion"] not in EMOTIONS or data["tone"] not in TONES:
        raise ValueError("Invalid voice settings.")
    if engine == "kokoro" and (data["voice"] not in {"Natural","Woman","Man"} or data["emotion"] != "Neutral" or data["tone"] != "Natural"):
        raise ValueError("This voice control requires VoxCPM2.")
    if not 0.65 <= float(data["speed"]) <= 1.5 or not 0 <= float(data["pause"]) <= 2:
        raise ValueError("Invalid timing settings.")
    return text

def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda:f.read(1024*1024), b""): h.update(chunk)
    return h.hexdigest()

def files_in(path):
    return sorted(p for p in path.rglob("*") if p.is_file() and ".cache" not in p.relative_to(path).parts and p.name != ".social-model.json")

def download_progress(completed, current, total, elapsed, transferred, files_done, files_total, waiting=False):
    downloaded = max(0, completed + current)
    if total is not None:
        downloaded = min(downloaded, total)
    speed = max(0, transferred / max(elapsed, 0.001))
    remaining = max(0, total - downloaded) if total is not None else None
    return dict(stage="download", downloadedBytes=downloaded, totalBytes=total,
                remainingBytes=remaining, bytesPerSecond=round(speed) if not waiting else 0,
                etaSeconds=round(remaining/speed) if remaining is not None and speed > 0 and not waiting else None,
                percent=round(100*downloaded/total, 1) if total else None,
                filesDone=files_done, filesTotal=files_total, waiting=waiting)

def install(data):
    from huggingface_hub import HfApi, hf_hub_download
    from tqdm.auto import tqdm
    root = Path(data["models"])
    engine = data["engine"]
    target = root / engine
    target.mkdir(parents=True, exist_ok=True)
    repo = MODELS[engine]
    report("progress", stage="verify", message="Checking any existing model files")
    try:
        verify(root, engine, True)
        report("progress", stage="verify", message="Existing model verified; no download required.")
        report("complete", reused=True)
        return
    except (OSError, ValueError, KeyError): pass
    # Keep the chosen revision across cancelled downloads. Hugging Face local_dir caches
    # incomplete HTTP transfers, and a retry asks for the same immutable revision.
    journal = target / ".cache" / "social-download.json"
    journal.parent.mkdir(parents=True, exist_ok=True)
    report("progress", stage="metadata", message="Fetching model file inventory")
    try:
        revision = json.loads(journal.read_text(encoding="utf-8"))["revision"]
    except (OSError, ValueError, KeyError): revision = None
    info = HfApi().model_info(repo, revision=revision, files_metadata=True)
    revision = info.sha
    if not revision: raise ValueError("Model revision could not be resolved.")
    journal.write_text(json.dumps({"revision":revision}), encoding="utf-8")
    patterns = None if engine == "vox" else ["config.json","kokoro-v1_0.pth","voices/af_heart.pt","voices/am_michael.pt","README.md","LICENSE*"]
    entries = [(f.rfilename, f.size) for f in info.siblings if patterns is None or any(fnmatch.fnmatch(f.rfilename,p) for p in patterns)]
    if not entries: raise ValueError("No model files found.")
    for name, _ in entries:
        if not (target / name).resolve().is_relative_to(target.resolve()):
            raise ValueError("Invalid model path.")
    total = sum(size for _,size in entries) if all(isinstance(size,int) for _,size in entries) else None
    completed = transferred = 0
    start = time.monotonic()
    manifest = {}
    for i,(name,size) in enumerate(entries):
        state={"n":0,"initial":None,"last":time.monotonic(),"sent":0,"transferred":0}
        lock=threading.Lock()
        stop=threading.Event()
        def publish(force=False):
            now=time.monotonic()
            with lock:
                if not force and now-state["sent"] < .35: return
                state["sent"]=now
                waiting=now-state["last"]>=30
                values=download_progress(completed,state["n"],total,now-start,transferred+state["transferred"],i,len(entries),waiting)
            report("progress", message=("Waiting for data · " if waiting else "Downloading · ")+name, file=name, **values)
        class FileProgress(tqdm):
            def __init__(self,*args,**kwargs):
                kwargs["disable"]=False
                super().__init__(*args,**kwargs)
                with lock:
                    state["n"]=max(0,int(self.n))
                    state["initial"]=state["n"]
                publish(True)
            def update(self,n=1):
                result=super().update(n)
                with lock:
                    count=max(0,int(self.n))
                    if count>state["n"]:
                        state["transferred"]+=count-state["n"]
                        state["last"]=time.monotonic()
                    state["n"]=count
                publish()
                return result
        def heartbeat():
            while not stop.wait(2): publish(True)
        publish(True)
        thread=threading.Thread(target=heartbeat,daemon=True);thread.start()
        try:
            local=Path(hf_hub_download(repo_id=repo,filename=name,revision=revision,local_dir=target,tqdm_class=FileProgress))
        finally:
            stop.set();thread.join()
        if local.resolve() != (target/name).resolve(): raise ValueError("Unexpected model path.")
        actual=local.stat().st_size
        if size is not None and actual != size: raise ValueError("Incomplete model file: "+name)
        completed+=actual;transferred+=state["transferred"]
        report("progress",message="Downloaded · "+name,file=name,**download_progress(completed,0,total,time.monotonic()-start,transferred,i+1,len(entries)))
        # Keep hashing in its own truthful stage; no model ready signal yet.
        manifest[name]=None
    report("progress", stage="verify", message="Verifying model integrity")
    for i,name in enumerate(manifest):
        manifest[name]=digest(target/name)
        report("progress",stage="verify",message=f"Verifying file {i+1} / {len(manifest)}",percent=round(100*(i+1)/len(manifest),1))
    record={"revision":revision,"repository":repo,"files":manifest}
    tmp=target/".social-model.tmp"
    tmp.write_text(json.dumps(record),encoding="utf-8")
    tmp.replace(target/".social-model.json")
    journal.unlink(missing_ok=True)
    report("complete",revision=revision)

def verify(root, engine, full=False):
    target = Path(root) / engine
    manifest = json.loads((target / ".social-model.json").read_text(encoding="utf-8"))
    if manifest["repository"] != MODELS[engine] or not manifest["files"]: raise ValueError("Invalid model manifest.")
    for name, expected in manifest["files"].items():
        p = (target / name).resolve()
        if not p.is_relative_to(target.resolve()) or not p.is_file() or (full and digest(p) != expected):
            raise ValueError("Model missing or damaged: " + name)
    return target

def instruction(d):
    return ", ".join([d["voice"], d["style"], d["emotion"], d["tone"], "clear pronunciation, consistent voice"])

def runtime_health(engine):
    import torch
    if not callable(getattr(torch.jit,"script",None)):
        raise RuntimeError("PyTorch JIT script is unavailable. Repair runtime.")
    if version("torch").split("+")[0] != "2.8.0":
        raise RuntimeError("This candidate requires PyTorch 2.8.0. Repair runtime.")
    import numpy
    import soundfile
    if engine == "vox":
        import torchaudio
        import torchcodec
        from voxcpm import VoxCPM
        if version("torchaudio").split("+")[0] != "2.8.0" or version("torchcodec") != "0.7.0":
            raise RuntimeError("Incompatible TorchAudio or TorchCodec. Repair runtime.")
    else:
        import spacy
        from kokoro import KModel, KPipeline
        if not spacy.util.is_package("en_core_web_sm"):
            raise ValueError("English pronunciation resources are missing. Repair Kokoro.")
        # Load actual spaCy resources, not merely package metadata.
        spacy.load("en_core_web_sm")
    health=dict(torch=torch.__version__,python=platform.python_version(),architecture=platform.machine(),
                mps=bool(torch.backends.mps.is_available()),cuda=bool(torch.cuda.is_available()))
    # A small real tensor operation detects accelerator initialization failures
    # before the large model is allocated. This is not an inference benchmark.
    if engine=="vox":
        for device in ("cuda","mps"):
            if not health[device]:continue
            try:
                with torch.inference_mode():
                    x=torch.ones((8,8),device=device,dtype=torch.float32)
                    result=(x@x).sum().item()
                if result!=512:raise RuntimeError("Unexpected device test result")
                health[device+"Probe"]=True
            except Exception as exc:
                health[device+"Probe"]=False
                health[device+"ProbeError"]=(str(exc).splitlines() or [type(exc).__name__])[0][:240]
    return health

def usable_device(device,health):
    return bool(health.get(device)) and health.get(device+"Probe") is not False

def select_device(requested, health, fallback):
    if requested=="auto": return "cuda" if usable_device("cuda",health) else "mps" if usable_device("mps",health) else "cpu"
    if requested=="cpu" or usable_device(requested,health): return requested
    if fallback: return "cpu"
    raise ValueError("Selected compute device is unavailable. Select CPU or enable fallback.")

def device_reason(requested, chosen, health, engine):
    if engine=="kokoro": return "Kokoro uses CPU in this build."
    if requested=="cpu": return "CPU explicitly selected in Studio or recovery."
    if chosen=="cpu":
        failed=[name.upper()+": "+health.get(name+"ProbeError","device test failed") for name in ("cuda","mps") if health.get(name+"Probe") is False and requested in ("auto",name)]
        if failed:return "Accelerator test failed; CPU selected. "+"; ".join(failed)
        return "No usable accelerator detected." if requested=="auto" else f"Requested {requested.upper()} is unavailable; CPU fallback enabled."
    return f"{chosen.upper()} selected" + (" automatically." if requested=="auto" else " explicitly.")

def checkpoint_signature(d,reference):
    signature={k:d.get(k) for k in ("engine","language","voice","style","emotion","tone","quality","consistency","pause","speed")}
    signature["reference"]=digest(reference) if reference else None
    if d.get("pronunciation"):signature["pronunciation"]=d["pronunciation"]
    return signature

def assemble_if_complete(d,target,chunks):
    """Fast path for a render interrupted after all segment commits, before export.
    No model imports or loading are needed; the existing plan signature still binds
    script, weights, output rate and all voice settings.
    """
    if not d.get("checkpointDir") or d.get("replaceSegment") is not None: return False
    if __package__: from .checkpoint import Checkpoint,valid_wav
    else: from checkpoint import Checkpoint,valid_wav
    plan_path=Path(d["checkpointDir"])/"plan.json"
    if not plan_path.is_file():return False
    plan=json.loads(plan_path.read_text(encoding="utf-8"))
    rate=plan.get("sampleRate")
    if not isinstance(rate,int) or not 8000<=rate<=192000:return False
    reference=Path(d["voiceReference"]) if d.get("voiceReference") else None
    anchor=Path(d["voiceAnchor"]) if d.get("voiceAnchor") else None
    revision=json.loads((target/".social-model.json").read_text(encoding="utf-8")).get("revision")
    cp=Checkpoint(d["checkpointDir"],chunks,rate,checkpoint_signature(d,reference),revision)
    if not cp.part(len(chunks)-1).is_file() or cp.completed()!=len(chunks):return False
    if anchor and not valid_wav(anchor,rate):return False
    report("progress",stage="encode",message="All segments saved · assembling without reloading the model",percent=96,completed=len(chunks),sentences=len(chunks),audioSeconds=round(cp.duration(len(chunks)),1))
    cp.assemble(d["output"],float(d["pause"]))
    report("complete",sample_rate=rate,device="saved segments",voiceReference=bool(reference or anchor),voiceAnchor=bool(anchor))
    return True

def cached_engine(engine, target, device):
    revision=json.loads((target/".social-model.json").read_text(encoding="utf-8")).get("revision")
    key=(engine,str(target),revision,device)
    if _CACHE.get("key")==key:
        report("progress",stage="load",message="Reusing loaded speech model")
        return _CACHE["model"],_CACHE["rate"]
    _CACHE.clear()
    report("progress",stage="load",message="Loading local model")
    if engine=="vox":
        from voxcpm import VoxCPM
        model=VoxCPM.from_pretrained(str(target),load_denoiser=False,local_files_only=True,optimize=False,device=device)
        actual=str(getattr(model.tts_model,"device",device)).split(":")[0]
        if actual!=device:raise RuntimeError(f"Requested {device} but model loaded on {actual}; device type mismatch.")
        rate=int(model.tts_model.sample_rate)
    else:
        from kokoro import KModel,KPipeline
        model=KModel(repo_id=MODELS["kokoro"],config=str(target/"config.json"),model=str(target/"kokoro-v1_0.pth"))
        model=KPipeline(lang_code="a",model=model,device="cpu")
        rate=24000
    _CACHE.update(key=key,model=model,rate=rate)
    return model,rate

def synthesize(d):
    text=validate(d)
    engine=d["engine"]
    target=verify(d["models"],engine)
    os.environ["HF_HUB_OFFLINE"]="1"
    os.environ["TRANSFORMERS_OFFLINE"]="1"
    chunks=segments(text)
    if not chunks: raise ValueError("No speech text.")
    if assemble_if_complete(d,target,chunks):return
    import numpy as np
    import soundfile as sf
    import torch
    threads=os.environ.get("SOCIAL_TTS_CPU_THREADS","0")
    if threads.isdecimal() and 1<=int(threads)<=32 and torch.get_num_threads()!=int(threads):
        torch.set_num_threads(int(threads))
    health=_CACHE.get("health")
    if not health or _CACHE.get("health_engine")!=engine:
        report("progress",stage="health",message="Checking speech runtime")
        health=runtime_health(engine)
    requested=d.get("device","auto")
    report("progress",stage="health",message="Runtime imports verified",health=health)
    device=select_device(requested,health,d.get("fallback",True)) if engine=="vox" else "cpu"
    reason=device_reason(requested,device,health,engine)
    if requested=="auto" and device!="cpu" and _CACHE.get("failed_device")==device and d.get("fallback",True):
        reason=f"{device.upper()} failed in this loaded session: "+_CACHE.get("failed_reason","Unknown accelerator error")
        device="cpu"
    report("progress",stage="load",message=f"Preparing {device.upper()} speech model",device=device,deviceReason=reason,requestedDevice=requested,health=health)
    try:
        generate_audio(d,engine,target,device,health,chunks,np,sf,torch)
    except Exception as exc:
        # Do not hide invalid weights, dependency or input failures as GPU fallbacks.
        if device=="cpu" or not d.get("fallback",True) or not re.search(r"mps|cuda|metal|out of memory|backend|not implemented|device type",str(exc),re.I): raise
        _CACHE.clear()
        try:
            if device=="mps": torch.mps.empty_cache()
            if device=="cuda": torch.cuda.empty_cache()
        except Exception:pass
        failure=(str(exc).splitlines() or [type(exc).__name__])[0][:300]
        report("progress",stage="load",message=f"{device.upper()} failed; resuming saved segments on CPU",device="cpu",deviceReason=f"{device.upper()} fallback: {failure}",requestedDevice=requested,health=health)
        generate_audio(d,engine,target,"cpu",health,chunks,np,sf,torch)
        _CACHE["failed_device"]=device
        _CACHE["failed_reason"]=failure

def generate_audio(d,engine,target,device,health,chunks,np,sf,torch):
    loaded_at=time.monotonic()
    previous_model_id=id(_CACHE.get("model"))
    model,rate=cached_engine(engine,target,device)
    report("progress",stage="load",message="Speech model ready",device=device,modelLoadSeconds=round(time.monotonic()-loaded_at,2),warmModel=previous_model_id==id(model),cpuThreads=torch.get_num_threads() if hasattr(torch,"get_num_threads") else None)
    _CACHE.update(health=health,health_engine=engine)
    if __package__:
        from .voice import generate_checked, reference_clip, vox_kwargs, generate_with_reference_cache
        from .checkpoint import Checkpoint,atomic_audio,valid_wav
    else:
        from voice import generate_checked, reference_clip, vox_kwargs, generate_with_reference_cache
        from checkpoint import Checkpoint,atomic_audio,valid_wav
    locked=engine=="vox" and d.get("consistency","Locked")=="Locked"
    reference=Path(d["voiceReference"]) if locked and d.get("voiceReference") else None
    anchor=Path(d["voiceAnchor"]) if locked and d.get("voiceAnchor") else None
    if reference and not reference.is_file():raise ValueError("Saved voice reference is missing.")
    import tempfile
    # Keep only one encoded reference in the warm model session. A content hash
    # allows reuse across independent copies of the same approved voice.
    if _CACHE.get("promptModel") is not model:
        _CACHE.update(promptModel=model,promptCache={})
    cache=_CACHE["promptCache"]
    with tempfile.TemporaryDirectory(prefix="social-voice-") as temp:
        anchor_path=anchor or Path(temp)/"anchor.wav"
        revision=json.loads((target/".social-model.json").read_text(encoding="utf-8")).get("revision") if (target/".social-model.json").exists() else None
        cp=Checkpoint(d.get("checkpointDir") or Path(temp)/"checkpoints",chunks,rate,checkpoint_signature(d,reference),revision)
        completed=cp.completed()
        saved_seconds=cp.duration(completed)
        initial_seconds=saved_seconds
        completed_chars=0
        remaining_chars=sum(map(len,chunks[completed:]))
        start=time.monotonic() # exclude model load and checkpoint scan from actual render rate
        if locked and not reference and valid_wav(anchor_path,rate):reference=anchor_path
        if locked and not reference and completed:
            for i in range(completed):
                clip=reference_clip(cp.read(i,np),rate)
                if clip is not None:
                    atomic_audio(sf,anchor_path,clip,rate);reference=anchor_path;break
        replacement=d.get("replaceSegment")
        if replacement is not None:
            if type(replacement) is not int or not 0<=replacement<len(chunks) or completed!=len(chunks):
                raise ValueError("A segment repair requires all original checkpoints.")
            if locked and reference is None:
                raise ValueError("The original locked voice reference is missing.")
        reference_key=digest(reference) if reference else None
        seed=int(d.get("seedVariant",0))
        if engine=="vox":
            def generate(s,attempt):
                torch.manual_seed(42+attempt*997+seed)
                with torch.inference_mode():
                    return generate_with_reference_cache(model,vox_kwargs(d,s,reference),cache,reference_key)
        else:
            voice=str(target/"voices"/("am_michael.pt" if d["voice"]=="Man" else "af_heart.pt"))
            def generate(s,attempt):
                parts=[a.detach().cpu().numpy() for _,_,a in model(s,voice=voice,speed=1.0) if a is not None]
                return np.concatenate(parts) if parts else np.empty(0,dtype=np.float32)
        if replacement is not None:
            report("progress",stage="synthesis",message=f"Regenerating segment {replacement+1} / {len(chunks)} · {device.upper()}",percent=0,completed=0,sentences=1,device=device)
            audio=generate_checked(lambda attempt:generate(chunks[replacement],attempt),rate,lambda error:report("progress",stage="synthesis",message="Retrying repaired segment: "+str(error),percent=0))
            cp.save(replacement,sf,audio)
            report("progress",stage="encode",message="Reassembling revised recording from saved segments",percent=95,device=device,audioSeconds=round(cp.duration(len(chunks)),1))
            cp.assemble(d["output"],float(d["pause"]))
            report("complete",sample_rate=rate,device=device,health=health,voiceReference=bool(reference),voiceAnchor=bool(anchor and anchor.is_file()))
            return
        if completed:
            report("progress",stage="synthesis",message=f"Resuming from {completed} saved segments.",percent=round(completed*95/len(chunks)),completed=completed,sentences=len(chunks),device=device,audioSeconds=round(saved_seconds,1))
        for i in range(completed,len(chunks)):
            report("progress",stage="synthesis",message=f"Rendering segment {i+1} / {len(chunks)} · {device.upper()}",percent=round(i*95/len(chunks)),completed=i,sentences=len(chunks),device=device)
            def retry(error):
                report("progress",stage="synthesis",message=f"Segment {i+1} / {len(chunks)} · retrying: {error}",percent=round(i*95/len(chunks)),completed=i,sentences=len(chunks),device=device)
            segment_start=time.monotonic()
            try:audio=generate_checked(lambda attempt:generate(chunks[i],attempt),rate,retry)
            except ValueError as exc:raise ValueError(f"Segment {i+1}: {exc}") from exc
            if locked and reference is None:
                clip=reference_clip(audio,rate)
                if clip is not None:
                    atomic_audio(sf,anchor_path,clip,rate);reference=anchor_path;reference_key=digest(reference)
            cp.save(i,sf,audio)
            now=time.monotonic()
            saved_seconds+=len(audio)/rate
            completed_chars+=len(chunks[i])
            elapsed=max(.001,now-start)
            # Estimate from character-weighted throughput of this device/run only.
            remaining_chars-=len(chunks[i])
            report("progress",stage="synthesis",message=f"Saved segment {i+1} / {len(chunks)} · {device.upper()}"+(" · Voice locked" if reference else ""),percent=round((i+1)*95/len(chunks)),completed=i+1,sentences=len(chunks),device=device,audioSeconds=round(saved_seconds,1),renderRate=round((saved_seconds-initial_seconds)/elapsed,3),segmentSeconds=round(now-segment_start,1),etaSeconds=round(elapsed*remaining_chars/max(1,completed_chars)))
        cp.assemble(d["output"],float(d["pause"]))
    report("complete",sample_rate=rate,device=device,health=health,voiceReference=bool(reference),voiceAnchor=bool(anchor and anchor.is_file()))

def execute(action,data):
    if action=="install": install(data)
    elif action=="verify":
        verify(data["models"],data["engine"],True)
        report("complete")
    elif action=="health":
        report("complete",health=runtime_health(data["engine"]))
    elif action=="generate":
        stop=threading.Event()
        def heartbeat():
            while not stop.wait(15):report("heartbeat")
        thread=threading.Thread(target=heartbeat,daemon=True);thread.start()
        try:synthesize(data)
        finally:stop.set();thread.join()
    else: raise ValueError("Unknown operation.")

def main():
    action=sys.argv[1]
    if action=="serve":
        # A single sequential worker process; keep weights warm until the host shuts it down.
        for line in sys.stdin:
            try: execute("generate",json.loads(line))
            except Exception as exc:
                _CACHE.clear()
                report("error",message=str(exc),detail=traceback.format_exc()[-10000:])
    else: execute(action,json.load(sys.stdin))

if __name__=="__main__":
    try: main()
    except Exception as exc:
        report("error",message=str(exc),detail=traceback.format_exc()[-10000:])
        sys.exit(1)
