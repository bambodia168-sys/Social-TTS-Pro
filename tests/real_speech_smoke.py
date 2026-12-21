"""Run with the installed engine's Python runtime, not the source-only unit suite.
Example: python tests/real_speech_smoke.py --models /path/to/models --engine vox --output /path/to/qa
Model and runtime must already be installed. Listen to every generated sample.
"""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import time
import wave

SAMPLES = {
 "km":"សួស្តីលោកអ្នក។ សូមស្វាគមន៍មកកាន់ព័ត៌មានថ្ងៃនេះ។",
 "en":"Good evening. Welcome to today's news.",
 "zh":"大家好，欢迎收听今天的新闻。",
 "mixed-km-en":"សួស្តីលោកអ្នក។ Welcome to today's news.",
 "mixed-km-zh":"សួស្តីលោកអ្នក។ 大家好，欢迎收听今天的新闻。",
 "mixed-inline":"ព័ត៌មានថ្ងៃនេះ English 中文។",
 "km-long":"សួស្តីលោកអ្នក។ សូមស្វាគមន៍មកកាន់ព័ត៌មានថ្ងៃនេះ។ យើងនឹងបន្តជាមួយព័ត៌មានសំខាន់ៗ។ សូមអរគុណចំពោះការតាមដាន។",
}

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--models",type=Path,required=True)
    parser.add_argument("--engine",choices=["vox","kokoro"],required=True)
    parser.add_argument("--output",type=Path,required=True)
    parser.add_argument("--quality",choices=["Fast","Studio","Maximum"],default="Studio")
    parser.add_argument("--consistency",choices=["Locked","Flexible"],default="Locked")
    args=parser.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    worker=Path(__file__).resolve().parents[1]/"runtime"/"worker.py"
    result=[]
    for name,text in SAMPLES.items():
        if args.engine=="kokoro" and name!="en":continue
        wav=args.output/(args.engine+"-"+name+".wav")
        data=dict(text=text,engine=args.engine,language="auto",voice="Woman",style="News Reader",emotion="Neutral",tone="Natural",speed=1,pause=.25,device="cpu",quality=args.quality,consistency=args.consistency,models=str(args.models.resolve()),output=str(wav.resolve()))
        start=time.monotonic()
        proc=subprocess.run([sys.executable,"-u",str(worker),"generate"],input=json.dumps(data),text=True,encoding="utf-8",capture_output=True,timeout=1800)
        if proc.returncode!=0:raise RuntimeError(proc.stdout+"\n"+proc.stderr)
        with wave.open(str(wav),"rb") as f:
            duration=f.getnframes()/f.getframerate()
            assert duration>0 and f.getnchannels()==1 and f.getsampwidth()==2
        seconds=round(time.monotonic()-start,2)
        result.append(dict(sample=name,quality=args.quality,consistency=args.consistency,duration_seconds=round(duration,2),generation_seconds=seconds,rtf=round(seconds/duration,3),file=str(wav)))
    print(json.dumps(result,ensure_ascii=False,indent=2))
    (args.output/(args.engine+"-metrics.json")).write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
if __name__=="__main__":main()

