# usage: loop.py <in.mp4> <out.mp4> [size]   -> prints json report
# Finds the frame that best matches frame 0 in the back half, cuts there (seamless loop),
# crops to the moving subject (union box over all frames), pads square on white, no audio.
# env: CUT=<frame> = end the loop there (a source whose two halves show the two sides), PING=<frame> = play up to
# that frame and back, slower at both turns (a source that never comes back to its first frame).
import os,sys,subprocess,json,numpy as np
src,dst=sys.argv[1],sys.argv[2]; size=int(sys.argv[3]) if len(sys.argv)>3 else 540
pr=json.loads(subprocess.run(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=width,height,r_frame_rate','-of','json',src],capture_output=True,text=True).stdout)['streams'][0]
W,H=pr['width'],pr['height']; n,d=map(int,pr['r_frame_rate'].split('/')); fps=n/d
w,h=160,int(160*H/W)//2*2
raw=subprocess.run(['ffmpeg','-v','error','-i',src,'-vf',f'scale={w}:{h}','-f','rawvideo','-pix_fmt','gray','-'],capture_output=True).stdout
F=np.frombuffer(raw,np.uint8).reshape(-1,h,w).astype(np.float32)
N=len(F)
# subject box: pixels that are not near-white in any frame
mask=(F<235).any(0)
ys,xs=np.where(mask)
pad=0.06
x0,x1=xs.min()/w,(xs.max()+1)/w; y0,y1=ys.min()/h,(ys.max()+1)/h
# loop point
diffs=np.array([np.abs(F[i]-F[0]).mean() for i in range(N)])
motion=np.abs(np.diff(F,axis=0)).mean()  # avg frame-to-frame change
lo=int(N*0.5)
cut=lo+int(np.argmin(diffs[lo:]))  # frame index that looks like frame 0
seam=diffs[cut]
# seamless when the jump at the seam is no bigger than ~1.5x a normal step
ok=seam<=max(1.5*motion,0.6)
mode='cut' if ok else 'pingpong'
if os.environ.get('CUT'): cut,mode=int(os.environ['CUT']),'cut'
ping=int(os.environ.get('PING',0))
# square crop in source pixels
cx,cy=(x0+x1)/2*W,(y0+y1)/2*H
side=max((x1-x0)*W,(y1-y0)*H)*(1+2*pad)
side=min(side,max(W,H))
vf=f"crop='min({side:.0f},iw)':'min({side:.0f},ih)':'max(0,min(iw-min({side:.0f},iw),{cx-side/2:.0f}))':'max(0,min(ih-min({side:.0f},ih),{cy-side/2:.0f}))',pad='max(iw,ih)':'max(iw,ih)':'(ow-iw)/2':'(oh-ih)/2':white,scale={size}:{size}:flags=lanczos,setsar=1"
end=cut/fps
if ping:
    mode='ping'; u=lambda x:f"(0.3*{x}+0.7*acos(1-2*{x})/PI)"
    pts=f"{2*ping/fps/2}/TB*if(lt(N,{ping}),{u(f'(N/{ping})')},2-{u(f'(({2*ping}-N)/{ping})')})"
    filt=f"[0:v]trim=end_frame={ping},setpts=PTS-STARTPTS,{vf},split[a][b];[b]reverse[r];[a][r]concat,setpts='{pts}',fps={n}/{d}[v]"
elif mode=='cut':
    filt=f"[0:v]trim=end_frame={cut},setpts=PTS-STARTPTS,{vf}[v]"
else:
    filt=f"[0:v]{vf},split[a][b];[b]reverse,trim=start_frame=1,setpts=PTS-STARTPTS[r];[a][r]concat=n=2:v=1[v]"
subprocess.run(['ffmpeg','-v','error','-y','-nostdin','-i',src,'-filter_complex',filt,'-map','[v]','-an','-c:v','libx264','-preset','slow','-crf',os.environ.get('CRF','24'),'-pix_fmt','yuv420p','-movflags','+faststart',dst],check=True)
print(json.dumps({'src':src,'frames':N,'fps':round(fps,2),'cut':cut,'seam':round(float(seam),2),'step':round(float(motion),2),'mode':mode,'box':[round(x0,2),round(y0,2),round(x1,2),round(y1,2)]}))
