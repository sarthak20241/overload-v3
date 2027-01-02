# pairloop.py <src> <L|R> <dst> <size> : one half of a paired Flow video -> a seamless one-rep loop.
# The source is 1280x720 and shows two exercises side by side. Each goes one way only, from the start
# position to the end position. This cuts out one half, drops the still frames at both ends, then plays
# it forward and backward, so the loop has no seam and shows the full range.
# env: CRF, REPSEC = seconds for one rep (default 4), T0/T1 = first/last source frame (default: found from motion),
# EASE = 0 to 1, how much to slow down into both turns, for a move that is still fast where it is cut (else it looks like a jump),
# CYCLES = how many reps one file holds (default 1): a quick move repeats inside the file, so the player starts over less often,
# DROP = "a-b": leave these frames out, for extra steps half way (frames a-1 and b+1 must show the same moment of the move); more than one: "a-b,c-d". Not together with EVEN,
# EVEN = 1: leave out frames where the figure almost stands still half way, so the whole way has one even speed,
# HOLD = seconds to stay in the end position, for a pose: the way in, slow breaths there (a small move of BREATH, default 0.03 of the way, 4 s each), the way out. Not together with DROP,
# ANCHOR = L or R: put all the padding on the other side, for a weight that leaves the picture on that side.
import os,subprocess,sys
import numpy as np
src,side,dst,size=sys.argv[1:5]; size=int(size); E=os.environ
W,H,FPS=1280,720,24
half=W//2; c=f"crop={half-6}:{H}:{0 if side=='L' else half+6}:0"
raw=subprocess.run(['ffmpeg','-v','error','-i',src,'-vf',f"{c},scale=160:180,format=gray",'-f','rawvideo','-'],capture_output=True,check=True).stdout
f=np.frombuffer(raw,np.uint8).reshape(-1,180,160).astype(np.int16)
# progress: how far each frame is from the first and from the last one
a=np.abs(f-f[0]).mean((1,2)); z=np.abs(f-f[-1]).mean((1,2)); n=len(f)
t0=int(E.get('T0',max([0]+[i for i in range(n//2) if a[i]<a.max()*.06])))
t1=int(E.get('T1',min([n-1]+[i for i in range(n//2,n) if z[i]<z.max()*.06])))
drop=[tuple(int(v) for v in d.split('-')) for d in E.get('DROP','').split(',') if d]
keep=[i for i in range(t0,t1+1) if not any(a<=i<=b for a,b in drop)]
if E.get('EVEN'):   # frames an even amount of movement apart; the small noise of a still picture does not count as movement
    step=np.abs(np.diff(f[t0:t1+1],axis=0)).mean((1,2)); step=np.maximum(step-np.percentile(step,5),0)
    way=np.concatenate([[0],np.cumsum(step)]); want=np.linspace(0,way[-1],max(12,int(way[-1]/np.percentile(step,85))))
    keep=sorted({t0+int(np.abs(way-w).argmin()) for w in want}|{t0,t1})
k=len(keep)
pick=[f'eq(n,{i})' for i in keep]; pick='+'.join('('+'+'.join(pick[i:i+40])+')' for i in range(0,k,40))   # in groups: ffmpeg refuses one sum of 100
if k<12: sys.exit(f'{src} {side}: only {k} frames of movement ({t0} to {t1}), set T0 and T1 by hand')
hold=float(E.get('HOLD',0)); rep=float(E.get('REPSEC','4')); cyc=int(E.get('CYCLES','1')); slow=rep*FPS/(2*k)
pts=f"N/{FPS}/TB*{slow:.4f}"
if ease:=float(E.get('EASE',0)):   # x = how far along its way a frame is, u(x) = when it shows: later near both ends, so the body slows down
    u=lambda x:f"({1-ease:.2f}*{x}+{ease}*acos(1-2*{x})/PI)"
    pts=f"{rep/2}/TB*if(lt(N,{k}),{u(f'(N/{k})')},2-{u(f'(({2*k}-N)/{k})')})"
head=f"[0:v]{c},select='{pick}',setpts=N/{FPS}/TB,split[a][b];[b]reverse[r];[a][r]concat,setpts='{pts}',fps={FPS}"; one=rep; feed=['-i',src]; tmp=None
if hold and E.get('DROP'): sys.exit('HOLD does not work together with DROP')
if hold:   # the pictures are made here, each one mixed from the two source frames beside its moment, so a small slow breath does not jerk
    m=round(rep/2*FPS); h=round(hold*FPS); x=np.arange(m)/m; br=float(E.get('BREATH',.03)); e=max(ease,.5)
    way=(1-e)*x+e*(1-np.cos(np.pi*x))/2; breath=1-br*(1-np.cos(2*np.pi*np.arange(h)*max(1,round(hold/4))/h))/2
    at=np.concatenate([way,breath,1-way])*(k-1); at=np.interp(at,np.arange(k),keep); lo=np.minimum(at.astype(int),n-2)   # back to source frames: two neighbours never leave a double line
    raw=np.frombuffer(subprocess.run(['ffmpeg','-v','error','-i',src,'-vf',c,'-f','rawvideo','-pix_fmt','yuv420p','-'],capture_output=True,check=True,stdin=subprocess.DEVNULL).stdout,np.uint8).reshape(n,-1)
    tmp=dst+'.yuv'
    with open(tmp,'wb') as o:
        for i,w in zip(lo,at-lo): o.write(np.rint(raw[i]*(1-w)+raw[i+1]*w).astype(np.uint8).tobytes())
    one=len(at)/FPS; head='[0:v]null'; feed=['-f','rawvideo','-pix_fmt','yuv420p','-s',f'{half-6}x{H}','-r',str(FPS),'-i',tmp]
# the half is 0.88 as wide as it is tall: pad it to a square with the plain stage colour of each side.
# The side colour is the middle value over all frames and over 61 rows, so a hand at the edge is not smeared.
pad=(H-(half-6))//2; x0=0 if side=='L' else half+6
edge=[]
for x in (x0+2,x0+half-6-6):
    e=np.frombuffer(subprocess.run(['ffmpeg','-v','error','-i',src,'-vf',f'crop=4:{H}:{x}:0,scale=1:{H}:flags=area','-f','rawvideo','-pix_fmt','yuv444p','-'],
      capture_output=True,stdin=subprocess.DEVNULL,check=True).stdout,np.uint8).reshape(-1,3,H).transpose(0,2,1)
    m=np.median(e[t0:t1+1],0); m=np.pad(m,((30,30),(0,0)),mode='edge')
    edge.append(np.median(np.lib.stride_tricks.sliding_window_view(m,61,axis=0),-1))
plate=np.zeros((H,H,3)); plate[:,:H//2]=edge[0][:,None]; plate[:,H//2:]=edge[1][:,None]
# the plate lies on top and is clear where the half is; it fades over 14 px, so a small change of light leaves no line
A=E.get('ANCHOR',''); w=half-10; x=2*round({'L':0,'R':H-w}.get(A,pad+2)/2); X=np.arange(H)
l=np.where(A=='L',1,(X-x+1)/14); r=np.where(A=='R',1,(x+w-X)/14)
alpha=np.broadcast_to(255*(1-np.clip(np.minimum(l,r),0,1)),(H,H))
png=np.concatenate([np.clip(plate,0,255).transpose(2,0,1),alpha[None]]).astype(np.uint8).tobytes()
vf=(f"{head},loop={cyc-1}:{round(one*FPS)}:0,setpts=N/{FPS}/TB,crop=iw-4:ih:2:0,pad={H}:{H}:{x}:0[h];"
    f"[1:v]loop=-1:1:0,setpts=N/{FPS}/TB[p];[h][p]overlay=0:0:format=yuv444:shortest=1,"
    f"scale={size}:{size}:flags=lanczos,setsar=1[v]")
try:
  subprocess.run(['ffmpeg','-v','error','-y',*feed,'-f','rawvideo','-pix_fmt','yuva444p','-s',f'{H}x{H}','-i','pipe:0',
    '-filter_complex',vf,'-map','[v]','-an','-c:v','libx264','-preset','slow','-crf',E.get('CRF','28'),'-pix_fmt','yuv420p',
    '-movflags','+faststart',dst],input=png,check=True)
finally:
  if tmp: os.remove(tmp)
print(side,'frames',t0,t1,'of',n,'slow',round(slow,2))
