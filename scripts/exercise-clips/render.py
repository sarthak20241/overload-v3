# render.py <size> <crf> [ids...] : build every clip in recipes.json at one size -> $CLIPS_HOME/renders/<size>/<id>.mp4
# Sources live outside the repo in $CLIPS_HOME/sources (default ~/.config/overload/exercise-videos):
# rawB = named white-background clips, raw + rawC = dark mannequin reels, fetzo = Fetzo keyframe GIFs,
# gen = AI-made clips. Add a clip = add a recipe here.
# White recipe: {"style":"white","src":"rawB/<file>"} (loop.py finds the loop and crops on white; env CUT, PING).
# Fetzo recipe: {"style":"white","src":"fetzo/<fetzo id>.gif"} (gifloop.py fades between the GIF's drawn
#   poses; used only for exercises with no other clip).
# Generated recipe: {"style":"gen","src":"gen/<name>.mp4","env":{"XF"|"WIDE":...}} (genloop.py; an AI-made clip
#   from Google Flow on a dark stage, one rep, target muscles tinted).
# Pair recipe: {"style":"gen","src":"gen/pairs/p<n>.mp4","side":"L"|"R","env":{"T1":...}} (pairloop.py; one Google
#   Flow video shows two exercises side by side, each going one way from its start to its end picture. One half is
#   cut out and played forward and back, so the loop has no seam. How to make one: GENERATED-CLIPS.md).
#   "live": [T0,T1,"pingpong"|"cycle"|"once",seconds] beside "side" = cutlive.py: the floor light changes, one closed circle, or forward only (throws, jumps).
# Two parts: "then":{"src","side","env"} on a pair recipe = the second part, played after the first (front raise, then side raise).
# Dark recipe: {"style":"dark","src":"raw/<n>.mp4","start":s,"end":s,"env":{"CY"|"SIDE"|"BAND":...}}
#   (darkloop.py loops inside one steady shot; CY/SIDE/BAND move the square crop off reel icons/text).
# A run with no ids skips every clip whose renders/<size>/<id>.mp4 already exists, so after a recipe
# changes, rerender its catalog ids by name at both sizes: python3 render.py 400 28 <id> <id> ...
# Bundle size: python3 render.py 400 28, then copy renders/400 to assets/exercise-clips, make each
# clip's poster (a 200 px JPEG, which gen-bundled.mjs requires), then run gen-bundled.mjs:
#   ffmpeg -v error -y -i assets/exercise-clips/<id>.mp4 -vf "select=eq(n\,19),scale=200:200:flags=lanczos" \
#     -frames:v 1 -q:v 5 scripts/exercise-clips/stills/<id>.jpg
# The warm-up's moves and poses (lib/warmup.ts) fill the whole screen in the timer, so their bundled copy is the
# 720 px one: python3 render.py 720 23 <ids>, then copy renders/720 for those ids.
# The 200 px still of every "gen" clip goes to scripts/exercise-clips/stills, not to assets: gen-bundled.mjs
# puts 16 of them on one picture.
# A failed clip is never left behind: each encode writes a temp file and only a success replaces
# <id>.mp4. The run exits 1 when any clip failed, so a script calling it stops there.
# R2 size: python3 render.py 720 24, then manifest.mjs + upload.sh. PY= a python with numpy (loop/darkloop need it).
import json,os,subprocess,sys
from concurrent.futures import ThreadPoolExecutor
T=os.path.dirname(os.path.abspath(__file__)); D=os.environ.get('CLIPS_HOME',os.path.expanduser('~/.config/overload/exercise-videos'))
PY=os.environ.get('PY','python3'); size,crf=sys.argv[1],sys.argv[2]; only=set(sys.argv[3:])
rec=json.load(open(f'{T}/recipes.json')); out=f'{D}/renders/{size}'; os.makedirs(out,exist_ok=True)
def job(item):
    i,r=item
    if r.get('then'):   # two parts of one exercise, one after the other (each part starts and ends in the same pose)
        if os.path.exists(f'{out}/{i}.mp4') and not only: return None
        parts=[{**r,'then':None},{**r,**r['then'],'then':None}]; names=[f'{out}/.{i}.part{n}.mp4' for n in (0,1)]
        try:
            for n,q in enumerate(parts):
                if e:=make(f'.{i}.part{n}',q): return (i,e[1])
            p=subprocess.run(['ffmpeg','-v','error','-y','-nostdin','-i',names[0],'-i',names[1],'-filter_complex','[0:v][1:v]concat=n=2:v=1[v]','-map','[v]','-an','-c:v','libx264','-preset','slow','-crf',crf,'-pix_fmt','yuv420p','-movflags','+faststart',f'{out}/.{i}.tmp.mp4'],capture_output=True,text=True)
            if p.returncode: return (i,p.stderr[-300:])
            os.replace(f'{out}/.{i}.tmp.mp4',f'{out}/{i}.mp4'); return None
        finally:
            for f in (*names,f'{out}/.{i}.tmp.mp4'):
                if os.path.exists(f): os.remove(f)
    return make(i,r)
def make(i,r):
    final=f'{out}/{i}.mp4'; src=f"{D}/sources/{r['src']}"
    if os.path.exists(final) and not only: return None
    dst=f'{out}/.{i}.tmp.mp4'
    env=dict(os.environ,CRF=crf,**r.get('env',{}))
    if 'vf' in r:
        cmd=['ffmpeg','-v','error','-y','-nostdin','-i',src,'-filter_complex',f"[0:v]trim=start={r['start']}:end={r['end']},setpts=PTS-STARTPTS,{r['vf']},scale={size}:{size}:flags=lanczos,setsar=1[v]",'-map','[v]','-an','-c:v','libx264','-preset','slow','-crf',crf,'-pix_fmt','yuv420p','-movflags','+faststart',dst]
    elif r['src'].endswith('.gif'): cmd=[PY,f'{T}/gifloop.py',src,dst,size]
    elif r.get('live'): cmd=[PY,f'{T}/cutlive.py',src,r['side'],dst,size,*r['live']]
    elif r.get('side'): cmd=[PY,f'{T}/pairloop.py',src,r['side'],dst,size]
    elif r['style']=='gen': cmd=[PY,f'{T}/genloop.py',src,dst,size]
    elif r['style']=='white': cmd=[PY,f'{T}/loop.py',src,dst,size]
    else: cmd=[PY,f'{T}/darkloop.py',src,str(r['start']),str(r['end']),dst,size]
    p=subprocess.run(cmd,env=env,capture_output=True,text=True,stdin=subprocess.DEVNULL)
    if p.returncode==0 and os.path.exists(dst) and os.path.getsize(dst)>0:
        os.replace(dst,final); return None
    if os.path.exists(dst): os.remove(dst)
    return (i,(p.stderr or 'no output')[-300:])
items=[(i,r) for i,r in rec.items() if not only or i in only]
with ThreadPoolExecutor(6) as ex: errs=[e for e in ex.map(job,items) if e]
print('done',len(items),'errors',errs)
sys.exit(1 if errs else 0)
