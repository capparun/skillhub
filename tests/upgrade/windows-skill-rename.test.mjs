import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {replaceSkillSet} from '../../distribution/linkedin-only/skill-install.mjs';
function fixture(t,count=7){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'windows-skills-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const items=Array.from({length:count},(_,i)=>({source:path.join(root,'source','skill-'+i),destination:path.join(root,'agent-'+Math.floor(i/7),'skills','skill-'+i)}));
 for(const [i,item] of items.entries())for(const [dir,body] of [[item.source,'new'],[item.destination,'old']]){fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'SKILL.md'),`---\nname: skill-${i}\n---\n${body}`);fs.writeFileSync(path.join(dir,'pointer.json'),JSON.stringify({body}));}
 return items;
}
test('transient Windows EPERM on sixth Skill succeeds with bounded retries',t=>{
 const items=fixture(t);let failures=0;const events=[];
 const result=replaceSkillSet(items,{platform:'win32',sleep:()=>{},onEvent:e=>events.push(e),rename:(a,b)=>{
  if(a===items[5].destination&&failures++<2)throw Object.assign(Error('simulated Windows refusal'),{code:'EPERM',syscall:'rename',errno:-4048});fs.renameSync(a,b);
 }});
 assert.equal(result.length,7);assert.equal(failures,3);assert.equal(events.filter(e=>e.event==='rename_retry').length,2);
 for(const item of items)assert.match(fs.readFileSync(path.join(item.destination,'SKILL.md'),'utf8'),/new/);
});
test('persistent Windows EPERM on sixth Skill restores all prior bytes and reports diagnostics',t=>{
 const items=fixture(t);const before=items.map(x=>fs.readFileSync(path.join(x.destination,'SKILL.md'),'utf8'));let failures=0;
 assert.throws(()=>replaceSkillSet(items,{platform:'win32',sleep:()=>{},rename:(a,b)=>{
  if(a===items[5].destination){failures++;throw Object.assign(Error('persistent refusal'),{code:'EPERM',syscall:'rename',errno:-4048});}fs.renameSync(a,b);
 }}),error=>{
  assert.equal(error.code,'EPERM');assert.equal(error.rollback.status,'completed');assert.equal(error.renameDiagnostic.attempt,5);assert.equal(error.renameDiagnostic.source,items[5].destination);assert.equal(error.renameDiagnostic.sourceState.exists,true);assert.equal(error.renameDiagnostic.destinationState.exists,false);return true;
 });
 assert.equal(failures,5);
 for(const [i,item] of items.entries()){assert.equal(fs.readFileSync(path.join(item.destination,'SKILL.md'),'utf8'),before[i]);assert.equal(JSON.parse(fs.readFileSync(path.join(item.destination,'pointer.json'))).body,'old');}
});

import {renameWithRetry,preflightSkillMoves} from '../../distribution/linkedin-only/skill-install.mjs';
import {installationTransaction} from '../../distribution/linkedin-only/install-transaction.mjs';
test('persistent sixth-skill failure leaves runtime, receipt, pointers and all three targets consistent',t=>{
 const items=fixture(t,21),root=path.dirname(path.dirname(items[0].source));
 const runtime=path.join(root,'runtime'),backup=path.join(root,'runtime.old'),receipt=path.join(root,'receipt.json');
 fs.mkdirSync(backup);fs.writeFileSync(path.join(backup,'version'),'old');fs.mkdirSync(runtime);fs.writeFileSync(path.join(runtime,'version'),'new');fs.writeFileSync(receipt,'old receipt');
 const tx=installationTransaction({platform:'win32',sleep:()=>{}});tx.directory(runtime,backup);tx.file(receipt);
 assert.throws(()=>replaceSkillSet(items,{platform:'win32',sleep:()=>{},rename:(a,b)=>{
  if(a===items[5].destination)throw Object.assign(Error('locked'),{code:'EPERM'});fs.renameSync(a,b);
 }}),error=>error.rollback.status==='completed');
 assert.equal(tx.rollback().status,'completed');assert.equal(fs.readFileSync(receipt,'utf8'),'old receipt');assert.equal(fs.readFileSync(path.join(runtime,'version'),'utf8'),'old');
 for(const item of items){assert.match(fs.readFileSync(path.join(item.destination,'SKILL.md'),'utf8'),/old/);assert.equal(JSON.parse(fs.readFileSync(path.join(item.destination,'pointer.json'))).body,'old');}
});
test('nonretryable and ambiguous errors never overwrite or repeat moves',t=>{
 const items=fixture(t,1),source=items[0].destination,target=path.join(path.dirname(source),'target');
 for(const code of ['EXDEV','ENOENT']){let calls=0;assert.throws(()=>renameWithRetry(source,target,{platform:'win32',sleep:()=>{},rename:()=>{calls++;throw Object.assign(Error(code),{code});}}));assert.equal(calls,1);}
 fs.mkdirSync(target);let calls=0;assert.throws(()=>renameWithRetry(source,target,{platform:'win32',rename:()=>calls++}),{code:'EEXIST'});assert.equal(calls,0);
});
test('preflight probes archive move without modifying live Skill content',t=>{
 const items=fixture(t,1);const root=path.dirname(items[0].destination);const before=fs.readFileSync(path.join(items[0].destination,'SKILL.md'),'utf8');
 const events=[];preflightSkillMoves([root],{onEvent:e=>events.push(e)});
 assert.equal(fs.readFileSync(path.join(items[0].destination,'SKILL.md'),'utf8'),before);assert.deepEqual(fs.readdirSync(root),['skill-0']);assert.equal(events[0].operation,'skill_move_preflight');
});
test('failed Windows retry also preserves rollback failure diagnostics',t=>{
 const items=fixture(t,2);let step=0;
 assert.throws(()=>replaceSkillSet(items,{platform:'win32',sleep:()=>{},rename:(a,b)=>{
  if(a===items[1].destination || (a===items[0].destination&&step>1))throw Object.assign(Error('locked'),{code:'EPERM'});
  step++;fs.renameSync(a,b);
 }}),error=>{assert.equal(error.rollback.status,'failed');assert.equal(error.rollback.failures[0].diagnostic.attempt,5);return true;});
});

import {spawnSync} from 'node:child_process';
test('real installer persists sixth-skill Windows refusal and original receipts survive',t=>{
 const items=fixture(t),root=path.dirname(path.dirname(items[0].source)),pkg=path.join(root,'pkg'),state=path.join(root,'state'),skillsRoot=path.dirname(items[0].destination);
 fs.mkdirSync(pkg);fs.mkdirSync(path.join(state,'installations'),{recursive:true});
 for(const name of ['install.mjs','skill-install.mjs','install-transaction.mjs','package-root.mjs','update-source.mjs','target-distribution.mjs','process-distribution.mjs'])fs.copyFileSync(new URL('../../distribution/linkedin-only/'+name,import.meta.url),path.join(pkg,name));
 fs.cpSync(path.join(root,'source'),path.join(pkg,'skills'),{recursive:true});
 fs.writeFileSync(path.join(pkg,'distribution.json'),JSON.stringify({product:'soho-sourcing',version:'9.9.9',updateServerUrl:'https://hunterskill.zeabur.app',skills:items.map((_,i)=>({id:'skill-'+i})),requirements:{plugins:[]}}));
 const receipt=path.join(state,'installations','soho-sourcing.json'),original=JSON.stringify({product:'soho-sourcing',version:'2.1.24',serverUrl:null,skillTargets:[skillsRoot],stateTarget:state});fs.writeFileSync(receipt,original);
 const shim=path.join(root,'fault.cjs');fs.writeFileSync(shim,`const fs=require('node:fs');Object.defineProperty(process,'platform',{value:'win32'});Atomics.wait=()=>{};const rename=fs.renameSync;fs.renameSync=(a,b)=>{if(a===${JSON.stringify(items[5].destination)})throw Object.assign(Error('fixture sixth Skill EPERM'),{code:'EPERM',errno:-4048,syscall:'rename'});return rename(a,b)};`);
 const result=spawnSync(process.execPath,['--require',shim,path.join(pkg,'install.mjs'),'--state-dir',state],{encoding:'utf8',timeout:10000});
 assert.equal(result.status,1,result.stderr);assert.equal(fs.readFileSync(receipt,'utf8'),original);
 for(const item of items){assert.match(fs.readFileSync(path.join(item.destination,'SKILL.md'),'utf8'),/old/);assert.equal(JSON.parse(fs.readFileSync(path.join(item.destination,'pointer.json'))).body,'old');}
 const logRoot=path.join(state,'installation-logs'),events=fs.readFileSync(path.join(logRoot,fs.readdirSync(logRoot)[0]),'utf8').trim().split('\n').map(JSON.parse);
 const failed=events.find(e=>e.status==='failed');assert.equal(failed.diagnostic.attempt,5);assert.equal(failed.local_rollback.status,'completed');assert.equal(failed.rollback.status,'completed');assert.equal(failed.stage,'skills');assert.ok(failed.stage_elapsed_ms>=0);
 assert.equal(events.filter(e=>e.event==='rename_retry'&&e.source===items[5].destination).length,4);
});
