"""Build the frozen LinkedIn distribution as deterministic Windows-compatible USTAR."""
from pathlib import Path
import argparse, gzip, hashlib, io, json, re, subprocess, tarfile
root=Path(__file__).resolve().parents[1]
src=root/'distribution/linkedin-only'
d=json.loads((src/'distribution.json').read_text())
parser=argparse.ArgumentParser()
parser.add_argument('--version')
parser.add_argument('--candidate',action='store_true')
parser.add_argument('--output-dir')
parser.add_argument('--server-url')
args=parser.parse_args()
if args.version:d['version']=args.version
if args.candidate:d['releaseStatus']='candidate'
if args.server_url:
 from urllib.parse import urlparse
 u=urlparse(args.server_url)
 if u.scheme!='https' or not u.netloc or u.username or u.password or u.query or u.fragment:raise ValueError('Invalid distribution server URL')
 d['updateServerUrl']=args.server_url.rstrip('/')
version=d['version']
if d['product']!='soho-sourcing' or not re.fullmatch(r'\d+\.\d+\.\d+',version):raise ValueError('Unexpected release identity')
subprocess.run(['node',str(root/'scripts/sync-linkedin-skills.mjs')],check=True)
files=[]
for p in sorted(src.rglob('*')):
 if 'node_modules' in p.parts:continue
 if p.is_symlink():raise ValueError('Symlink in release source')
 if p.is_file():
  if p.name.startswith('._') or p.name in ['.DS_Store','.env','.npmrc']:raise ValueError('Private or platform metadata in source')
  files.append(p)
buffer=io.BytesIO()
with tarfile.open(fileobj=buffer,mode='w',format=tarfile.USTAR_FORMAT) as archive:
 for p in files:
  data=(json.dumps(d,indent=2)+'\n').encode() if p==src/'distribution.json' else p.read_bytes();info=tarfile.TarInfo("package/"+p.relative_to(src).as_posix());info.size=len(data);info.mode=0o644;info.mtime=0
  archive.addfile(info,io.BytesIO(data))
output=Path(args.output_dir).resolve() if args.output_dir else root/'public/download';output.mkdir(parents=True,exist_ok=True)
name=f'soho-sourcing-v{version}.tar.gz'
content=gzip.compress(buffer.getvalue(),mtime=0)
manifest={'product':'soho-sourcing','version':version,'file':name,'sha256':hashlib.sha256(content).hexdigest(),'sizeBytes':len(content),'fileCount':len(files),'releaseStatus':d.get('releaseStatus'),'updateServerUrl':d.get('updateServerUrl')}
archive=output/name
if archive.exists() and archive.read_bytes()!=content:raise ValueError('Refusing to overwrite different release artifact')
archive.write_bytes(content)
(output/f'soho-sourcing-v{version}.json').write_text(json.dumps(manifest,indent=2)+'\n')
print(json.dumps(manifest))
