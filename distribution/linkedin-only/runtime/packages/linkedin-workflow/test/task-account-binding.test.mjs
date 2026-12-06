import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,access,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {createTask,taskExecute,taskAccountRebind,validateConnectedTaskProfile} from '../src/linkedin/task-store.mjs';
const account={profile:'context1',expected_identity:'Example',expected_profile_url:'https://www.linkedin.com/in/example/'};
const task={task_id:'binding',intent:'people_discovery',criteria:[],target:{count:1,meaning:'candidates'}};
const request={provider:'salesnav',operation:'person.search',account,input:{keywords:'test',limit:1}};
for(const [label,profiles,code] of [['public id',[], 'task_profile_not_found'],['disconnected',[{contextId:'context1',connected:false}],'task_profile_disconnected']]){
 test(`${label} fails before binding or dispatch`,async t=>{
 const directory=await mkdtemp(join(tmpdir(),'task-binding-'));t.after(()=>rm(directory,{recursive:true,force:true}));await createTask({directory,task});let dispatched=false;
 await assert.rejects(taskExecute({directory,task_id:'binding',operation_id:'one',request},{listProfiles:async()=>({profiles}),execute:async()=>{dispatched=true;}}),{code});
 assert.equal(dispatched,false);await assert.rejects(access(join(directory,'account.json')),{code:'ENOENT'});
 });
}
test('blocked operation does not pin task to an unconfirmed identity',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'task-blocked-'));t.after(()=>rm(directory,{recursive:true,force:true}));await createTask({directory,task});
 await taskExecute({directory,task_id:'binding',operation_id:'one',request},{listProfiles:async()=>({profiles:[{contextId:'context1',connected:true}]}),execute:async()=>({status:'blocked',error:{code:'identity_unconfirmed'}})});
 await assert.rejects(access(join(directory,'account.json')),{code:'ENOENT'});
});
test('connected context accepted',async()=>assert.equal(await validateConnectedTaskProfile(account,async()=>({profiles:[{contextId:'context1',connected:true}]})),true));

test('legacy invalid binding is archived after explicit confirmation and new identity check',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'task-rebind-'));t.after(()=>rm(directory,{recursive:true,force:true}));await createTask({directory,task});
 const old={...account,profile:'example-public-id'};await writeFile(join(directory,'account.json'),JSON.stringify(old));
 const input={directory,task_id:'binding',expected_account:old,account,confirm:true};
 const options={linkedinEntry:'/fixture/opencli.mjs',listProfiles:async()=>({profiles:[{contextId:'context1',connected:true}]}),execute:async()=>({status:'completed'})};
 await assert.rejects(taskAccountRebind({...input,confirm:false},options),{code:'task_rebind_confirmation_required'});
 const result=await taskAccountRebind(input,options);assert.equal(result.status,'rebound');assert.deepEqual(JSON.parse(await readFile(result.backup)),old);assert.deepEqual(JSON.parse(await readFile(join(directory,'account.json'))),account);
});
test('successful evidence blocks rebind before identity access',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'task-no-rebind-'));t.after(()=>rm(directory,{recursive:true,force:true}));await createTask({directory,task});
 await taskExecute({directory,task_id:'binding',operation_id:'ok',request},{execute:async()=>({status:'completed'})});
 await assert.rejects(taskAccountRebind({directory,task_id:'binding',expected_account:account,account,confirm:true},{linkedinEntry:'/fixture/opencli.mjs',listProfiles:async()=>{throw Error('must not access');}}),{code:'task_rebind_evidence_requires_new_task'});
});

test('stopped daemon is not misreported as invalid contextId',async()=>{await assert.rejects(validateConnectedTaskProfile(account,async()=>({daemonRunning:false,profiles:[]})),{code:'task_bridge_service_unavailable'});});
