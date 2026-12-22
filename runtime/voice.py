"""Voice conditioning and conservative, model-independent speech signal checks."""
import numpy as np
import re

QUALITY_STEPS = {"Fast": 10, "Studio": 20, "Maximum": 28}
ROLES = {
    "Natural": "one natural adult speaker",
    "Woman": "one adult woman with a stable feminine speaking voice",
    "Man": "one adult man with a stable masculine speaking voice",
    "Child": "one youthful childlike fictional character voice",
    "Senior": "one mature elderly adult speaker",
    "Narrator": "one mature adult narrator with a steady resonant voice",
    "Lead Character": "one adult lead character with a distinct stable voice",
    "Supporting Character": "one adult supporting character with a distinct stable voice",
}


def prepare_audio(samples, rate):
    """Reject objectively defective signals; level active speech, not silence.
    Avoid hard clipping, excessive gain and pitch-changing processing.
    These checks cannot judge pronunciation or the identity of a speaker.
    """
    a = np.asarray(samples, dtype=np.float32).reshape(-1)
    if a.size < int(rate * .12) or not np.isfinite(a).all():
        raise ValueError("Model returned empty, very short or non-finite audio.")
    if np.mean(np.abs(a) >= .999) > .015:
        raise ValueError("Model returned heavily clipped audio.")
    # Remove DC offset before measuring active speech; never introduce pitch shifts.
    a = a - np.float32(np.mean(a, dtype=np.float64))
    peak = float(np.max(np.abs(a)))
    frame = max(1, int(rate * .04))
    if a.size >= frame:
        energy = np.sqrt(np.mean(a[:a.size // frame * frame].reshape(-1, frame)**2, axis=1))
    else:
        energy = np.array([np.sqrt(np.mean(a*a))])
    active = energy[energy >= max(.001, float(energy.max()) * .10)]
    if peak < .005 or not active.size or active.size * frame < rate * .08:
        raise ValueError("Model returned silent or nearly silent audio.")
    rms = float(np.sqrt(np.mean(active**2)))
    # Bounded +/- 8 dB adjustment, conservative peak headroom.
    gain = float(np.clip(.10 / rms, 10**(-8/20), 10**(8/20)))
    a = a * min(gain, .94 / peak)
    # 6 ms smooth junctions eliminate abrupt waveform discontinuities.
    fade = min(a.size // 2, max(1, int(rate * .006)))
    ramp = np.linspace(0, 1, fade, dtype=np.float32)
    a[:fade] *= ramp
    a[-fade:] *= ramp[::-1]
    return a


def reference_clip(audio, rate):
    """Take a stable timbre sample, excluding long leading/trailing silence.
    The reference-only VoxCPM2 API does not require a transcript.
    """
    a = np.asarray(audio, dtype=np.float32)
    width = max(1, int(rate * .04))
    if a.size < width:
        return None
    energy = np.sqrt(np.mean(a[:a.size // width * width].reshape(-1, width)**2, axis=1))
    active = np.flatnonzero(energy >= max(.002, float(energy.max()) * .10))
    if active.size * width < rate * .65:
        return None
    start = max(0, int(active[0] * width - rate * .08))
    end = min(a.size, int((active[-1]+1)*width + rate*.08), start + rate*12)
    if end-start < rate*.65:
        return None
    return a[start:end].copy()


def vox_kwargs(data, sentence, reference=None):
    # Conditioning on a reference is more important than repeating speaker labels.
    labels = [data["style"], data["emotion"]]
    if not reference:
        labels.insert(0, ROLES[data["voice"]])
    if data["tone"] != "Natural":
        labels.append(data["tone"])
    labels.extend(["clear articulation", "natural pronunciation", "steady delivery", "clean studio recording"])
    kwargs = dict(text=f"({', '.join(labels)}){sentence}", cfg_value=2.0,
                  inference_timesteps=QUALITY_STEPS[data.get("quality", "Studio")],
                  normalize=False, retry_badcase=True, max_len=4096)
    if reference:
        kwargs["reference_wav_path"] = str(reference)
    return kwargs


def generate_checked(generate, rate, on_retry=lambda error: None):
    """Retry one bad waveform with the caller's alternate seed; never hide failure."""
    for attempt in range(2):
        try:
            return prepare_audio(generate(attempt), rate)
        except ValueError as error:
            if attempt:
                raise
            on_retry(error)

def generate_with_reference_cache(model, kwargs, cache, reference_key=None):
    """Use the model's public prompt-cache methods when exposed by the pinned runtime.
    Preserve guidance, diffusion steps and retry semantics; fall back to the wrapper
    if the API is not supported. Cache lifetime is bounded to one loaded model/device and one reference.
    """
    reference=kwargs.get("reference_wav_path")
    tts=getattr(model,"tts_model",None)
    if not reference or not callable(getattr(tts,"build_prompt_cache",None)) or not callable(getattr(tts,"generate_with_prompt_cache",None)) or cache.get("disabled"):
        return model.generate(**kwargs)
    try:
        key=reference_key or reference
        if cache.get("reference")!=key:
            cache["features"]=tts.build_prompt_cache(reference_wav_path=reference)
            cache["reference"]=key
        wav,_,_=tts.generate_with_prompt_cache(target_text=re.sub(r"\s+"," ",kwargs["text"]),prompt_cache=cache["features"],cfg_value=kwargs["cfg_value"],inference_timesteps=kwargs["inference_timesteps"],retry_badcase=kwargs["retry_badcase"],max_len=kwargs["max_len"])
        return wav.squeeze(0).cpu().numpy()
    except (TypeError,AttributeError,NotImplementedError):
        cache.clear();cache["disabled"]=True
        return model.generate(**kwargs)
