import {test} from 'node:test';
import assert from 'node:assert/strict';
import {withCommandBridge} from '../../distribution/linkedin-only/runtime/command-bridge.mjs';
test('a missing bridge is started inside the operation and cleaned afterward',async()=>{
 let active=false,starts=0,stops=0;
 const result=await withCommandBridge({
  inspect:async()=>active?{status:'ready',running:true,runtime_ready:true,pid:42}:{status:'needs_start',running:false},
  start:async()=>{starts++;active=true;return {pid:42,stop:async()=>{stops++;active=false;}};},
  run:async state=>{assert.equal(state.pid,42);return 'done';}
 });
 assert.equal(result.value,'done');assert.equal(starts,1);assert.equal(stops,1);assert.equal(active,false);
});
test('a healthy external bridge is reused and never stopped',async()=>{
 const result=await withCommandBridge({inspect:async()=>({status:'ready',running:true,runtime_ready:true,pid:44}),start:()=>{throw Error('must not start');},run:async()=>3});
 assert.equal(result.value,3);assert.equal(result.started,false);
});
test('host startup rejection is terminal with one attempt',async()=>{
 let starts=0;await assert.rejects(()=>withCommandBridge({inspect:async()=>({running:false}),start:async()=>{starts++;throw Object.assign(Error('denied'),{code:'EPERM'});},run:()=>assert.fail('must not run')}),{code:'EPERM'});assert.equal(starts,1);
});
test('probe failure never launches',async()=>{
 await assert.rejects(()=>withCommandBridge({inspect:async()=>({status:'failed',detail:'foreign service'}),start:()=>assert.fail(),run:()=>assert.fail()}),{code:'bridge_probe_failed'});
});
test('startup timeout cleans owned child without executing work',async()=>{
 let stopped=0;await assert.rejects(()=>withCommandBridge({waitMs:0,inspect:async()=>({running:false}),start:async()=>({pid:42,stop:async()=>stopped++}),run:()=>assert.fail()}),{code:'bridge_start_timeout'});assert.equal(stopped,1);
});
test('operation failure still cleans owned child',async()=>{
 let active=false,stopped=0;await assert.rejects(()=>withCommandBridge({pollMs:1,inspect:async()=>active?{running:true,runtime_ready:true,pid:42}:{running:false},start:async()=>{active=true;return {pid:42,stop:async()=>stopped++};},run:async()=>{throw Error('operation failed');}}),/operation failed/);assert.equal(stopped,1);
});
test('another scoped operation cannot borrow an expiring bridge',async()=>{
 await assert.rejects(()=>withCommandBridge({inspect:async()=>({running:true,runtime_ready:true,pid:42}),owned:async()=>true,start:()=>assert.fail(),run:()=>assert.fail()}),{code:'bridge_session_busy'});
});
test('port ownership change stops only the owned child',async()=>{
 let reads=0,stopped=0;await assert.rejects(()=>withCommandBridge({pollMs:1,inspect:async()=>++reads===1?{running:false}:{running:true,runtime_ready:true,pid:99},start:async()=>({pid:42,stop:async()=>stopped++}),run:()=>assert.fail()}),{code:'bridge_owner_mismatch'});assert.equal(stopped,1);
});
test('abort during startup cleans up without retry',async()=>{
 const controller=new AbortController();let stopped=0;
 await assert.rejects(()=>withCommandBridge({signal:controller.signal,inspect:async()=>({running:false}),start:async()=>{controller.abort();return {pid:42,stop:async()=>stopped++};},run:()=>assert.fail()}),{name:'AbortError'});assert.equal(stopped,1);
});
test('an authorized nested command reuses the outer bridge without cleanup',async()=>{
 const result=await withCommandBridge({inspect:async()=>({running:true,runtime_ready:true,pid:42}),owned:async()=>true,borrowed:async()=>true,start:()=>assert.fail(),run:async()=>7});
 assert.equal(result.started,false);assert.equal(result.value,7);
});
test('a lost inherited bridge does not automatically start another',async()=>{
 const old=process.env.HUNTER_COMMAND_BRIDGE_LEASE;process.env.HUNTER_COMMAND_BRIDGE_LEASE='inherited';
 try{await assert.rejects(()=>withCommandBridge({inspect:async()=>({running:false}),start:()=>assert.fail(),run:()=>assert.fail()}),{code:'bridge_session_lost'});}finally{if(old===undefined)delete process.env.HUNTER_COMMAND_BRIDGE_LEASE;else process.env.HUNTER_COMMAND_BRIDGE_LEASE=old;}
});
test('lifecycle reports start readiness and verified owned cleanup without leaking lease',async()=>{
 let active=false;const events=[];
 await withCommandBridge({pollMs:1,onLifecycle:event=>events.push(event),inspect:async()=>({running:active,runtime_ready:active,pid:active?42:undefined}),start:async()=>{active=true;return {pid:42,lease:{token:'SECRET'},stop:async()=>{active=false;}};},run:async()=>1});
 assert.deepEqual(events.map(e=>e.phase),['ready','finished']);
 assert.equal(events[0].action,'start');assert.equal(events[0].started,true);assert.equal(events[1].cleanup,'owned_child_stopped');assert.equal(events[1].outcome,'callback_returned');
 assert.ok(!JSON.stringify(events).includes('SECRET'));
});
test('lifecycle records reuse without claiming cleanup or cold start',async()=>{
 const events=[];await withCommandBridge({onLifecycle:e=>events.push(e),inspect:async()=>({running:true,runtime_ready:true,pid:44}),start:()=>assert.fail(),run:async()=>1});
 assert.equal(events[0].action,'reuse');assert.equal(events[1].cleanup,'not_owned');assert.equal(events[1].started,false);
});
test('lifecycle records operation failure and cleanup failure truthfully',async()=>{
 let active=false;const events=[];
 await assert.rejects(()=>withCommandBridge({pollMs:1,onLifecycle:e=>events.push(e),inspect:async()=>({running:active,runtime_ready:active,pid:42}),start:async()=>{active=true;return {pid:42,stop:async()=>{throw Object.assign(Error('cleanup'),{code:'cleanup_failed'});}};},run:async()=>{throw Error('business');}}),/cleanup/);
 assert.equal(events.at(-1).outcome,'failed');assert.equal(events.at(-1).cleanup,'failed');assert.equal(events.at(-1).error_code,'cleanup_failed');
});

test('a healthy legacy daemon is rejected before dispatch without replacing it',async()=>{
 await assert.rejects(()=>withCommandBridge({
  expectedVersion:'2.1.0',
  inspect:async()=>({status:'ready',running:true,runtime_ready:true,pid:44,daemonVersion:'2.0.2'}),
  start:()=>assert.fail('external daemon must be left alone'),
  run:()=>assert.fail('legacy daemon must not receive browser work')
 }),{code:'bridge_version_mismatch',message:/2\.0\.2/});
});

test('a matching daemon is reused',async()=>{
 const result=await withCommandBridge({
  expectedVersion:'2.1.0',
  inspect:async()=>({status:'ready',running:true,runtime_ready:true,pid:44,daemonVersion:'2.1.0'}),
  start:()=>assert.fail('matching daemon should be reused'),
  run:async()=>true
 });
 assert.equal(result.started,false);
 assert.equal(result.value,true);
});

test('a ready child is inspected before the first polling delay',async()=>{
 let active=false,probes=0;
 const result=await withCommandBridge({
  waitMs:0,
  inspect:async()=>{probes++;return {running:active,runtime_ready:active,pid:active?42:undefined};},
  start:async()=>{active=true;return {pid:42,stop:async()=>{active=false;}};},
  run:async()=>true
 });
 assert.equal(result.value,true);assert.equal(probes,2);assert.equal(active,false);
});

test('waits for module loading before probing, still checks HTTP and records cleanup',async()=>{
 let loaded=false,probes=0;const events=[];
 await withCommandBridge({onLifecycle:e=>events.push(e),inspect:async()=>{
   if(++probes===1)return {running:false};
   assert.ok(loaded);return {running:true,runtime_ready:true,pid:72};
 },start:async()=>({pid:72,waitForLoad:async ms=>{assert.ok(ms>0);loaded=true;},stop:async()=>{}}),run:async()=>1});
 assert.equal(events[0].timings.probes,2);
 assert.equal(events[0].timings.run_ms,null);
 for(const k of ['initial_probe_ms','launch_ms','daemon_seen_ms','run_ms','cleanup_ms'])assert.ok(Number.isFinite(events[1].timings[k]));
});
