# darkloop.py <src> <start_s> <end_s> <out.mp4> [size]
# Inside one steady shot [start,end]: pick the longest span (>=1 s) whose last frame matches its first,
# square-crop around the light mannequin, no audio.
import os,sys,subprocess,json,numpy as np
src,a,b,dst=sys.argv[1],float(sys.argv[2]),float(sys.argv[3]),sys.argv[4]; size=int(sys.argv[5]) if len(sys.argv)>5 else 540
pr=json.loads(subprocess.run(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=width,height,r_frame_rate','-of','json',src],capture_output=True,text=True).stdout)['streams'][0]
W,H=pr['width'],pr['height']; n,d=map(int,pr['r_frame_rate'].split('/')); fps=n/d
w=120; h=int(w*H/W)//2*2
raw=subprocess.run(['ffmpeg','-v','error','-ss',str(a),'-to',str(b),'-i',src,'-vf',f'scale={w}:{h}','-f','rawvideo','-pix_fmt','gray','-'],capture_output=True).stdout
F=np.frombuffer(raw,np.uint8).reshape(-1,h,w).astype(np.float32); N=len(F)
step=float(np.abs(np.diff(F,axis=0)).mean(axis=(1,2)).mean())
minlen=int(fps*1.0); best=None
for i in range(0,N-minlen):
    for j in range(i+minlen,N):
        s=float(np.abs(F[j]-F[i]).mean())
        if s<=max(1.2*step,0.5):
            if best is None or (j-i)>(best[1]-best[0]) or ((j-i)==(best[1]-best[0]) and s<best[2]): best=(i,j,s)
mode='cut'
if best is None:
    i0=0; j0=N; mode='pingpong'; seam=None
else:
    i0,j0,seam=best
# crop box from light pixels (mannequin), over the chosen frames
mask=(F[i0:j0]>140).any(0); ys,xs=np.where(mask)
cx=(xs.min()+xs.max()+1)/2/w*W; cy=(ys.min()+ys.max()+1)/2/h*H
bw=(xs.max()-xs.min()+1)/w*W; bh=(ys.max()-ys.min()+1)/h*H
side=min(max(bw,bh)*1.12,W,H)
import os
if os.environ.get('CY'): cy=float(os.environ['CY'])*H
if os.environ.get('SIDE'): side=float(os.environ['SIDE'])
x=max(0,min(W-side,cx-side/2)); y=max(0,min(H-side,cy-side/2))
vf=f"crop={side:.0f}:{side:.0f}:{x:.0f}:{y:.0f},scale={size}:{size}:flags=lanczos,setsar=1"
if os.environ.get('BAND'):
    # keep full width, rows t..b of the frame, pad to a square with the background colour
    bt,bb=map(float,os.environ['BAND'].split(',')); y0=int(bt*H)//2*2; hh=int((bb-bt)*H)//2*2; sq=max(W,hh)
    rgb=subprocess.run(['ffmpeg','-v','error','-ss',str(a),'-i',src,'-frames:v','1','-vf',f'crop=8:{hh}:0:{y0},scale=1:1','-f','rawvideo','-pix_fmt','rgb24','-'],capture_output=True,stdin=subprocess.DEVNULL).stdout
    col='0x%02x%02x%02x'%tuple(rgb[:3])
    vf=f"crop={W}:{hh}:0:{y0},pad={sq}:{sq}:(ow-iw)/2:(oh-ih)/2:color={col},scale={size}:{size}:flags=lanczos,setsar=1"
    x,y,side=0,y0,sq
t0=a+i0/fps; t1=a+j0/fps
if mode=='cut':
    filt=f"[0:v]trim=start={t0:.4f}:end={t1:.4f},setpts=PTS-STARTPTS,{vf}[v]"
else:
    filt=f"[0:v]trim=start={a}:end={b},setpts=PTS-STARTPTS,{vf},split[p][q];[q]reverse,trim=start_frame=1,setpts=PTS-STARTPTS[r];[p][r]concat=n=2:v=1[v]"
subprocess.run(['ffmpeg','-v','error','-y','-nostdin','-i',src,'-filter_complex',filt,'-map','[v]','-an','-c:v','libx264','-preset','slow','-crf',os.environ.get('CRF','24'),'-pix_fmt','yuv420p','-movflags','+faststart',dst],check=True)
print(json.dumps({'src':src,'mode':mode,'t0':round(t0,2),'t1':round(t1,2),'seam':seam and round(seam,2),'step':round(step,2),'crop':[round(x),round(y),round(side)]}))
