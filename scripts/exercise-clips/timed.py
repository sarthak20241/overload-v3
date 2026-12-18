# timed.py <video> <out.jpg> [fps] : grid of frames labelled with seconds
import sys,subprocess,numpy as np
from PIL import Image,ImageDraw
v,o=sys.argv[1],sys.argv[2]; fps=float(sys.argv[3]) if len(sys.argv)>3 else 2
w=110
pr=subprocess.run(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','csv=p=0',v],capture_output=True,text=True).stdout.split(',')
W,H=int(pr[0]),int(pr[1]); h=int(w*H/W)//2*2
raw=subprocess.run(['ffmpeg','-v','error','-i',v,'-vf',f'fps={fps},scale={w}:{h}','-f','rawvideo','-pix_fmt','rgb24','-'],capture_output=True).stdout
F=np.frombuffer(raw,np.uint8).reshape(-1,h,w,3); cols=14
sh=Image.new('RGB',(cols*w,((len(F)+cols-1)//cols)*(h+14)),'white'); d=ImageDraw.Draw(sh)
for i,f in enumerate(F):
    x,y=(i%cols)*w,(i//cols)*(h+14); sh.paste(Image.fromarray(f),(x,y+14)); d.text((x+2,y+1),f'{i/fps:.1f}s',fill='red')
sh.save(o,quality=80)
