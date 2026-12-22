"""Durable, independently validated PCM checkpoints for long speech renders."""
import hashlib
import json
import os
from pathlib import Path
import wave

def sync_file(file):
    with open(file,"r+b") as f: os.fsync(f.fileno())

def publish(temp,dest):
    sync_file(temp)
    os.replace(temp,dest)
    # Directory fsync is not supported on every platform.
    try:
        fd=os.open(str(Path(dest).parent),os.O_RDONLY)
        try: os.fsync(fd)
        finally: os.close(fd)
    except OSError: pass

def atomic_json(file,data):
    file=Path(file);temp=file.with_suffix(".tmp")
    with temp.open("w",encoding="utf-8") as f:
        json.dump(data,f,ensure_ascii=False);f.flush();os.fsync(f.fileno())
    publish(temp,file)

def atomic_audio(sf,file,audio,rate):
    file=Path(file);temp=file.with_suffix(".tmp.wav")
    sf.write(str(temp),audio,rate,subtype="PCM_16")
    publish(temp,file)

def valid_wav(file,rate):
    try:
        with wave.open(str(file),"rb") as f:
            if f.getnchannels()!=1 or f.getsampwidth()!=2 or f.getframerate()!=rate or not f.getnframes():return False
            n=f.getnframes()
            f.setpos(n-1)
            return len(f.readframes(1))==2
    except (OSError,EOFError,wave.Error):return False

class Checkpoint:
    def __init__(self,root,chunks,rate,settings,revision):
        self.root=Path(root);self.root.mkdir(parents=True,exist_ok=True)
        self.rate=rate;self.chunks=chunks
        signature=hashlib.sha256(json.dumps({"chunks":chunks,"rate":rate,"settings":settings,"revision":revision},sort_keys=True,ensure_ascii=False).encode()).hexdigest()
        plan=self.root/"plan.json"
        if plan.exists():
            previous=json.loads(plan.read_text(encoding="utf-8"))
            if previous.get("signature")!=signature:raise ValueError("Saved conversion uses different model weights or voice settings. Keep the checkpoint and start a new conversion if needed.")
            if previous.get("chunks") is None:
                atomic_json(plan,dict(previous,chunks=chunks))
        else:atomic_json(plan,dict(signature=signature,total=len(chunks),sampleRate=rate,chunks=chunks))
    def part(self,i):return self.root/f"segment-{i:06d}.wav"
    def completed(self):
        count=0
        for i in range(len(self.chunks)):
            if not valid_wav(self.part(i),self.rate):break
            count+=1
        return count
    def duration(self,count):
        seconds=0.0
        for i in range(count):
            with wave.open(str(self.part(i)),"rb") as f:seconds+=f.getnframes()/f.getframerate()
        return seconds
    def read(self,i,np):
        with wave.open(str(self.part(i)),"rb") as f:return np.frombuffer(f.readframes(f.getnframes()),dtype="<i2").astype(np.float32)/32768
    def save(self,i,sf,audio):atomic_audio(sf,self.part(i),audio,self.rate)
    def assemble(self,output,pause):
        output=Path(output);temp=output.with_suffix(".assembling.wav")
        silence=b"\x00\x00"*int(self.rate*pause)
        with wave.open(str(temp),"wb") as out:
            out.setparams((1,2,self.rate,0,"NONE","not compressed"))
            for i in range(len(self.chunks)):
                part=self.part(i)
                if not valid_wav(part,self.rate):raise ValueError(f"Checkpoint segment {i+1} is missing or damaged.")
                with wave.open(str(part),"rb") as f:
                    while True:
                        block=f.readframes(65536)
                        if not block:break
                        out.writeframesraw(block)
                if i<len(self.chunks)-1:out.writeframesraw(silence)
        publish(temp,output)
