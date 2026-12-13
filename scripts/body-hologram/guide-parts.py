"""The widget bodies in one file each, three tiles to a row: the body, then its eight areas.
For the pictures in the app's widget guide (components/widgets/BodyPicture.tsx). Run from the repo root."""
from PIL import Image
import os
A='targets/widget/Assets.xcassets'; W,H=340,440
# The order of HOLOGRAM_AREAS (lib/bodyHologram.ts).
areas="chest back shoulders arms core glutes legs calves".split()
for t in 'mf':
  for s in ('front','back'):
    n=f'body-{t}-{s}'; out=Image.new('RGBA',(W*3,H*3),(255,255,255,0))
    for i,p in enumerate([n]+[f'{n}-{a}' for a in areas]):
      f=f'{A}/{p}.imageset/{p}.png'
      if not os.path.exists(f): print('none',p); continue
      im=Image.open(f).convert('LA').resize((W,H),Image.LANCZOS)
      if i==0: print(n, im.getextrema())
      a=im.getchannel('A'); w=Image.new('L',a.size,255)
      out.paste(Image.merge('RGBA',(w,w,w,a)),((i%3)*W,(i//3)*H))
    os.makedirs('assets/widget-guide',exist_ok=True)
    out.save(f'assets/widget-guide/{n}-parts.webp',quality=70,alpha_quality=80,method=6)
