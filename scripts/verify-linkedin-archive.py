"""Check the committed release independently of the working tree."""
import argparse, hashlib, json, pathlib, re, subprocess, sys, tempfile

def git(*args):
    return subprocess.check_output(['git', *args])

def require(ok, label):
    if not ok:
        raise SystemExit('archive mismatch: ' + label)

p = argparse.ArgumentParser()
p.add_argument('version')
p.add_argument('--ref')
p.add_argument('--remote', action='store_true')
args = p.parse_args()
v = args.version
require(re.fullmatch(r'\d+\.\d+\.\d+', v), 'version')
tag = 'refs/tags/soho-sourcing-v' + v
branch = 'refs/heads/codex/linkedin-' + v + '-release'
commit = git('rev-parse', '--verify', '--end-of-options', (args.ref or tag) + '^{commit}').decode().strip()
base = 'soho-sourcing-v' + v
def read(path):
    return git('show', commit + ':' + path)

m = json.loads(read('public/download/' + base + '.json'))
name = base + '.tar.gz'
require((m['product'], m['version'], m['file'], m['releaseStatus']) ==
        ('soho-sourcing', v, name, 'stable'), 'manifest')
blob = read('public/download/' + name)
require(hashlib.sha256(blob).hexdigest() == m['sha256'] and len(blob) == m['sizeBytes'], 'package')
require(m['sha256'] in read('docs/releases/linkedin-' + v + '.md').decode(), 'release record')
with tempfile.TemporaryDirectory() as tmp:
    build = 'scripts/build-linkedin-release.py'
    subprocess.run(['tar','-xf','-','-C',tmp], check=True, input=git(
        'archive', commit, 'distribution/linkedin-only', build, 'scripts/sync-linkedin-skills.mjs'))
    subprocess.run([sys.executable, build, '--candidate', '--version', v, '--server-url',
                    m['updateServerUrl'], '--output-dir', tmp + '/out'], cwd=tmp, check=True)
    require((pathlib.Path(tmp)/'out'/name).read_bytes() == blob, 'source rebuild')
if args.remote:
    refs = {k:h for h,k in (line.split() for line in git('ls-remote','origin',branch,tag,tag+'^{}').decode().splitlines())}
    require(refs.get(branch) == refs.get(tag+'^{}') == commit and
            refs.get(tag) == git('rev-parse',tag).decode().strip(), 'remote branch and annotated tag')
print('verified', commit, m['sha256'])
