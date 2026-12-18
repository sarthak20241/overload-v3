# genloop.py <src> <dst> <size> : an AI-made clip (Google Flow, dark stage) -> one seamless loop.
# The loop runs from frame 0 to the frame after the main motion that best matches frame 0
# (at least MIN_S seconds); square crop around the light figure, the generator's watermark
# (bottom right) kept out; no audio. Env: CRF (default 24), MIN_S (2), XF=<s> crossfades the
# seam (for a glow or pose that does not quite return), WIDE=1 keeps the figure's full width
# and pads it to a square (a figure that stretches out, e.g. an ab wheel rollout).
import os,sys,subprocess,numpy as np
src,dst,size=sys.argv[1],sys.argv[2],int(sys.argv[3])
crf=os.environ.get('CRF','24'); mins=float(os.environ.get('MIN_S','2'))
xf=float(os.environ.get('XF','0')); wide=os.environ.get('WIDE')=='1'
pr=subprocess.run(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=width,height,r_frame_rate','-of','csv=p=0',src],capture_output=True,text=True,check=True).stdout.strip().split(',')
W,H=int(pr[0]),int(pr[1]); a,b=map(int,pr[2].split('/')); fps=a/b
w,h=160,90
raw=subprocess.run(['ffmpeg','-v','error','-i',src,'-vf',f'scale={w}:{h}','-f','rawvideo','-pix_fmt','gray','-'],capture_output=True,stdin=subprocess.DEVNULL,check=True).stdout
F=np.frombuffer(raw,np.uint8).reshape(-1,h,w).astype(np.float32)
d0=np.abs(F-F[0]).mean((1,2)); lo=max(int(mins*fps),int(d0.argmax()))
j=lo+int(d0[lo:].argmin()); t=j/fps
raw=subprocess.run(['ffmpeg','-v','error','-t',f'{t:.3f}','-i',src,'-vf','scale=320:180','-f','rawvideo','-pix_fmt','rgb24','-'],capture_output=True,stdin=subprocess.DEVNULL,check=True).stdout
C=np.frombuffer(raw,np.uint8).reshape(-1,180,320,3)
m=(C.max(-1)>110).any(0); m[:,int(320*0.85):]=False; m[int(180*0.82):,int(320*0.62):]=False
ys,xs=np.where(m); x0,x1=xs.min()*W/320,(xs.max()+1)*W/320
if wide:
    bw=int(min(W*0.85,(x1-x0)*1.08))//2*2; bx=int(max(0,min(W*0.85-bw,(x0+x1)/2-bw/2))); sq=max(bw,H)
    col='0x%02x%02x%02x'%tuple(C[0,90,5])
    geo=f'crop={bw}:{H}:{bx}:0,pad={sq}:{sq}:(ow-iw)/2:(oh-ih)/2:color={col}'
else:
    side=min(H,W); x=max(0,min(W*0.85-side,(x0+x1)/2-side/2)); geo=f'crop={side}:{side}:{x:.0f}:0'
post=f'scale={size}:{size}:flags=lanczos,setsar=1'
if xf>0:
    fc=(f'[0:v]{geo},split[p][q];[p]trim={xf}:{t:.3f},setpts=PTS-STARTPTS[b];[q]trim=0:{xf},setpts=PTS-STARTPTS[a];'
        f'[b][a]xfade=transition=fade:duration={xf}:offset={t-2*xf:.3f},{post}[v]')
    args=['-filter_complex',fc,'-map','[v]']
else:
    args=['-t',f'{t:.3f}','-vf',f'{geo},{post}']
subprocess.run(['ffmpeg','-nostdin','-v','error','-y','-i',src,'-an',*args,'-c:v','libx264','-pix_fmt','yuv420p','-crf',crf,'-preset','slow','-movflags','+faststart',dst],check=True,stdin=subprocess.DEVNULL)
print(f'{os.path.basename(src)}: loop {t:.2f}s, seam {d0[j]:.2f}')
