import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {existsSync,readFileSync} from 'node:fs';
import {dispatchRead,validateTask} from '../../distribution/linkedin-only/runtime/read-task.mjs';
import {withCommandBridge} from '../../distribution/linkedin-only/runtime/command-bridge.mjs';
const profile='example1', state={pid:321,profiles:[{contextId:profile,extensionConnected:true}]};
const identity={logged_in:true,name:'Example',public_id:'account'};
const task={profile,expected_public_id:'account',identity_target:'https://www.linkedin.com/search/results/people/',confirmed:true,
 operation:'profile-read-batch',input:{profile_urls:['https://www.linkedin.com/in/example/'],limit:1,output:tmpdir()}};
const search={...task,operation:'search-plan',input:{confirmed:true,directory:tmpdir(),account:{profile,expected_identity:'Example',expected_profile_url:'https://www.linkedin.com/in/account/'},queries:[{keyword:'Test'}]}};
for(const spec of [task,search])test(spec.operation+' uses one pinned bridge and preserves original command input and exit',async()=>{
 const calls=[];let file,active=0;
 const exit=await dispatchRead(spec,state,async(args,pid,final)=>{
  assert.equal(pid,state.pid);calls.push(args);
  if(!final)return identity;
  file=args[args.indexOf('--input')+1];
  assert.deepEqual(JSON.parse(readFileSync(file)),spec.input);
  assert.ok(args.includes(spec.operation));return 75;
 },()=>active++);
 assert.equal(exit,75);assert.equal(active,2);assert.equal(calls.length,2);
 assert.ok(calls[0].includes('identity-check'));assert.ok(!existsSync(file));
});
test('no unconfirmed, write, foreign account or messaging entry',()=>{
 for(const spec of [{...task,confirmed:false},{...task,operation:'send'},{...task,identity_target:'https://www.linkedin.com/messaging/'},{...search,profile:'different'},{...search,input:{...search.input,confirmed:false}},{...task,input:{...task.input,profile_urls:['https://example.com/']}}])assert.throws(()=>validateTask(spec));
});
test('mismatch, disconnected profile, interruption or pause never dispatch the next step',async()=>{
 for(const data of [{...identity,logged_in:false},{...identity,public_id:'other'},{...identity,name:'Other'},null]){
  let calls=0;
  await assert.rejects(dispatchRead(search,state,async()=>{calls++;return data},()=>{}),{code:'identity_mismatch'});
  assert.equal(calls,1);
 }
 await assert.rejects(dispatchRead(task,{},assert.fail,()=>{}),{code:'profile_not_connected'});
 let checks=0,calls=0;
 await assert.rejects(dispatchRead(task,state,async()=>{calls++;return identity},()=>{if(++checks===2)throw Error('paused')}),/paused/);
 assert.equal(calls,1);
});
test('lost external task daemon is not replaced',async()=>{
 const old=process.env.HUNTER_LINKEDIN_TASK_PID;
 try{
  process.env.HUNTER_LINKEDIN_TASK_PID='321';
  for(const s of [{running:false},{running:true,pid:322}])
   await assert.rejects(withCommandBridge({inspect:async()=>s,start:assert.fail,run:assert.fail}),{code:'bridge_session_lost'});
 }finally{if(old===undefined)delete process.env.HUNTER_LINKEDIN_TASK_PID;else process.env.HUNTER_LINKEDIN_TASK_PID=old}
});
