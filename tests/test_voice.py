import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import wave
import numpy as np
from runtime.voice import prepare_audio, reference_clip, vox_kwargs, generate_checked
from runtime.worker import generate_audio, validate

RATE=16000
def signal(seconds=1.5, amplitude=.1):
    t=np.arange(int(seconds*RATE))/RATE
    return (amplitude*np.sin(2*np.pi*180*t)).astype(np.float32)

BASE=dict(text="ព័ត៌មានថ្ងៃនេះ។ សូមស្វាគមន៍។",engine="vox",language="km",voice="Woman",
          style="News Reader",emotion="Neutral",tone="Natural",speed=1,pause=.25)

class FakeTorch:
    @staticmethod
    def manual_seed(seed): pass
    @staticmethod
    def inference_mode():
        from contextlib import nullcontext
        return nullcontext()

class FakeSF:
    class SoundFile:
        def __init__(self,path,mode="w",**kwargs):self.handle=wave.open(str(path),"wb");self.handle.setparams((1,2,kwargs["samplerate"],0,"NONE","not compressed"))
        def __enter__(self):return self
        def __exit__(self,*args):self.handle.close()
        def write(self,a):self.handle.writeframes((a*32767).astype("<i2").tobytes())
    @staticmethod
    def write(path,data,rate,subtype):
        with FakeSF.SoundFile(path,samplerate=rate) as out:out.write(data)

class FakeModel:
    def __init__(self):self.calls=[]
    def generate(self,**kwargs):
        self.calls.append(kwargs)
        if kwargs.get("reference_wav_path"):
            assert Path(kwargs["reference_wav_path"]).is_file()
        return signal()

class VoiceTests(unittest.TestCase):
    def test_signal_checks_and_retry(self):
        for bad in [np.zeros(RATE), np.full(RATE,np.nan), np.ones(RATE), np.zeros(0)]:
            with self.assertRaises(ValueError):prepare_audio(bad,RATE)
        calls=[];retries=[]
        def gen(attempt):
            calls.append(attempt)
            return np.zeros(RATE) if attempt==0 else signal()
        result=generate_checked(gen,RATE,retries.append)
        self.assertEqual(calls,[0,1]);self.assertEqual(len(retries),1)
        self.assertEqual(len(result),int(RATE*1.5))
        with self.assertRaises(ValueError):generate_checked(lambda _:np.zeros(RATE),RATE)
    def test_leveling_reduces_active_rms_difference_without_clipping(self):
        quiet=signal(amplitude=.045);loud=signal(amplitude=.30)
        a=prepare_audio(quiet,RATE);b=prepare_audio(loud,RATE)
        rms=lambda x:float(np.sqrt(np.mean(x*x)))
        self.assertLess(abs(20*np.log10(rms(b)/rms(a))),abs(20*np.log10(rms(loud)/rms(quiet))))
        self.assertLessEqual(float(np.max(np.abs(prepare_audio(signal(amplitude=.995),RATE)))),.941)
        self.assertEqual(a[0],0);self.assertEqual(a[-1],0)
    def test_reference_bounded_and_silent_regions_removed(self):
        a=np.r_[np.zeros(RATE),signal(15),np.zeros(RATE)]
        clip=reference_clip(a,RATE)
        self.assertIsNotNone(clip);self.assertLessEqual(len(clip),12*RATE)
        self.assertIsNone(reference_clip(np.zeros(2*RATE),RATE))
        self.assertIsNone(reference_clip(signal(.2),RATE))
    def test_quality_and_anchored_prompt(self):
        for quality,steps in [("Fast",10),("Studio",20),("Maximum",28)]:
            kw=vox_kwargs(dict(BASE,quality=quality),"សួស្តី")
            self.assertEqual(kw["inference_timesteps"],steps)
            self.assertIn("adult woman",kw["text"])
            self.assertTrue(kw["retry_badcase"])
        kw=vox_kwargs(BASE,"中文 English","voice.wav")
        self.assertNotIn("adult woman",kw["text"]);self.assertEqual(kw["reference_wav_path"],"voice.wav")
        self.assertTrue(kw["text"].endswith("中文 English"))
        self.assertEqual(validate(BASE),BASE["text"])
        with self.assertRaises(ValueError):validate(dict(BASE,quality="Invalid"))
    def render(self,folder,**controls):
        model=FakeModel();anchor=Path(folder)/"anchor.wav"
        data=dict(BASE,output=str(Path(folder)/"out.wav"),voiceAnchor=str(anchor),**controls)
        with patch("runtime.worker.cached_engine",return_value=(model,RATE)),patch("runtime.worker.report"):
            generate_audio(data,"vox",Path(folder),"cpu",{},["First.","Second.","Third."],np,FakeSF,FakeTorch)
        return model,anchor
    def test_one_fixed_anchor_for_all_later_sentences(self):
        with tempfile.TemporaryDirectory() as folder:
            model,anchor=self.render(folder)
            self.assertTrue(anchor.is_file())
            self.assertNotIn("reference_wav_path",model.calls[0])
            self.assertEqual([c.get("reference_wav_path") for c in model.calls[1:]],[str(anchor),str(anchor)])
            with wave.open(str(Path(folder)/"out.wav"),"rb") as f:
                self.assertEqual(f.getnframes(),int(RATE*(3*1.5+2*.25)))
    def test_saved_profile_used_from_first_sentence(self):
        with tempfile.TemporaryDirectory() as folder:
            saved=Path(folder)/"saved.wav";FakeSF.write(saved,signal(),RATE,"PCM_16")
            original=saved.read_bytes()
            model,anchor=self.render(folder,voiceReference=str(saved))
            self.assertEqual([c.get("reference_wav_path") for c in model.calls],[str(saved)]*3)
            self.assertFalse(anchor.exists());self.assertEqual(saved.read_bytes(),original)
    def test_flexible_does_not_reuse_reference(self):
        with tempfile.TemporaryDirectory() as folder:
            model,anchor=self.render(folder,consistency="Flexible")
            self.assertFalse(anchor.exists())
            self.assertTrue(all("reference_wav_path" not in c for c in model.calls))

if __name__=="__main__":unittest.main()
