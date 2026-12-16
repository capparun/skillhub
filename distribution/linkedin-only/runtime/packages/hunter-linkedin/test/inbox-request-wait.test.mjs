import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {withInboxRequestWait} from '../lib/inbox-request-wait.js';
import {getRegistry} from '@jackwener/opencli/registry';
await import('../../../node_modules/@jackwener/opencli/clis/linkedin/inbox.js');
const upstream=getRegistry().get('linkedin/inbox').func;
const url='https://www.linkedin.com/voyager/api/voyagerMessagingGraphQL/graphql?queryId=messengerConversations.abcdef&variables=(mailboxUrn:urn%3Ali%3Afsd_profile%3Atest)';
function fixture({delay=19000,login=false,never=false,fetchError=false}={}){
 let time=0,nav=0,fetches=0,observations=0; const numericWaits=[];
 const page={goto:async()=>{nav++;},wait:async v=>{if(typeof v==='object')time+=v.time*1000;else numericWaits.push(v);},getCookies:async()=>[{name:'JSESSIONID',value:'"fixture"'}],evaluate:async expression=>{
  if(expression.includes('function findMessagingApiUrl')){
   observations++;
   return {session:'fixture',data:vm.runInNewContext(expression,{location:{pathname:login?'/checkpoint/challenge':'/messaging/'},performance:{getEntriesByType:()=>never||time<delay?[]:[{name:url}]},decodeURIComponent})};
  }
  assert.ok(expression.includes('fetchMessagingApi'));fetches++;
  if(fetchError)return {error:'HTTP 500'};
  return {json:{included:[{$type:'com.linkedin.messenger.Conversation',backendUrn:'urn:li:messagingThread:test',title:'Test',lastActivityAt:1}]}};
 }};
 return {page,numericWaits,now:()=>time,counts:()=>({time,nav,fetches,observations})};
}
test('real upstream locator accepts sync mailbox request after delayed render',async()=>{
 const f=fixture();const result=await withInboxRequestWait(upstream,{now:f.now})(f.page,{limit:3});
 assert.equal(result.length,1);assert.equal(result[0].person_name,'Test');
 assert.deepEqual(f.counts(),{time:19000,nav:1,fetches:1,observations:20});
});
test('ready upstream request has no extra sleep',async()=>{
 const f=fixture({delay:0});await withInboxRequestWait(upstream,{now:f.now})(f.page,{limit:3});assert.equal(f.counts().time,0);assert.deepEqual(f.numericWaits,[]);
});
test('timeout stops before API, without navigation retry',async()=>{
 const f=fixture({never:true});await assert.rejects(()=>withInboxRequestWait(upstream,{now:f.now,timeoutMs:2500})(f.page,{limit:3}),e=>e.code==='inbox_not_ready');
 assert.equal(f.counts().nav,1);assert.equal(f.counts().fetches,0);assert.equal(f.counts().time,2500);
});
test('upstream login classification is retained, no wait or fetch',async()=>{
 const f=fixture({login:true});await assert.rejects(()=>withInboxRequestWait(upstream,{now:f.now})(f.page,{limit:3}),/active signed-in/);
 assert.equal(f.counts().observations,1);assert.equal(f.counts().fetches,0);
});
test('API failure is never retried',async()=>{
 const f=fixture({delay:0,fetchError:true});await assert.rejects(()=>withInboxRequestWait(upstream,{now:f.now})(f.page,{limit:3}),/HTTP 500/);assert.equal(f.counts().fetches,1);
});
test('argument rejection happens before navigation',async()=>{
 const f=fixture();await assert.rejects(()=>withInboxRequestWait(upstream)(f.page,{limit:0}),/limit/);assert.equal(f.counts().nav,0);
});
test('transport errors are not retried',async()=>{
 let n=0;const page={evaluate:async()=>{n++;throw new Error('transport');}};
 const fn=withInboxRequestWait(p=>p.evaluate('(function findMessagingApiUrl(){})()'));
 await assert.rejects(()=>fn(page,{}),/transport/);assert.equal(n,1);
});
test('malformed locator cannot masquerade as empty inbox',async()=>{
 const fn=withInboxRequestWait(p=>p.evaluate('(function findMessagingApiUrl(){})()'));
 await assert.rejects(()=>fn({evaluate:async()=>({})},{}),e=>e.code==='invalid_inbox_observation');
});
test('unrelated evaluation is passed through once with original arguments and receiver',async()=>{
 let calls=0;const page={marker:1,evaluate:async function(expr,arg){calls++;assert.equal(this,page);assert.equal(arg,7);return expr;}};
 const fn=withInboxRequestWait(p=>p.evaluate('ordinary expression',7));
 assert.equal(await fn(page,{}),'ordinary expression');assert.equal(calls,1);
});
test('wait transport failure stops polling instead of restarting the page',async()=>{
 let calls=0;const fn=withInboxRequestWait(p=>p.evaluate('(function findMessagingApiUrl(){})()'));
 await assert.rejects(()=>fn({evaluate:async()=>{calls++;return {url:null};},wait:async()=>{throw Error('wait transport failed');}},{}),/wait transport failed/);
 assert.equal(calls,1);
});
test('invocations do not share the readiness budget or result',async()=>{
 const first=fixture({delay:2000}),second=fixture({delay:3000});
 await withInboxRequestWait(upstream,{now:first.now})(first.page,{limit:1});
 await withInboxRequestWait(upstream,{now:second.now})(second.page,{limit:1});
 assert.equal(first.counts().time,2000);assert.equal(second.counts().time,3000);
 assert.equal(first.counts().fetches,1);assert.equal(second.counts().fetches,1);
});
test('nonpositive and unbounded budgets are rejected before execution',()=>{
 for(const timeoutMs of [0,-1,Infinity,NaN])assert.throws(()=>withInboxRequestWait(upstream,{timeoutMs}),RangeError);
});

test('timing reports only phase durations and counts for the pinned upstream flow',async()=>{
 const f=fixture({delay:4000});
 const goto=f.page.goto,evaluate=f.page.evaluate;
 f.page.goto=async()=>{await goto();await f.page.wait({time:1});};
 f.page.evaluate=async expression=>{
  if(expression.includes('function fetchMessagingApi'))await f.page.wait({time:2});
  return evaluate(expression);
 };
 const events=[];
 await withInboxRequestWait(upstream,{now:f.now,onTiming:event=>events.push(event)})(f.page,{limit:3});
 assert.deepEqual(events,[{navigation_ms:1000,locator_ms:3000,locator_observations:4,read_ms:2000,elapsed_ms:6000}]);
});
