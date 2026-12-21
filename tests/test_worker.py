import json
import tempfile
import unittest
from pathlib import Path
from runtime.worker import languages, segments, normalize, validate, verify, digest, instruction
BASE = dict(text="សួស្តី English 中文",engine="vox",language="mixed",voice="Woman",style="News Reader",emotion="Neutral",tone="Natural",speed=1,pause=.25)
class WorkerTests(unittest.TestCase):
    def test_languages(self):
        self.assertEqual(languages(BASE["text"]),{"km","en","zh"})
    def test_segments_preserve_mixing(self):
        self.assertEqual(segments("សួស្តី English 中文។\nNext!"),["សួស្តី English 中文។","Next!"])
    def test_normalization(self):
        self.assertEqual(normalize("a\r\nb"),"a\nb")
    def test_controls(self):
        self.assertEqual(validate(BASE),BASE["text"])
        self.assertIn("News Reader",instruction(BASE))
        with self.assertRaises(ValueError): validate(dict(BASE,engine="kokoro"))
        with self.assertRaises(ValueError): validate(dict(BASE,emotion="Sing"))
    def test_integrity(self):
        with tempfile.TemporaryDirectory() as folder:
            target=Path(folder)/"vox"
            target.mkdir()
            file=target/"weight";file.write_bytes(b"data")
            (target/".social-model.json").write_text(json.dumps(dict(repository="openbmb/VoxCPM2",files={"weight":digest(file)})))
            self.assertEqual(verify(folder,"vox",True),target)
            file.write_bytes(b"corrupt")
            with self.assertRaises(ValueError):verify(folder,"vox",True)
if __name__=="__main__": unittest.main()
