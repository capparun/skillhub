import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {resolveInstallTargets,resolveInstallationTargets} from '../../distribution/linkedin-only/target-distribution.mjs';
test('repeated target flags retain all unique directories',()=>{const r=resolveInstallTargets(['--skills-dir','/a','--skills-dir','/b','--skills-dir','/a'],{});assert.deepEqual(r.skillRoots,['/a','/b']);});
test('upgrade inherits receipt despite Agent environment and rejects narrowing',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'scope-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const targets=['wb','claude','agents'].map(n=>path.join(root,n));
 fs.mkdirSync(path.join(root,'installations'));fs.writeFileSync(path.join(root,'installations/soho-sourcing.json'),JSON.stringify({product:'soho-sourcing',skillTargets:targets}));
 assert.deepEqual(resolveInstallationTargets(['--state-dir',root],'soho-sourcing',{WORKBUDDY_AGENT:'1'}).skillRoots,targets);
 assert.throws(()=>resolveInstallationTargets(['--state-dir',root,'--skills-dir',targets[0]],'soho-sourcing',{}),{code:'installation_scope_change'});
 assert.deepEqual(resolveInstallationTargets(['--state-dir',root,...targets.flatMap(p=>['--skills-dir',p])],'soho-sourcing',{}).skillRoots,targets);
});

for (const [serverUrl,failSummary] of [[null,false],['https://private.example',false],[null,true]]) test(`actual installer preserves targets and source (${serverUrl}, summary failure=${failSummary})`,async t=>{
 const {spawnSync}=await import('node:child_process');const {fileURLToPath}=await import('node:url');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'multi-install-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const pkg=path.join(root,'pkg'),state=path.join(root,'state'),targets=['wb','claude','agents'].map(n=>path.join(root,n));fs.mkdirSync(pkg);fs.mkdirSync(path.join(state,'installations'),{recursive:true});
 const source=fileURLToPath(new URL('../../distribution/linkedin-only/',import.meta.url));
 for(const n of ['install.mjs','skill-install.mjs','install-transaction.mjs','package-root.mjs','update-source.mjs','target-distribution.mjs','process-distribution.mjs'])fs.copyFileSync(path.join(source,n),path.join(pkg,n));
 fs.writeFileSync(path.join(pkg,'distribution.json'),JSON.stringify({product:'soho-sourcing',updateServerUrl:'https://hunterskill.zeabur.app',version:'9.9.9',skills:[{id:'cskh-fixture'}],requirements:{plugins:[]}}));
 for(const dir of [path.join(pkg,'skills'),...targets]){fs.mkdirSync(path.join(dir,'cskh-fixture'),{recursive:true});fs.writeFileSync(path.join(dir,'cskh-fixture/SKILL.md'),'---\nname: cskh-fixture\n---\n'+(dir.includes('/pkg/')?'new':'old'));}
 fs.writeFileSync(path.join(state,'installations/soho-sourcing.json'),JSON.stringify({product:'soho-sourcing',skillTargets:targets,serverUrl,version:'9.9.8',stateTarget:state,updateCredential:serverUrl?'secret-never-log':null}));
 const preload=path.join(root,'log-fault.cjs');
 fs.writeFileSync(preload,`const fs=require('node:fs');const original=fs.appendFileSync;fs.appendFileSync=function(file,data,...args){if(String(data).includes('installation_summary')){const e=new Error('injected log failure');e.code='ENOSPC';throw e;}return original.call(this,file,data,...args);};`);
 const r=spawnSync(process.execPath,[...(failSummary?['--require',preload]:[]),path.join(pkg,'install.mjs'),'--state-dir',state],{encoding:'utf8',timeout:5000});assert.equal(r.status,0,r.stderr);
 for(const dir of targets)assert.match(fs.readFileSync(path.join(dir,'cskh-fixture/SKILL.md'),'utf8'),/new/);
 const receipt=JSON.parse(fs.readFileSync(path.join(state,'installations/soho-sourcing.json')));
 assert.deepEqual(receipt.skillTargets,targets);assert.equal(receipt.serverUrl,serverUrl??'https://hunterskill.zeabur.app');assert.equal(receipt.updateCredential,serverUrl?'secret-never-log':null);
 const logNames=fs.readdirSync(path.join(state,'installation-logs')).filter(name=>name.endsWith('.jsonl'));
 assert.equal(logNames.length,1);
 const logText=fs.readFileSync(path.join(state,'installation-logs',logNames[0]),'utf8');
 assert.ok(!logText.includes('secret-never-log'));
 const events=logText.trim().split('\n').map(line=>JSON.parse(line));
 const before=events.find(e=>e.event==='installation_targets_before');
 const after=events.find(e=>e.event==='installation_targets_after');
 assert.deepEqual(before.previous,{version:'9.9.8',stateTarget:state,skillTargets:targets});
 assert.deepEqual(after.installed,{version:'9.9.9',stateTarget:state,skillTargets:targets});
 if(failSummary){
  assert.equal(events.at(-1).event,'installation_targets_after');
  assert.match(r.stderr,/installation_log_warning/);
 }else{
  assert.equal(events.at(-1).event,'installation_summary');
  assert.equal(events.at(-1).outcome,'succeeded');
  assert.equal(events.at(-1).skill_target_count,3);
 }
 assert.match(r.stdout,/installation_summary/);

});
