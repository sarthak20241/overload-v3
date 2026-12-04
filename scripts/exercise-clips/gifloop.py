# usage: gifloop.py <in.gif> <out.mp4> [size]
# Fetzo keyframe GIFs (6 drawn poses, white stage) -> a smooth seamless loop:
# each pose holds HOLD s, then cross-fades into the next over FADE s; the last
# pose fades back into the first, so the clip loops with no jump. No audio.
import os,sys,subprocess,json,numpy as np
src,dst=sys.argv[1],sys.argv[2]; size=int(sys.argv[3]) if len(sys.argv)>3 else 400
FPS=30; HOLD=float(os.environ.get('HOLD','0.26')); FADE=float(os.environ.get('FADE','0.14'))
pr=json.loads(subprocess.run(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','json',src],capture_output=True,text=True).stdout)['streams'][0]
w,h=pr['width'],pr['height']
raw=subprocess.run(['ffmpeg','-v','error','-i',src,'-fps_mode','passthrough','-f','rawvideo','-pix_fmt','rgb24','-'],capture_output=True,check=True).stdout
K=np.frombuffer(raw,np.uint8).reshape(-1,h,w,3).astype(np.float32)
# a GIF may repeat a pose back to back; keep only real pose changes
keep=[0]+[i for i in range(1,len(K)) if np.abs(K[i]-K[i-1]).mean()>0.5]
K=K[keep]
if len(K)<2: sys.exit('fewer than 2 poses')
nh,nf=round(HOLD*FPS),round(FADE*FPS)
out=[]
for i in range(len(K)):
    a,b=K[i],K[(i+1)%len(K)]
    out += [a]*nh
    for j in range(1,nf+1):
        t=j/(nf+1); t=t*t*(3-2*t)  # ease in/out
        out.append(a*(1-t)+b*t)
buf=np.clip(np.stack(out)+0.5,0,255).astype(np.uint8).tobytes()
p=subprocess.run(['ffmpeg','-v','error','-y','-nostdin','-f','rawvideo','-pix_fmt','rgb24','-s',f'{w}x{h}','-r',str(FPS),'-i','-',
  '-vf',f'scale={size}:{size}:flags=lanczos,setsar=1','-an','-c:v','libx264','-preset','slow','-crf',os.environ.get('CRF','24'),
  '-pix_fmt','yuv420p','-movflags','+faststart',dst],input=buf)
if p.returncode: sys.exit(p.returncode)
print(json.dumps({'src':src,'poses':len(K),'frames':len(out),'seconds':round(len(out)/FPS,2)}))
