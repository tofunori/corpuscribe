import sqlite3,json,pathlib,hashlib,time,os
from pathlib import Path
db=sqlite3.connect('file:../linguistic.sqlite?mode=ro',uri=True)
start=time.monotonic()
items=[]
for art,src,p,n in db.execute("select article,source_id,provenance_json,count(*) from sentences where frequency_eligible=1 group by article,source_id order by count(*) desc"):
 if any(x[0]==art for x in items):continue
 p=json.loads(p)
 items.append((art,src,p,n))
