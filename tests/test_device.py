import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, MagicMock
from runtime import worker
from test_voice import BASE

class DeviceTests(unittest.TestCase):
    def setUp(self):
        worker._CACHE.clear()
        self.addCleanup(worker._CACHE.clear)
    def test_device_selection_and_reason(self):
        h=dict(mps=True,cuda=False)
        self.assertEqual(worker.select_device("auto",h,True),"mps")
        self.assertEqual(worker.select_device("cpu",h,True),"cpu")
        self.assertIn("explicitly",worker.device_reason("cpu","cpu",h,"vox"))
        self.assertEqual(worker.select_device("cuda",h,True),"cpu")
        with self.assertRaises(ValueError):worker.select_device("cuda",h,False)
        self.assertIn("unavailable",worker.device_reason("cuda","cpu",h,"vox"))
    def test_fallback_reports_reason_and_retains_device_request(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            h=dict(mps=True,cuda=False)
            d=dict(BASE,models=tmp,device="auto",fallback=True)
            with patch.dict(sys.modules,{"torch":MagicMock(),"soundfile":MagicMock()}),patch("runtime.worker.verify",return_value=root),patch("runtime.worker.runtime_health",return_value=h),patch("runtime.worker.generate_audio",side_effect=[RuntimeError("MPS backend unsupported operation"),None]) as generate,patch("runtime.worker.report") as report:
                worker.synthesize(d)
            self.assertEqual([x.args[3] for x in generate.call_args_list],["mps","cpu"])
            self.assertTrue(all(x.args[0]["device"]=="auto" for x in generate.call_args_list))
            reasons=[c.kwargs["deviceReason"] for c in report.call_args_list if "deviceReason" in c.kwargs]
            self.assertIn("MPS fallback: MPS backend unsupported operation",reasons)
    def test_no_whole_job_cpu_fallback_when_disabled(self):
        with tempfile.TemporaryDirectory() as tmp:
            h=dict(mps=True,cuda=False)
            d=dict(BASE,models=tmp,device="mps",fallback=False)
            with patch.dict(sys.modules,{"torch":MagicMock(),"soundfile":MagicMock()}),patch("runtime.worker.verify",return_value=Path(tmp)),patch("runtime.worker.runtime_health",return_value=h),patch("runtime.worker.generate_audio",side_effect=RuntimeError("MPS backend unsupported")) as generate,patch("runtime.worker.report"):
                with self.assertRaisesRegex(RuntimeError,"MPS backend"):worker.synthesize(d)
            self.assertEqual(generate.call_count,1)
    def test_failed_accelerator_probe_is_not_selected(self):
        h=dict(mps=True,mpsProbe=False,mpsProbeError="test failed",cuda=False)
        self.assertEqual(worker.select_device("auto",h,True),"cpu")
        self.assertIn("MPS: test failed",worker.device_reason("auto","cpu",h,"vox"))
        with self.assertRaises(ValueError):worker.select_device("mps",h,False)
