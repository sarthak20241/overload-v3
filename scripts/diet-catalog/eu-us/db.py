"""Supabase Management API helper (same token and endpoint as scripts/load-usda-seed.sh).
Run directly to export the global catalog for duplicate checks: db.py <existing.jsonl>"""
import json,os,sys,urllib.request,pathlib
tok=pathlib.Path(os.path.expanduser('~/.sb_pat')).read_text().strip()
def q(sql):
    r=urllib.request.Request('https://api.supabase.com/v1/projects/rjmmslierxhvwdjgjilb/database/query',data=json.dumps({'query':sql}).encode(),headers={'Authorization':'Bearer '+tok,'Content-Type':'application/json','User-Agent':'overload-diet-catalog/1.0'})
    return json.load(urllib.request.urlopen(r,timeout=120))
if __name__=='__main__':
    out=[];last='00000000-0000-0000-0000-000000000000'
    while True:
        rows=q(f"select id,name,brand,barcode,source,region,base_unit,kcal::float,protein_g::float,carb_g::float,fat_g::float from foods where created_by is null and id>'{last}' order by id limit 5000")
        if not rows: break
        out+=rows; last=rows[-1]['id']
    with open(sys.argv[1],'w') as f:
        for r in out: f.write(json.dumps(r,ensure_ascii=False)+'\n')
    print(len(out))
