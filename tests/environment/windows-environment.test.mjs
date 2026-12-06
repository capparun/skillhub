import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ensureWindowsBridge,inspectWindowsEnvironment,prepareWindowsBrowser} from '../../distribution/linkedin-only/runtime/windows-environment.mjs';
import {taskXml,inspectTask,registerAndStartTask} from '../../distribution/linkedin-only/runtime/windows-task.mjs';
const binding={sid:'S-1-5-21-1001',node:'C:\\Node\\node.exe',daemon:'C:\\Hunter\\runtime\\node_modules\\@jackwener\\opencli\\dist\\src\\daemon.js'};
test('native XML uses current interactive user, no elevation or script policy',()=>{const xml=taskXml(binding);assert.equal(inspectTask(xml,binding),'matched');assert.ok(xml.includes('LeastPrivilege'));assert.ok(!/PowerShell|Bypass|Password/.test(xml));});
test('upgrades detect stale Node and foreign installation',()=>{const xml=taskXml(binding);assert.equal(inspectTask(xml,{...binding,node:'C:\\New\\node.exe'}),'node_path_mismatch');assert.equal(inspectTask(xml,{...binding,daemon:'C:\\Other\\daemon.js'}),'installation_path_mismatch');});
test('XML escaping and untrusted task fail closed',()=>{const b={...binding,node:'C:\\A&B\\node.exe'};assert.equal(inspectTask(taskXml(b),b),'matched');assert.equal(inspectTask(taskXml(binding).replace('LeastPrivilege','HighestAvailable'),binding),'unrecognized');assert.throws(()=>taskXml({...binding,node:'relative'}));});
test('healthy daemon never invokes launcher',async()=>{const state=await ensureWindowsBridge({probe:async()=>({status:'ready',pid:1,extensionConnected:true}),start:()=>{throw Error('must not run');}});assert.equal(state.pid,1);});
test('34 second startup is awaited and launch occurs once',async()=>{let t=0,starts=0;const state=await ensureWindowsBridge({probe:async()=>t>=34000?{status:'ready',pid:2,extensionConnected:true}:null,start:()=>{starts++;return {status:'starting'};},now:()=>t,sleep:async ms=>{t+=ms;}});assert.equal(starts,1);assert.equal(t,34000);assert.equal(state.status,'ready');});
test('deadline returns starting without retry',async()=>{let t=0,starts=0;const state=await ensureWindowsBridge({probe:async()=>null,start:()=>{starts++;return {status:'starting'};},now:()=>t,sleep:async ms=>{t+=ms;},waitMs:1000});assert.equal(starts,1);assert.equal(state.status,'starting');assert.equal(state.ready,false);});
test('occupied invalid port cannot launch',async()=>{let starts=0;const state=await ensureWindowsBridge({probe:async()=>{throw Error('Unexpected service');},start:()=>{starts++;}});assert.equal(starts,0);assert.equal(state.status,'failed');});
test('task permission denied stops',async()=>{const state=await ensureWindowsBridge({probe:async()=>null,start:()=>({status:'needs_user_action',reason:'task_registration_failed'})});assert.equal(state.status,'needs_user_action');});
test('extension disconnected is distinct from daemon absent',async()=>{const state=await prepareWindowsBrowser({probe:async()=>({status:'ready',extensionConnected:false})});assert.equal(state.reason,'extension_not_connected');});
test('query access denied never registers or runs',()=>{const calls=[];const state=registerAndStartTask({runtime:'C:\\Hunter\\runtime',node:binding.node,systemRoot:'C:\\Windows',io:{existsSync:()=>true},run:(file,args)=>{calls.push(args);return args[0]==='/user'?{status:0,stdout:binding.sid}:{status:0x80070005};}});assert.equal(state.reason,'startup_permission_denied');assert.equal(calls.length,2);});
test('matching existing task runs once, no registration',()=>{const calls=[];const state=registerAndStartTask({runtime:'C:\\Hunter\\runtime',node:binding.node,systemRoot:'C:\\Windows',io:{existsSync:()=>true},run:(file,args)=>{calls.push(args);return {status:0,stdout:args[0]==='/user'?binding.sid:args[0]==='/Query'?taskXml(binding):''};}});assert.equal(state.status,'starting');assert.equal(calls.filter(a=>a[0]==='/Run').length,1);assert.equal(calls.filter(a=>a[0]==='/Create').length,0);});
test('Node upgrade updates only matching installation and reads back before run',()=>{const calls=[];let changed=false;const state=registerAndStartTask({runtime:'C:\\Hunter\\runtime',node:binding.node,systemRoot:'C:\\Windows',io:{existsSync:()=>true},run:(file,args)=>{calls.push(args);if(args[0]==='/Change')changed=true;return {status:0,stdout:args[0]==='/user'?binding.sid:args[0]==='/Query'?taskXml({...binding,node:changed?binding.node:'C:\\Old\\node.exe'}):''};}});assert.equal(state.status,'starting');assert.deepEqual(calls.map(a=>a[0]),['/user','/Query','/Change','/Query','/Run']);});
test('different installation is never overwritten',()=>{const calls=[];const state=registerAndStartTask({runtime:'C:\\Hunter\\runtime',node:binding.node,systemRoot:'C:\\Windows',io:{existsSync:()=>true},run:(file,args)=>{calls.push(args);return {status:0,stdout:args[0]==='/user'?binding.sid:taskXml({...binding,daemon:'C:\\Other\\daemon.js'})};}});assert.equal(state.reason,'installation_path_mismatch');assert.equal(calls.length,2);});
test('new task registration uses XML, no force, then starts once',()=>{const calls=[];let xml='';const io={existsSync:()=>true,mkdtempSync:()=>'/tmp/fake-hunter-task',writeFileSync:(_p,s)=>{xml=s;},rmSync:()=>{}};const state=registerAndStartTask({runtime:'C:\\Hunter\\runtime',node:binding.node,systemRoot:'C:\\Windows',io,run:(_file,args)=>{calls.push(args);return args[0]==='/user'?{status:0,stdout:binding.sid}:args[0]==='/Query'?{status:0x80070002}:{status:0};}});assert.equal(state.status,'starting');assert.deepEqual(calls.map(a=>a[0]),['/user','/Query','/Create','/Run']);assert.ok(!calls.flat().includes('/F'));assert.ok(xml.includes('InteractiveToken'));});
test('existing task cannot run extra actions or parallel instances',()=>{assert.equal(inspectTask(taskXml(binding).replace('</Actions>','<SendEmail/></Actions>'),binding),'unrecognized');assert.equal(inspectTask(taskXml(binding).replace('IgnoreNew','Parallel'),binding),'unrecognized');});
test('read-only inspection reuses healthy service with no launcher permissions',async()=>{const result=await inspectWindowsEnvironment({probe:async()=>({status:'ready',pid:20104,extensionConnected:true})});assert.equal(result.action,'reuse');assert.equal(result.launcher_checked,false);assert.equal(result.pid,20104);});
test('missing service is needs_start, not permission denied',async()=>{const result=await inspectWindowsEnvironment({probe:async()=>null});assert.equal(result.status,'needs_start');assert.equal(result.launcher_checked,false);});
test('probe error is not misreported as missing scheduler permissions',async()=>{const result=await inspectWindowsEnvironment({probe:async()=>{throw Error('port occupied');}});assert.equal(result.reason,'bridge_probe_failed');});
test('reuse-only verifier handles daemon disappearing without starting tasks',async()=>{let calls=0;const result=await ensureWindowsBridge({probe:async()=>null,start:()=>{calls++;return {status:'needs_start',reason:'reuse_only_no_start_allowed'};}});assert.equal(result.status,'needs_start');assert.equal(calls,1);});
import {bridgeRecoveryPlan} from '../../distribution/linkedin-only/runtime/windows-environment.mjs';
test('normal browser preflight never starts tasks when daemon is absent',async()=>{const state=await prepareWindowsBrowser({probe:async()=>null});assert.equal(state.status,'needs_start');assert.equal(state.next_action,'use_approved_installation_recovery');assert.equal(state.launcher_checked,false);});
test('recovery plan uses fixed CLI task lifetime without user window',async()=>{const plan=await bridgeRecoveryPlan({inspect:async()=>({status:'needs_start'})});assert.equal(plan.automatic_start,false);assert.equal(plan.changes_made,false);assert.deepEqual(plan.recovery.args,['profile','list']);assert.deepEqual(plan.recovery.possible_changes,['start_owned_child_until_command_finishes']);assert.equal(plan.recovery.requires_scheduled_task,false);assert.equal(plan.recovery.agent_execution_allowed,true);});
test('healthy service requires no recovery plan',async()=>{const plan=await bridgeRecoveryPlan({inspect:async()=>({status:'ready',pid:20104})});assert.equal(plan.recovery,null);});
test('disconnected daemon is reusable transport, not business-ready',async()=>{
 const state=await inspectWindowsEnvironment({probe:async()=>({pid:7,extensionConnected:false,profiles:[]})});
 assert.equal(state.running,true);assert.equal(state.bridge_ready,true);assert.equal(state.runtime_ready,false);
 assert.equal(state.status,'needs_user_action');assert.equal(state.host_permission,'not_checked');
 assert.equal(state.account_status,'not_checked');assert.ok(state.observed_at);assert.match(state.endpoint,/127\.0\.0\.1:19825/);
});
test('connected per-profile evidence works when aggregate flag is false',async()=>{
 const state=await inspectWindowsEnvironment({probe:async()=>({pid:7,extensionConnected:false,profiles:[{contextId:'a',connected:true}]})});
 assert.equal(state.runtime_ready,true);assert.equal(state.account_status,'not_checked');
});
test('absent service does not claim host denial',async()=>{
 const plan=await bridgeRecoveryPlan({inspect:()=>inspectWindowsEnvironment({probe:async()=>null})});
 assert.equal(plan.environment.host_permission,'not_checked');assert.equal(plan.recovery.blocked_by_host,undefined);
 assert.equal(plan.recovery.host_block_observed,false);assert.ok(plan.recovery.if_blocked_by_host);
});
test('probe failure preserves unknown running state and never claims disconnected',async()=>{
 const state=await inspectWindowsEnvironment({probe:async()=>{throw Error('timeout');}});
 assert.equal(state.running,null);assert.equal(state.status,'failed');assert.equal(state.host_permission,'not_checked');
});
test('daemon appears before extension: waits without a second launch',async()=>{
 let t=0,starts=0;
 const result=await ensureWindowsBridge({probe:async()=>t<1000?null:{pid:9,extensionConnected:t>=34000},
 start:()=>{starts++;return {status:'starting'};},now:()=>t,sleep:async ms=>{t+=ms;}});
 assert.equal(result.runtime_ready,true);assert.equal(t,34000);assert.equal(starts,1);
});
test('existing disconnected daemon waits but never restarts',async()=>{
 let t=0;
 const result=await ensureWindowsBridge({probe:async()=>({pid:9,extensionConnected:false}),start:()=>{throw Error('must not launch');},
 now:()=>t,sleep:async ms=>{t+=ms;},waitMs:1000});
 assert.equal(result.status,'needs_user_action');assert.equal(result.reason,'extension_not_connected');assert.equal(result.started,false);
});
test('explicit persistent runtime is passed to launcher unchanged',async()=>{
 let seen,t=0;
 await ensureWindowsBridge({runtime:'C:\\Hunter\\runtime',probe:async()=>null,start:({runtime})=>{seen=runtime;return {status:'needs_user_action',reason:'denied'};},now:()=>t});
 assert.equal(seen,'C:\\Hunter\\runtime');
});
test('launch latency consumes overall wait budget',async()=>{
 let t=0;
 const result=await ensureWindowsBridge({probe:async()=>null,start:()=>{t=40000;return {status:'starting'};},now:()=>t,sleep:async ms=>{t+=ms;}});
 assert.equal(t,60000);assert.equal(result.reason,'startup_pending');
});

test('explicit blacklist is terminal and never falls back',()=>{
 const calls=[];
 const state=registerAndStartTask({runtime:'C:\\Hunter\\runtime',node:binding.node,systemRoot:'C:\\Windows',io:{existsSync:()=>true},run:(_f,args)=>{
 calls.push(args);return args[0]==='/user'?{status:0,stdout:binding.sid}:{status:null,error:Object.assign(Error('Program Blacklist: schtasks.exe'),{code:'EPERM'})};
 }});
 assert.equal(state.reason,'host_policy_blocked');assert.equal(state.host_block_observed,true);assert.equal(state.retry_allowed,false);
 assert.equal(state.next_action,'contact_host_administrator_no_retry');assert.equal(calls.length,2);
});
test('EPERM alone does not prove program blacklist',()=>{
 const state=registerAndStartTask({runtime:'C:\\Hunter\\runtime',node:binding.node,systemRoot:'C:\\Windows',io:{existsSync:()=>true},run:(_f,args)=>args[0]==='/user'?{status:0,stdout:binding.sid}:{status:null,error:Object.assign(Error('EPERM'),{code:'EPERM'})}});
 assert.equal(state.reason,'startup_permission_denied');assert.equal(state.host_block_observed,false);assert.equal(state.retry_allowed,false);
});
