# cutlive.py <src> <L|R> <dst> <size> <T0> <T1> <pingpong|cycle> <seconds> : like pairloop.py, but the side strips
# are made for each frame (for a clip whose floor light changes). cycle = frames T0..T1-1 once (T1 looks like T0).
# env: CRF, EASE = slow down into both turns (pairloop.py), REPS = cycles in one clip (default 1).
# In a cycle the last 6 frames fade into the ones before T0, so the circle closes. A recipe asks for it with "live": [T0, T1, "pingpong"|"cycle", seconds] (render.py).
import os,subprocess,sys,numpy as np
src,side,dst,size,t0,t1,mode,sec=sys.argv[1:9]; size,t0,t1,sec=int(size),int(t0),int(t1),float(sec)
H,w=720,630; x=2 if side=='L' else 648
r=subprocess.run(['ffmpeg','-v','error','-i',src,'-vf',f'crop={w}:{H}:{x}:0','-f','rawvideo','-pix_fmt','rgb24','-'],capture_output=True,check=True).stdout
F=np.frombuffer(r,np.uint8).reshape(-1,H,w,3); before=F[t0-6:t0].astype(float); F=F[t0:t1+(mode!='cycle')].copy()
if mode=='cycle':
    for i in range(6): F[i-6]=F[i-6]*(1-(i+1)/7)+before[i]*(i+1)/7
def strip(c):
    c=np.median(c.astype(float),2)                      # t,H,3
    c=np.pad(c,((2,2),(30,30),(0,0)),mode='edge')
    c=np.median(np.lib.stride_tricks.sliding_window_view(c,61,axis=1),-1)
    return sum(c[i:len(c)-4+i] for i in range(5))/5      # calm over 5 frames
L,R=strip(F[:,:,2:10]),strip(F[:,:,-10:-2])
p=(H-w)//2; X=np.arange(w); a=np.clip(np.minimum(X+1,w-X)/30,0,1)[None,:,None]
out=[]
for i,f in enumerate(F):
    o=np.empty((H,H,3)); o[:,:H//2]=L[i][:,None]; o[:,H//2:]=R[i][:,None]
    o[:,p:p+w]=o[:,p:p+w]*(1-a)+f*a; out.append(np.clip(o+.5,0,255).astype(np.uint8))
if mode!='cycle': out+=out[::-1]
else: reps=int(os.environ.get('REPS',1)); out*=reps; sec*=reps
k=sec*24/len(out); pts=f'N/24/TB*{k:.4f}'
ease=float(os.environ.get('EASE',0))
if mode!='cycle' and ease:
    n=len(out)//2; u=lambda x:f'({1-ease:.2f}*{x}+{ease}*acos(1-2*{x})/PI)'
    pts=f"{sec/2}/TB*if(lt(N,{n}),{u(f'(N/{n})')},2-{u(f'(({2*n}-N)/{n})')})"
# One frame at a time: joined, a long clip takes over 1 GB.
p=subprocess.Popen(['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{H}x{H}','-r','24','-i','pipe:0','-vf',
 f"setpts='{pts}',fps=24,scale={size}:{size}:flags=lanczos,setsar=1",'-an','-c:v','libx264','-preset','slow','-crf',os.environ.get('CRF','28'),'-pix_fmt','yuv420p','-movflags','+faststart',dst],stdin=subprocess.PIPE)
for o in out: p.stdin.write(o.tobytes())
p.stdin.close()
if p.wait(): raise SystemExit(p.returncode)
print(dst,len(out),'frames, slow',round(k,2))
