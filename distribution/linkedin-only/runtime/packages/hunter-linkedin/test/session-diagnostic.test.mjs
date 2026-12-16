import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectFailedSession} from '../lib/session-diagnostic.js';
import {requiresEnvironment} from '../../../environment-policy.mjs';
const page={contextId:'local',session:'own'};
const error=()=>Object.freeze(Object.assign(Error('timeout'),{code:'command_result_unknown'}));
test('only inspect owned adapter metadata once, never start a bridge',async()=>{
 const e=error();
 let calls=0;
 const result=await inspectFailedSession(page,e,async(_,args,opts)=>{
   calls++;
   assert.deepEqual(args.slice(1),['browser','session','list','--profile','local','--surface','adapter']);
   assert.equal(requiresEnvironment({site:'browser',name:'session',args}),false);
   assert.equal(opts.timeout,2500);
   const own={...page,surface:'adapter',ownership:'owned',inFlight:true,activeLease:{pid:12},tabs:[{url:'private'}]};
   return {stdout:JSON.stringify({ok:true,data:{contextId:'local',daemonRunning:true,extensionConnected:true,sessions:[{...own,session:'other',inFlight:false},own]}})};
 });
 assert.equal(calls,1);
 assert.deepEqual(result,{status:'observed',in_flight:true,active_lease:true,tab_count:1,ownership:'owned',idle_deadline:null});
 assert.equal(await inspectFailedSession(page,e,()=>assert.fail()),result);
});
test('missing, wrong profile or failing inspection never authorizes replay',async()=>{
 for(const [data,status] of [[{contextId:'local',daemonRunning:true,extensionConnected:true,sessions:[]},'not_observed'],[{contextId:'other',sessions:[]},'unavailable'],[null,'unavailable']]){
  const snapshot=await inspectFailedSession(page,error(),async()=>{
   if(!data) throw Error('offline');
   return {stdout:JSON.stringify({ok:true,data})};
  });
  assert.deepEqual(snapshot,{status});
 }
});
test('no diagnostic for restrictions or ordinary parser errors',async()=>{
 for(const code of ['account_restricted','AUTH_REQUIRED','parser_miss']){
   assert.equal(await inspectFailedSession(page,{code},()=>assert.fail()),undefined);
 }
});
