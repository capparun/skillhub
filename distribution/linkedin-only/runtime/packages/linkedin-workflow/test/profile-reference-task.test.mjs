import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createTask,taskStatus,taskRecovery} from '../src/linkedin/task-store.mjs';

for (const detailStatus of ['completed','partial']) test(`task merges anonymous list and ${detailStatus} detail without double-counting coverage`,async t=>{
 const directory=await mkdtemp(join(tmpdir(),'reference-task-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const task={task_id:'fixture',intent:'people_discovery',criteria:[],target:{count:1,meaning:'candidates'},coverage:{mode:'target_only',min_unique_people:1}};
 await createTask({directory,task});
 const alias='https://www.linkedin.com/in/ACoFixture/';
 const canonical='https://www.linkedin.com/in/fixture/';
 const observations=[
  {operation:'person.search',row:{id:'ACoFixture',url:alias,profile_reference:'ACoFixture',identity_status:'unresolved',name:''}},
  {operation:'person.read',row:{url:canonical,name:'Fixture',profile_reference:'ACoFixture',identity_resolution:{requested_url:alias,observed_reference:'ACoFixture',url:canonical,name:'Fixture',status:'resolved'}}},
 ];
 for(const [index,observation] of observations.entries()){
  await writeFile(join(directory,`${index}.planned.json`),JSON.stringify({time:`2026-11-09T00:00:0${index}Z`,request:{provider:'linkedin',operation:observation.operation,input:{}}}));
  await writeFile(join(directory,`${index}.result.json`),JSON.stringify({status:index===1?detailStatus:'completed',data:{results:[observation.row]}}));
 }
 const state=await taskStatus({directory,task_id:task.task_id});
 assert.equal(state.unique_count,1);
 assert.equal(state.list_coverage.unique_people,1);
 assert.equal(state.entities[0].name,'Fixture');
 assert.equal(state.entities[0].observations.length,2);
 const recovery=await taskRecovery({directory,task_id:task.task_id});
 assert.equal(recovery.completed.length,detailStatus==='completed'?1:0);
 assert.equal(recovery.pending.length,detailStatus==='completed'?0:1);
 assert.deepEqual(state.entities[0].aliases,[alias.slice(0,-1)]);
});
