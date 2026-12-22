import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import numpy as np
from runtime.worker import generate_audio, checkpoint_signature, apply_pronunciation, assemble_if_complete
from runtime.checkpoint import Checkpoint, atomic_audio, valid_wav
from runtime.voice import prepare_audio, generate_with_reference_cache, vox_kwargs
from test_voice import FakeSF, FakeTorch, FakeModel, BASE, RATE, signal

class RepairTests(unittest.TestCase):
    def test_single_segment_repair_keeps_other_pcm_and_reference(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            chunks=["First.", "Second.", "Third."]
            data=dict(BASE,quality="Studio",checkpointDir=str(root/"cp"),output=str(root/"out.wav"),
                      voiceAnchor=str(root/"anchor.wav"))
            model=FakeModel()
            with patch("runtime.worker.cached_engine",return_value=(model,RATE)),patch("runtime.worker.report"):
                generate_audio(data,"vox",root,"cpu",{},chunks,np,FakeSF,FakeTorch)
            cp=Checkpoint(data["checkpointDir"],chunks,RATE,checkpoint_signature(data,None),None)
            orig=[cp.part(i).read_bytes() for i in range(3)]
            anchor=(root/"anchor.wav").read_bytes()
            class NewModel(FakeModel):
                def generate(self,**kwargs):
                    super().generate(**kwargs)
                    return signal(2.0)
            repaired=NewModel()
            with patch("runtime.worker.cached_engine",return_value=(repaired,RATE)),patch("runtime.worker.report"):
                generate_audio(dict(data,replaceSegment=1,seedVariant=350),"vox",root,"cpu",{},chunks,np,FakeSF,FakeTorch)
            self.assertEqual(len(repaired.calls),1)
            self.assertTrue(repaired.calls[0]["text"].endswith("Second."))
            self.assertEqual(repaired.calls[0]["inference_timesteps"],20)
            self.assertEqual(repaired.calls[0]["reference_wav_path"],str(root/"anchor.wav"))
            self.assertEqual(cp.part(0).read_bytes(),orig[0])
            self.assertNotEqual(cp.part(1).read_bytes(),orig[1])
            self.assertEqual(cp.part(2).read_bytes(),orig[2])
            self.assertEqual((root/"anchor.wav").read_bytes(),anchor)
            self.assertTrue(valid_wav(data["output"],RATE))
            self.assertEqual(json.loads((root/"cp"/"plan.json").read_text())["chunks"],chunks)
    def test_repair_does_not_use_assemble_only_fast_path(self):
        self.assertFalse(assemble_if_complete({"checkpointDir":"unused","replaceSegment":0},Path("unused"),["one"]))
    def test_legacy_plan_upgraded_without_invalidating_signature(self):
        with tempfile.TemporaryDirectory() as folder:
            cp=Checkpoint(folder,["one"],RATE,{},"revision")
            p=Path(folder)/"plan.json"
            data=json.loads(p.read_text());data.pop("chunks");p.write_text(json.dumps(data))
            cp.save(0,FakeSF,signal())
            Checkpoint(folder,["one"],RATE,{},"revision")
            self.assertEqual(json.loads(p.read_text())["signature"],data["signature"])
            self.assertEqual(json.loads(p.read_text())["chunks"],["one"])
            self.assertTrue(valid_wav(cp.part(0),RATE))
            cp.part(0).write_bytes(cp.part(0).read_bytes()[:-2])
            self.assertFalse(valid_wav(cp.part(0),RATE))
    def test_pronunciation_is_literal_single_pass_and_longest_match(self):
        self.assertEqual(apply_pronunciation("App NoDrug + App.", "App NoDrug => អេប\nApp => Application\nអេប => other"),"អេប + Application.")
        for bad in ["=> x","a =>","a => b\na => c","a => b => c"]:
            with self.assertRaises(ValueError):apply_pronunciation("a",bad)
    def test_dc_offset_removed_without_changing_length(self):
        a=signal()+.08
        result=prepare_audio(a,RATE)
        self.assertEqual(len(result),len(a))
        self.assertLess(abs(float(result.mean())),.001)
        with self.assertRaises(ValueError):prepare_audio(np.full(RATE,.08),RATE)
    def test_cross_copy_reference_cache_is_content_keyed(self):
        class Tensor:
            def squeeze(self,*a):return self
            def cpu(self):return self
            def numpy(self):return signal()
        class Core:
            def __init__(self):self.n=0;self.calls=[]
            def build_prompt_cache(self,**kw):self.n+=1;return kw
            def generate_with_prompt_cache(self,**kw):self.calls.append(kw);return Tensor(),None,None
        class Model:
            tts_model=Core()
        model=Model();cache={}
        for path,key in [('one.wav','same'),('copy.wav','same'),('new.wav','different')]:
            generate_with_reference_cache(model,vox_kwargs(BASE,'test',path),cache,key)
        self.assertEqual(model.tts_model.n,2)
        self.assertTrue(all(c['inference_timesteps']==20 for c in model.tts_model.calls))
