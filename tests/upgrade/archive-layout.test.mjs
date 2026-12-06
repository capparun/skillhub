import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {findPackageRoot} from '../../distribution/linkedin-only/package-root.mjs';
// Reproduce the reported legacy directory-only lookup, not a full old-updater run.
const legacyRoot=dir=>fs.readdirSync(dir).map(n=>path.join(dir,n)).find(p=>fs.statSync(p).isDirectory()&&fs.existsSync(path.join(p,'install.mjs')));
for(const version of ['2.1.29','2.1.30'])test(`actual archive ${version}: legacy and current root lookup`,t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'linkedin-layout-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 execFileSync('tar',['-xzf',fileURLToPath(new URL(`../../public/download/soho-sourcing-v${version}.tar.gz`,import.meta.url)),'-C',dir]);
 const current=findPackageRoot(dir);
 assert.equal(JSON.parse(fs.readFileSync(path.join(current,'distribution.json'))).version,version);
 if(version==='2.1.29')assert.equal(legacyRoot(dir),undefined);
 else {
  assert.equal(legacyRoot(dir),current);
  assert.deepEqual(fs.readdirSync(dir),['package']);
  for(const file of ['install.mjs','doctor.mjs','update.mjs','skills/cskh-update/SKILL.md','skills/cskh-linkedin/SKILL.md'])assert.ok(fs.existsSync(path.join(current,file)));
 }
});
