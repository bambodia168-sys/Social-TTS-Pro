import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
import wave
import numpy as np
from runtime.checkpoint import Checkpoint, valid_wav, atomic_audio
from runtime.worker import generate_audio, segments
from runtime.voice import generate_with_reference_cache, vox_kwargs
from test_voice import FakeSF, FakeTorch, FakeModel, BASE, RATE, signal

class FailingModel(FakeModel):
    def generate(self,**kwargs):
        if len(self.calls)==1:raise RuntimeError("simulated interruption")
        return super().generate(**kwargs)

class CheckpointTests(unittest.TestCase):
    def test_restart_skips_completed_segment_and_preserves_anchor(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            data=dict(BASE,output=str(root/"raw.wav"),voiceAnchor=str(root/"anchor.wav"),checkpointDir=str(root/"checkpoints"),quality="Studio")
            chunks=["First sentence.","Second sentence.","Third sentence."]
            failed=FailingModel()
            with patch("runtime.worker.cached_engine",return_value=(failed,RATE)),patch("runtime.worker.report"):
                with self.assertRaisesRegex(RuntimeError,"interruption"):
                    generate_audio(data,"vox",root,"cpu",{},chunks,np,FakeSF,FakeTorch)
            first=root/"checkpoints"/"segment-000000.wav"
            self.assertTrue(valid_wav(first,RATE));first_bytes=first.read_bytes()
            anchor=(root/"anchor.wav").read_bytes()
            model=FakeModel()
            with patch("runtime.worker.cached_engine",return_value=(model,RATE)),patch("runtime.worker.report"):
                generate_audio(data,"vox",root,"cpu",{},chunks,np,FakeSF,FakeTorch)
            self.assertEqual(len(model.calls),2)
            self.assertTrue(all(k["reference_wav_path"]==str(root/"anchor.wav") for k in model.calls))
            self.assertEqual((root/"anchor.wav").read_bytes(),anchor)
            self.assertEqual(first.read_bytes(),first_bytes)
            with wave.open(data["output"],"rb") as f:self.assertEqual(f.getnframes(),int(RATE*(3*1.5+2*.25)))
            # All saved portions can be assembled without further model calls.
            model2=FakeModel()
            with patch("runtime.worker.cached_engine",return_value=(model2,RATE)),patch("runtime.worker.report"):
                generate_audio(data,"vox",root,"cpu",{},chunks,np,FakeSF,FakeTorch)
            self.assertEqual(model2.calls,[])
    def test_signature_rejects_changed_text_or_quality(self):
        with tempfile.TemporaryDirectory() as folder:
            cp=Checkpoint(folder,["a"],RATE,{"quality":"Studio"},"rev")
            cp.save(0,FakeSF,signal())
            self.assertEqual(cp.completed(),1)
            with self.assertRaises(ValueError):Checkpoint(folder,["b"],RATE,{"quality":"Studio"},"rev")
            with self.assertRaises(ValueError):Checkpoint(folder,["a"],RATE,{"quality":"Fast"},"rev")
    def test_partial_file_not_counted(self):
        with tempfile.TemporaryDirectory() as folder:
            cp=Checkpoint(folder,["a","b"],RATE,{},"rev")
            cp.save(0,FakeSF,signal())
            cp.part(1).write_bytes(b"RIFFpartial")
            self.assertEqual(cp.completed(),1)
    def test_long_clause_partition_keeps_unicode_words(self):
        text=("ព័ត៌មានថ្មីៗ និងការអប់រំ " * 35).strip()+"។"
        chunks=segments(text)
        self.assertGreater(len(chunks),1)
        self.assertEqual(" ".join(chunks),text)
    def test_prompt_encoding_cached_without_reducing_quality_steps(self):
        class Tensor:
            def squeeze(self,*a):return self
            def cpu(self):return self
            def numpy(self):return np.ones(100)
        class Core:
            def __init__(self):self.encodes=0;self.calls=[]
            def build_prompt_cache(self,**kwargs):self.encodes+=1;return {"reference":kwargs}
            def generate_with_prompt_cache(self,**kwargs):self.calls.append(kwargs);return Tensor(),None,None
        class Model:
            def __init__(self):self.tts_model=Core()
            def generate(self,**kwargs):raise AssertionError("unexpected fallback")
        model=Model();cache={}
        for s in ["One","Two","Three"]:generate_with_reference_cache(model,vox_kwargs(dict(BASE,quality="Studio"),s,"ref.wav"),cache)
        self.assertEqual(model.tts_model.encodes,1)
        self.assertTrue(all(call["inference_timesteps"]==20 and call["retry_badcase"] for call in model.tts_model.calls))

    def test_completed_checkpoint_assembles_with_no_model_load(self):
        import json
        from runtime.worker import assemble_if_complete, checkpoint_signature
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            (root/".social-model.json").write_text(json.dumps({"revision":"test"}))
            d=dict(BASE,quality="Studio",device="cpu",checkpointDir=str(root/"cp"),output=str(root/"final.wav"),voiceAnchor=str(root/"anchor.wav"))
            chunks=["First.","Second."]
            cp=Checkpoint(d["checkpointDir"],chunks,RATE,checkpoint_signature(d,None),"test")
            atomic_audio(FakeSF,Path(d["voiceAnchor"]),signal(),RATE)
            cp.save(0,FakeSF,signal())
            self.assertFalse(assemble_if_complete(d,root,chunks))
            cp.save(1,FakeSF,signal())
            original=cp.part(0).read_bytes()
            with patch("runtime.worker.cached_engine",side_effect=AssertionError("must not load model")),patch("runtime.worker.report") as report:
                self.assertTrue(assemble_if_complete(dict(d,device="mps"),root,chunks))
                self.assertEqual(report.call_args_list[-1].args,("complete",))
                self.assertEqual(report.call_args_list[-1].kwargs["device"],"saved segments")
            with wave.open(d["output"],"rb") as f:self.assertEqual(f.getnframes(),int(RATE*3.25))
            self.assertEqual(cp.part(0).read_bytes(),original)
            with self.assertRaises(ValueError):assemble_if_complete(dict(d,quality="Fast"),root,chunks)

    def test_telemetry_is_based_on_saved_audio_and_elapsed_time(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            d=dict(BASE,output=str(root/"raw.wav"),quality="Studio")
            with patch("runtime.worker.cached_engine",return_value=(FakeModel(),RATE)),patch("runtime.worker.report") as report:
                generate_audio(d,"vox",root,"cpu",{},["Long first segment.","Second."],np,FakeSF,FakeTorch)
            saved=[c.kwargs for c in report.call_args_list if "renderRate" in c.kwargs]
            self.assertEqual(len(saved),2)
            self.assertEqual(saved[-1]["audioSeconds"],3.0)
            self.assertGreater(saved[-1]["renderRate"],0)
            self.assertEqual(saved[-1]["etaSeconds"],0)
            self.assertEqual(saved[-1]["completed"],2)
