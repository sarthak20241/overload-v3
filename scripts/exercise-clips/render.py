# render.py <size> <crf> [ids...] : build every clip in recipes.json at one size -> $CLIPS_HOME/renders/<size>/<id>.mp4
# Sources live outside the repo in $CLIPS_HOME/sources (default ~/.config/overload/exercise-videos):
# rawB = named white-background clips, raw + rawC = dark mannequin reels. Add a clip = add a recipe here.
# White recipe: {"style":"white","src":"rawB/<file>"} (loop.py finds the loop and crops on white).
# Dark recipe: {"style":"dark","src":"raw/<n>.mp4","start":s,"end":s,"env":{"CY"|"SIDE"|"BAND":...}}
#   (darkloop.py loops inside one steady shot; CY/SIDE/BAND move the square crop off reel icons/text).
# Bundle size: python3 render.py 400 28, then copy renders/400 to assets/exercise-clips and run gen-bundled.mjs.
# R2 size: python3 render.py 720 24, then manifest.mjs + upload.sh. PY= a python with numpy (loop/darkloop need it).
import json,os,subprocess,sys
from concurrent.futures import ThreadPoolExecutor
T=os.path.dirname(os.path.abspath(__file__)); D=os.environ.get('CLIPS_HOME',os.path.expanduser('~/.config/overload/exercise-videos'))
PY=os.environ.get('PY','python3'); size,crf=sys.argv[1],sys.argv[2]; only=set(sys.argv[3:])
rec=json.load(open(f'{T}/recipes.json')); out=f'{D}/renders/{size}'; os.makedirs(out,exist_ok=True)
def job(item):
    i,r=item; dst=f'{out}/{i}.mp4'; src=f"{D}/sources/{r['src']}"
    if os.path.exists(dst) and not only: return None
    env=dict(os.environ,CRF=crf,**r.get('env',{}))
    if 'vf' in r:
        cmd=['ffmpeg','-v','error','-y','-nostdin','-i',src,'-filter_complex',f"[0:v]trim=start={r['start']}:end={r['end']},setpts=PTS-STARTPTS,{r['vf']},scale={size}:{size}:flags=lanczos,setsar=1[v]",'-map','[v]','-an','-c:v','libx264','-preset','slow','-crf',crf,'-pix_fmt','yuv420p','-movflags','+faststart',dst]
    elif r['style']=='white': cmd=[PY,f'{T}/loop.py',src,dst,size]
    else: cmd=[PY,f'{T}/darkloop.py',src,str(r['start']),str(r['end']),dst,size]
    p=subprocess.run(cmd,env=env,capture_output=True,text=True,stdin=subprocess.DEVNULL)
    return None if p.returncode==0 else (i,p.stderr[-300:])
items=[(i,r) for i,r in rec.items() if not only or i in only]
with ThreadPoolExecutor(6) as ex: errs=[e for e in ex.map(job,items) if e]
print('done',len(items),'errors',errs)
