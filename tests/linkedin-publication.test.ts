import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {requireLinkedinAcceptance} from '../src/lib/server/linkedin-publication';
const release={product:'soho-sourcing',version:'9.9.9',sha256:'a'.repeat(64)};
test('admin publish rejects missing evidence without affecting other products',()=>{
 assert.throws(()=>requireLinkedinAcceptance(release,'/nonexistent'),{code:'acceptance_required'});
 assert.doesNotThrow(()=>requireLinkedinAcceptance({...release,product:'gllue-only'},'/nonexistent'));
});
test('admin publish verifies same artifact and evidence bytes',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'acceptance-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const dir=path.join(root,'acceptance','soho-sourcing',release.sha256);fs.mkdirSync(dir,{recursive:true});
 const bytes=Buffer.from('fixture receipt'),hash=createHash('sha256').update(bytes).digest('hex');
 const runs=Object.fromEntries(['mac','windows'].map(p=>[p,{status:'passed',real_machine:true,package_sha256:release.sha256,checks:{installation:'passed',environment:'passed',business_read:'passed'},evidence_file:p+'.json',evidence_sha256:hash}]));
 Object.assign(runs.windows.checks,{upgrade:'passed',successive_calls_ready:'passed',plan_confirmation:'passed',search:'passed',profile_evidence:'passed',result_delivery:'passed'});
 Object.assign(runs.windows,{external_window_starts:0,manual_security_changes:0,unplanned_technical_interventions:0,temporary_browser_scripts:0});
 for(const p of ['mac','windows'])fs.writeFileSync(path.join(dir,p+'.json'),bytes);
 fs.writeFileSync(path.join(dir,'acceptance.json'),JSON.stringify({schemaVersion:1,product:release.product,version:release.version,package_sha256:release.sha256,runs}));
 assert.doesNotThrow(()=>requireLinkedinAcceptance(release,root));
 fs.writeFileSync(path.join(dir,'windows.json'),'changed');
 assert.throws(()=>requireLinkedinAcceptance(release,root),{code:'acceptance_required'});
});
