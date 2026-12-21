import io,json,sys,tempfile,types,unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch
from runtime.worker import download_progress,select_device,install,verify
class ProgressTests(unittest.TestCase):
    def test_bytes_and_waiting(self):
        p=download_progress(100,50,300,10,100,1,2)
        self.assertEqual((p["downloadedBytes"],p["remainingBytes"],p["percent"],p["bytesPerSecond"],p["etaSeconds"]),(150,150,50.0,10,15))
        self.assertIsNone(download_progress(0,0,None,30,0,0,1,True)["percent"])
        self.assertEqual(download_progress(0,0,100,30,0,0,1,True)["bytesPerSecond"],0)
    def test_device_fallback(self):
        health={"cuda":False,"mps":True}
        self.assertEqual(select_device("auto",health,True),"mps")
        self.assertEqual(select_device("cuda",health,True),"cpu")
        with self.assertRaises(ValueError):select_device("cuda",health,False)
    def test_install_reports_bytes_hashes_and_reuses_model(self):
        hub=types.ModuleType("huggingface_hub")
        tqdm=types.ModuleType("tqdm")
        auto=types.ModuleType("tqdm.auto")
        class Tqdm:
            def __init__(self,*args,**kwargs):self.n=kwargs.get("initial",0)
            def update(self,n=1):self.n+=n
        auto.tqdm=Tqdm
        seen=[]
        class API:
            def model_info(self,*a,**k):
                seen.append(k)
                return types.SimpleNamespace(sha="fixture",siblings=[types.SimpleNamespace(rfilename="config.json",size=4),types.SimpleNamespace(rfilename="weight.bin",size=6)])
        hub.HfApi=API
        def download(repo_id,filename,revision,local_dir,tqdm_class):
            count=4 if filename=="config.json" else 6
            bar=tqdm_class(total=count);bar.update(count)
            dest=Path(local_dir)/filename;dest.write_bytes(b"x"*count);return str(dest)
        hub.hf_hub_download=download
        with tempfile.TemporaryDirectory() as root,patch.dict(sys.modules,{"huggingface_hub":hub,"tqdm":tqdm,"tqdm.auto":auto}):
            output=io.StringIO()
            with redirect_stdout(output):install(dict(models=root,engine="vox"))
            lines=[json.loads(s) for s in output.getvalue().splitlines()]
            self.assertTrue(any(e.get("downloadedBytes")==10 and e.get("percent")==100 for e in lines))
            self.assertEqual(lines[-1]["kind"],"complete")
            self.assertTrue(verify(root,"vox",True).is_dir())
            with redirect_stdout(io.StringIO()):install(dict(models=root,engine="vox"))
            self.assertEqual(len(seen),1)
