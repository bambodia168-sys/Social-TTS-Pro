"""Local speech worker; stdin JSON, stdout JSON events, no speech API."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import unicodedata

MODELS = {"vox": "openbmb/VoxCPM2", "kokoro": "hexgrad/Kokoro-82M"}
LANGS = {"auto", "km", "en", "zh", "mixed"}
VOICES = {"Natural", "Woman", "Man", "Child", "Senior", "Narrator", "Lead Character", "Supporting Character"}
STYLES = {"News Reader", "Conversational", "Professional", "Educational", "Storytelling", "Documentary", "Announcement"}
EMOTIONS = {"Neutral", "Happy", "Sad", "Serious", "Excited", "Angry", "Whispering"}
TONES = {"Natural", "High Pitch", "Low Pitch"}

def report(kind, **values):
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
    return [s.strip() for s in re.split(r"(?<=[។！？!?])\s*|(?<=\.)\s+|\n+", normalize(text)) if s.strip()]

def validate(data):
    text = normalize(data["text"])
    if not text or len(text) > 100000: raise ValueError("Enter 1–100,000 characters.")
    engine = data["engine"]
    if engine not in MODELS: raise ValueError("Unknown engine.")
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

def install(data):
    from huggingface_hub import HfApi, snapshot_download
    root = Path(data["models"])
    engine = data["engine"]
    target = root / engine
    target.mkdir(parents=True, exist_ok=True)
    repo = MODELS[engine]
    revision = HfApi().model_info(repo).sha
    report("progress", message="Downloading model snapshot " + revision[:10])
    patterns = None if engine == "vox" else ["config.json","kokoro-v1_0.pth","voices/af_heart.pt","voices/am_michael.pt","README.md","LICENSE*"]
    snapshot_download(repo_id=repo, revision=revision, local_dir=target, allow_patterns=patterns)
    report("progress", message="Recording model file integrity")
    manifest = {"revision":revision,"repository":repo,"files":{str(p.relative_to(target).as_posix()):digest(p) for p in files_in(target)}}
    if not manifest["files"]: raise ValueError("No model files downloaded.")
    tmp = target / ".social-model.tmp"
    tmp.write_text(json.dumps(manifest), encoding="utf-8")
    tmp.replace(target / ".social-model.json")
    report("complete", revision=revision)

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

def synthesize(d):
    text = validate(d)
    engine = d["engine"]
    target = verify(d["models"], engine)
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    import numpy as np
    import soundfile as sf
    chunks = segments(text)
    if not chunks: raise ValueError("No speech text.")
    report("progress", message="Loading local model", percent=0)
    if engine == "vox":
        from voxcpm import VoxCPM
        import torch
        model = VoxCPM.from_pretrained(str(target), load_denoiser=False, local_files_only=True, optimize=False, device=d.get("device","cpu"))
        rate = int(model.tts_model.sample_rate)
        def generate(s):
            torch.manual_seed(42)
            return model.generate(text=f"({instruction(d)}){s}", cfg_value=2.0, inference_timesteps=10, normalize=False)
    else:
        import spacy
        if not spacy.util.is_package("en_core_web_sm"):
            raise ValueError("English pronunciation resources are missing. Repair Kokoro in Models while online.")
        from kokoro import KModel, KPipeline
        model = KModel(repo_id=MODELS["kokoro"], config=str(target/"config.json"), model=str(target/"kokoro-v1_0.pth"))
        pipe = KPipeline(lang_code="a", model=model, device="cpu")
        voice = str(target/"voices"/("am_michael.pt" if d["voice"] == "Man" else "af_heart.pt"))
        rate = 24000
        def generate(s):
            return np.concatenate([a.detach().cpu().numpy() for _,_,a in pipe(s, voice=voice, speed=1.0) if a is not None])
    output = Path(d["output"])
    with sf.SoundFile(output, "w", samplerate=rate, channels=1, subtype="PCM_16") as out:
        for i, chunk in enumerate(chunks):
            audio = np.asarray(generate(chunk), dtype=np.float32).reshape(-1)
            if not audio.size or not np.isfinite(audio).all() or float(np.max(np.abs(audio))) < 1e-6:
                raise ValueError("Model returned invalid or silent audio.")
            out.write(np.clip(audio, -.99, .99))
            if i < len(chunks)-1: out.write(np.zeros(int(rate*float(d["pause"])), dtype=np.float32))
            report("progress", message=f"Sentence {i+1} / {len(chunks)}", percent=round((i+1)*100/len(chunks)))
    report("complete", sample_rate=rate)

def main():
    action = sys.argv[1]
    data = json.load(sys.stdin)
    # Events are JSON lines; the host ignores third-party log lines.
    if action == "install":
        install(data)
    elif action == "verify":
        verify(data["models"], data["engine"], True)
        report("complete")
    elif action == "generate":
        synthesize(data)
    else: raise ValueError("Unknown operation.")

if __name__ == "__main__":
    try: main()
    except Exception as exc:
        report("error", message=str(exc))
        sys.exit(1)
