import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {preflightSkills,replaceSkill} from '../../distribution/linkedin-only/skill-install.mjs';
function skill(dir,name,text){fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'SKILL.md'),`---\nname: ${name}\n---\n${text}`);}
test('missing source fails before touching any installed Skill',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'skill-source-'));
 try{skill(path.join(root,'source/a'),'a','new');skill(path.join(root,'target/a'),'a','old');
 assert.throws(()=>preflightSkills(path.join(root,'source'),[path.join(root,'target')],['a','b']),{code:'skill_source_invalid'});
 assert.match(fs.readFileSync(path.join(root,'target/a/SKILL.md'),'utf8'),/old/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('failed copy preserves old Skill; success retains rollback backup',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'skill-copy-'));const source=path.join(root,'source'),dest=path.join(root,'target/a');
 try{skill(source,'a','new');skill(dest,'a','old');
 assert.throws(()=>replaceSkill(source,dest,{copy:()=>{throw Error('copy interrupted');}}));
 assert.match(fs.readFileSync(path.join(dest,'SKILL.md'),'utf8'),/old/);
 const result=replaceSkill(source,dest);
 assert.match(fs.readFileSync(path.join(dest,'SKILL.md'),'utf8'),/new/);
 assert.match(fs.readFileSync(path.join(result.backup,'SKILL.md'),'utf8'),/old/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('pointer or document preparation failure cannot damage installed Skill',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'skill-prepare-'));const source=path.join(root,'source'),dest=path.join(root,'target/a');
 try{skill(source,'a','new');skill(dest,'a','old');
 assert.throws(()=>replaceSkill(source,dest,{prepare:()=>{throw Error('pointer write failed');}}));
 assert.match(fs.readFileSync(path.join(dest,'SKILL.md'),'utf8'),/old/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('later target switch failure restores all earlier Agent directories',async()=>{
 const {replaceSkillSet}=await import('../../distribution/linkedin-only/skill-install.mjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'skill-set-'));const source=path.join(root,'source');
 try{skill(source,'a','new');const items=['workbuddy','claude','agents'].map(agent=>({source,destination:path.join(root,agent,'a')}));
 for(const item of items)skill(item.destination,'a','old');
 let failed=false;
 assert.throws(()=>replaceSkillSet(items,{rename:(a,b)=>{if(!failed&&a.includes('.staging-')&&b===items[1].destination){failed=true;throw Error('second Agent unavailable');}fs.renameSync(a,b);}}),error=>error.rollback.status==='completed');
 for(const item of items)assert.match(fs.readFileSync(path.join(item.destination,'SKILL.md'),'utf8'),/old/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('real installer persists missing-source failure and preserves existing destination',async()=>{
 const {spawnSync}=await import('node:child_process');const {fileURLToPath}=await import('node:url');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'install-failure-log-'));
 try{
  const pkg=path.join(root,'pkg');fs.mkdirSync(pkg);
  const source=fileURLToPath(new URL('../../distribution/linkedin-only/',import.meta.url));
  for(const name of ['install.mjs','skill-install.mjs','install-transaction.mjs','package-root.mjs','update-source.mjs','target-distribution.mjs','process-distribution.mjs','distribution.json'])fs.copyFileSync(path.join(source,name),path.join(pkg,name));
  const target=path.join(root,'skills'),state=path.join(root,'state');skill(path.join(target,'cskh-align'),'cskh-align','preserved');
  const r=spawnSync(process.execPath,[path.join(pkg,'install.mjs'),'--skills-dir',target,'--state-dir',state],{encoding:'utf8',timeout:5000});
  assert.notEqual(r.status,0);assert.match(r.stderr,/Source Skill missing/);
  assert.match(fs.readFileSync(path.join(target,'cskh-align/SKILL.md'),'utf8'),/preserved/);
  const logs=fs.readdirSync(path.join(state,'installation-logs')).filter(name=>name.endsWith('.jsonl'));assert.equal(logs.length,1);
  const events=fs.readFileSync(path.join(state,'installation-logs',logs[0]),'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(events.some(e=>e.stage==='preflight'&&e.status==='failed'&&e.code==='skill_source_invalid'));
  assert.ok(events.some(e=>e.status==='process-exit'&&e.exit_code!==0));
  assert.equal(fs.existsSync(path.join(state,'installations/soho-sourcing.json')),false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('real installer receipt write failure restores every replaced Skill and original receipt',async()=>{
 const {spawnSync}=await import('node:child_process');const {fileURLToPath}=await import('node:url');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'install-receipt-fail-'));
 try{
  const pkg=path.join(root,'pkg'),source=fileURLToPath(new URL('../../distribution/linkedin-only/',import.meta.url));fs.mkdirSync(pkg);
  for(const n of ['install.mjs','skill-install.mjs','install-transaction.mjs','package-root.mjs','update-source.mjs','target-distribution.mjs','process-distribution.mjs'])fs.copyFileSync(path.join(source,n),path.join(pkg,n));
  const manifest=JSON.parse(fs.readFileSync(path.join(source,'distribution.json'),'utf8'));manifest.requirements={plugins:[]};fs.writeFileSync(path.join(pkg,'distribution.json'),JSON.stringify(manifest));
  const target=path.join(root,'skills'),state=path.join(root,'state');
  for(const {id} of manifest.skills){skill(path.join(pkg,'skills',id),id,'new');skill(path.join(target,id),id,'old');}
  fs.mkdirSync(path.join(state,'installations'),{recursive:true});const receipt=path.join(state,'installations/soho-sourcing.json');const originalReceipt=JSON.stringify({product:'soho-sourcing',skillTargets:[target],previous:'preserved'});fs.writeFileSync(receipt,originalReceipt);
  const shim=path.join(root,'fault.cjs');fs.writeFileSync(shim,`const fs=require('node:fs');const original=fs.writeFileSync;fs.writeFileSync=function(p,...args){if(String(p).startsWith(${JSON.stringify(receipt+'.next-')}))throw Object.assign(Error('simulated disk full'),{code:'ENOSPC'});return original.call(this,p,...args);};`);
  const r=spawnSync(process.execPath,['--require',shim,path.join(pkg,'install.mjs'),'--skills-dir',target,'--state-dir',state],{encoding:'utf8',timeout:5000});
  assert.notEqual(r.status,0);assert.match(r.stderr,/simulated disk full/);
  for(const {id} of manifest.skills)assert.match(fs.readFileSync(path.join(target,id,'SKILL.md'),'utf8'),/old/);
  assert.equal(fs.readFileSync(receipt,'utf8'),originalReceipt);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('new and verified legacy backups are kept outside skills discovery',async t=>{
 const {archiveLegacySkillBackups}=await import('../../distribution/linkedin-only/skill-install.mjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'backup-scope-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const skills=path.join(root,'agent','skills'),dest=path.join(skills,'cskh-fixture'),source=path.join(root,'source');
 skill(source,'cskh-fixture','new');skill(dest,'cskh-fixture','old');
 const result=replaceSkill(source,dest);assert.ok(!result.backup.startsWith(skills+path.sep));
 skill(path.join(skills,'cskh-fixture.old-abcdef'),'cskh-fixture','legacy');
 skill(path.join(skills,'other.old-abcdef'),'other','untouched');
 const archived=archiveLegacySkillBackups([skills],['cskh-fixture']);
 assert.equal(archived.moved.length,1);assert.equal(archived.warnings.length,0);
 assert.ok(fs.existsSync(path.join(skills,'other.old-abcdef')));
 assert.deepEqual(fs.readdirSync(skills).sort(),['cskh-fixture','other.old-abcdef']);
});
test('post-commit archive scan failure is only a warning',async()=>{
 const {archiveLegacySkillBackups}=await import('../../distribution/linkedin-only/skill-install.mjs');
 const result=archiveLegacySkillBackups([path.join(os.tmpdir(),'absent-skills-'+Date.now())],['cskh-update']);
 assert.equal(result.moved.length,0);assert.equal(result.warnings.length,1);assert.equal(result.warnings[0].code,'ENOENT');
});
