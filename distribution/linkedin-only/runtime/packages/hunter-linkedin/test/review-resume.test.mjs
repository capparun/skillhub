import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {runProfileBatch} from '../profile-read-batch.js';
import {withProfileLock} from '../../linkedin-workflow/src/profile-lock.mjs';
import {clearPause,readState} from '../../linkedin-workflow/src/review-state.mjs';

test('resume retains account cooldown, skips completed people, serializes work and stops all new tasks after warning',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'review-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const account='test'+process.pid;
  const urls=Array.from({length:10},(_,i)=>'https://www.linkedin.com/in/person-'+i+'/');
  let clock=1000;
  const waits=[],seen=[];
  const opts={accountProfile:account,stateRoot:root,outputDir:path.join(root,'task'),urls,
    now:()=>clock,sleep:async ms=>{waits.push(ms); clock+=ms;},onProgress:()=>{},
    pacer:{delayBefore:i=>({ms:i===3?60000:1000,kind:i===3?'group_pause':'gap'})},
    readProfile:async (url,visit)=>{visit();seen.push(url);return {profile_url:url,about:'observed'};}};
  await runProfileBatch({...opts,urls:urls.slice(0,3)});
  const limited=await runProfileBatch({...opts,budgetMs:10000});
  assert.equal(limited.summary.stopped,'time_budget');
  assert.equal(seen.length,3);
  await runProfileBatch({...opts,urls:urls.slice(0,4)});
  assert.equal(waits.at(-1),60000);
  assert.deepEqual(seen,urls.slice(0,4));
  const faulty=await runProfileBatch({...opts,readProfile:async()=>{
    await assert.rejects(runProfileBatch(opts),{code:'profile_busy'});
    throw Object.assign(Error('rate limited'),{code:'rate_limited'});
  }});
  assert.equal(faulty.summary.stopped,'rate_limited');
  await assert.rejects(runProfileBatch({...opts,outputDir:path.join(root,'other')}),{code:'account_paused'});
  await assert.rejects(withProfileLock(account,()=>assert.fail('dispatched'),undefined,{stateRoot:root}),{code:'account_paused'});
  assert.equal(readState(account,'activity',root).page_visits,4);
  const pause=readState(account,'pause',root);
  assert.throws(()=>clearPause(account,'old',root));
  clearPause(account,pause.revision,root);
  await withProfileLock(account,()=>{},undefined,{stateRoot:root});
});

test('fresh processes resume 200 synthetic profiles without any LinkedIn access',async t=>{
  const {spawnSync}=await import('node:child_process');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'review-200-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const context='offline'+process.pid;
  const moduleUrl=new URL('../profile-read-batch.js',import.meta.url).href;
  const child=`
    import {runProfileBatch} from ${JSON.stringify(moduleUrl)};
    const [root,account,end]=process.argv.slice(1);
    const urls=Array.from({length:Number(end)},(_,i)=>'https://www.linkedin.com/in/fixture-'+i+'/');
    const result=await runProfileBatch({urls,accountProfile:account,stateRoot:root,outputDir:root+'/task',
      onProgress:()=>{},now:()=>1000,sleep:async()=>{},pacer:{delayBefore:()=>({ms:1,kind:'gap'})},
      readProfile:async (url,visit)=>{visit();return {profile_url:url,about:'synthetic'};}});
    console.log(JSON.stringify(result.summary));
  `;
  for (const count of [3,10,30,50,70,90,110,130,150,170,190,200]) {
    const run=spawnSync(process.execPath,['--input-type=module','-e',child,root,context,String(count)],{encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
    const summary=JSON.parse(run.stdout);
    assert.equal(summary.account_activity.attempts,count);
    assert.equal(summary.account_activity.page_visits,count);
    assert.equal(summary.results_total,count);
  }
});

test('default ordinary gap includes exactly the requested endpoints',async()=>{
  const {createPacer}=await import('../lib/pacing.js');
  assert.equal(createPacer({random:()=>0}).delayBefore(1).ms,5000);
  assert.equal(createPacer({random:()=>0.9999999}).delayBefore(1).ms,15000);
});


test('short batch breaks replace the ordinary gap and preserve the schedule on resume',async()=>{
  const {createPacer}=await import('../lib/pacing.js');
  const schedule={groupEvery:6,restEvery:30};
  for(const [random,gap,group,rest] of [[()=>0,5000,20000,30000],[()=>0.9999999,15000,30000,45000]]){
    const p=createPacer({random,schedule});
    assert.deepEqual(p.delayBefore(5),{ms:gap,kind:'gap'});
    assert.deepEqual(p.delayBefore(6),{ms:group,kind:'group_pause'});
    assert.deepEqual(p.delayBefore(30),{ms:rest,kind:'rest'});
    assert.deepEqual(createPacer({random,schedule:p.schedule}).delayBefore(30),p.delayBefore(30));
  }
});

test('interrupted recovery rejects incomplete or busy adapter session evidence',async()=>{
 const {assertRecoverySessionsIdle}=await import('../review-account.js');
 const ready={daemonRunning:true,extensionConnected:true,contextId:'p',sessions:[]};
 assert.doesNotThrow(()=>assertRecoverySessionsIdle(ready,'p'));
 for (const value of [{...ready,extensionConnected:false},{...ready,extensionSessionsSupported:false},{...ready,contextId:'other'}])
  assert.throws(()=>assertRecoverySessionsIdle(value,'p'),/recovery_session_status_unavailable/);
 for (const session of [{surface:'adapter',inFlight:true},{surface:'adapter',inFlight:false,activeLease:{}},{surface:'adapter',inFlight:false,activeLease:null,lifecycle:'ephemeral'},{surface:'adapter'}])
  assert.throws(()=>assertRecoverySessionsIdle({...ready,sessions:[session]},'p'),/recovery_session_busy/);
});

test('interrupted recovery checks process identity while retaining legacy compatibility',async()=>{
 const {assertInterruptedProcessStopped}=await import('../review-account.js');
 const opts={hostname:'host',probe:()=>{}};
 assert.doesNotThrow(()=>assertInterruptedProcessStopped({},opts));
 assert.throws(()=>assertInterruptedProcessStopped({in_flight_pid:12,in_flight_host:'host'},opts),/recovery_process_running/);
 assert.throws(()=>assertInterruptedProcessStopped({in_flight_pid:12,in_flight_host:'other'},opts),/recovery_process_status_unavailable/);
 assert.doesNotThrow(()=>assertInterruptedProcessStopped({in_flight_pid:12,in_flight_host:'host'},{...opts,probe:()=>{throw Object.assign(Error(),{code:'ESRCH'});}}));
});

test('process inspection permission errors do not permit interrupted recovery',async()=>{
 const {assertInterruptedProcessStopped}=await import('../review-account.js');
 assert.throws(()=>assertInterruptedProcessStopped({in_flight_pid:123,in_flight_host:'host'},{
  hostname:'host',probe:()=>{throw Object.assign(Error('permission denied'),{code:'EPERM'});}
 }),{code:'EPERM'});
});

test('malformed session entries cannot be interpreted as idle',async()=>{
 const {assertRecoverySessionsIdle}=await import('../review-account.js');
 const ready={daemonRunning:true,extensionConnected:true,contextId:'p'};
 for (const session of [null,{}, {surface:'unknown'}])
  assert.throws(()=>assertRecoverySessionsIdle({...ready,sessions:[session]},'p'),/recovery_session_status_unavailable/);
});

test('recovery allows slow local startup and fails closed with distinct diagnostics', async()=>{
 const {inspectSessions}=await import('../review-account.js');
 const ready={daemonRunning:true,extensionConnected:true,contextId:'p',sessions:[]};
 const reply=data=>({status:0,stdout:JSON.stringify({ok:true,data})});
 let calls=0;
 inspectSessions('p',(_,args,opts)=>{
   calls++;
   assert.equal(opts.timeout,45000);
   assert.equal(opts.windowsHide,true);
   assert.deepEqual(args.slice(1),['browser','session','list','--profile','p']);
   return reply(ready);
 });
 assert.equal(calls,1);
 for(const [result,reason] of [
   [{error:{code:'ETIMEDOUT'},status:null},/timeout/],
   [{status:1},/child_exit/],
   [{status:0,stdout:'bad'},/invalid_json/],
   [reply({...ready,contextId:'q'}),/status_unavailable/],
   [reply({...ready,extensionConnected:false}),/status_unavailable/],
   [reply({...ready,sessions:[{surface:'adapter',inFlight:true}]}),/session_busy/]
 ]) assert.throws(()=>inspectSessions('p',()=>result),reason);
});
