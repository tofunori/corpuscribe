from sources import *
import pymupdf as fitz,re,collections
for art,src,p,n in items:
 if not art.endswith(('065003','00261.x','acp-6-3131-2006','tc-2021-109','tc-2017-49','egusphere-2025-706')):continue
 file=Path('nasa.pdf' if art.endswith('065003') else p['pdf'])
 if hashlib.sha256(file.read_bytes()).hexdigest()!=src: print('skip',art);continue
 doc=fitz.open(file);out=[]
 for page in doc:
  for b in page.get_text('blocks'):
   if b[6]==0:out.append([page.number+1,*b[:4],b[4]])
 Path(src+'.json').write_text(json.dumps(out))
 print(art,len(out))
 if art.endswith(('065003','00261.x')):print([(int(l),int(t),int(r),int(y),s[:28]) for pg,l,t,r,y,s in out if pg==2][:13])
