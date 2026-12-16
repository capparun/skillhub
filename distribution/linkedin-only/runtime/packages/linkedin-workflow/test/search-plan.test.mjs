import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createTask,taskStatus} from '../src/linkedin/task-store.mjs';
import {searchPlan} from '../src/linkedin/search-plan.mjs';
const row = id => ({name:id,url:`https://www.linkedin.com/in/${id}/`,identity_status:'named'});
const receipt = results => ({status:'completed',data:{results},coverage:{stop_reason:'page_limit'}});
async function setup(t,queries=2,budgets={}) {
 const directory=await mkdtemp(join(tmpdir(),'search-plan-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 await createTask({directory,task:{task_id:'test',intent:'people_discovery',criteria:[],target:{count:10,meaning:'candidates'},budgets}});
 return {directory,task_id:'test',plan_id:'one',confirmed:true,account:{profile:'ctx',expected_identity:'Test',expected_profile_url:'https://www.linkedin.com/in/test/'},queries:Array.from({length:queries},(_,i)=>({keyword:'query'+i,limit:3,max_pages:1})),max_results:10,max_seconds:60};
}
const options={linkedinEntry:'/fixture/opencli.mjs',listProfiles:async()=>({profiles:[{contextId:'ctx',connected:true}]})};
test('single query uses existing gateway contract and records task receipt',async t=>{
 const input=await setup(t,1);let calls=0;
 const result=await searchPlan(input,{...options,execute:async(req,opt)=>{calls++;assert.equal(req.operation,'person.search');assert.equal(req.input.max_pages,1);assert.ok(opt.timeoutMs<=60000);return receipt([row('a')]);}});
 assert.equal(calls,1);assert.equal(result.counts.named,1);assert.equal((await taskStatus(input)).operations.length,1);
});
test('group results retain actual filter contract and page selection evidence',async t=>{
 const input=await setup(t,1);
 const contract={applications:[{field:'location',method:'keyword_expansion',exact_field_filter:false}]};
 const observations=[{page:1,selected:[],source:'visible_dom'}];
 const warnings=[{code:'page_not_fully_observed',page:1}];
 const opts={...options,execute:async()=>({status:'completed',data:{results:[row('a')],filter_contract:contract,filter_observations:observations,observation_warnings:warnings}})};
 const result=await searchPlan(input,opts);
 assert.deepEqual(result.groups[0].filter_contract,contract);
 assert.deepEqual(result.groups[0].filter_observations,observations);
 assert.deepEqual(result.groups[0].observation_warnings,warnings);
 assert.deepEqual((await searchPlan(input,opts)).groups[0].filter_contract,contract);
});
test('missing filter evidence stays unknown in group results',async t=>{
 const input=await setup(t,1);
 const result=await searchPlan(input,{...options,execute:async()=>receipt([row('a')])});
 assert.equal(result.groups[0].filter_contract,null);
 assert.equal(result.groups[0].filter_observations,null);
});
test('cross-query dedup, replay makes zero platform calls, changed plan rejects',async t=>{
 const input=await setup(t);let calls=0;const opts={...options,execute:async()=>receipt(++calls===1?[row('a')]:[row('a'),row('b')])};
 const result=await searchPlan(input,opts);assert.equal(result.counts.named,2);assert.deepEqual(result.groups.map(g=>g.new_unique),[1,1]);
 assert.equal((await searchPlan(input,opts)).replayed,true);assert.equal(calls,2);
 await assert.rejects(searchPlan({...input,max_results:9},opts),{code:'search_plan_id_conflict'});
});
test('result limit bounds dispatch and stops next query',async t=>{
 const input={...await setup(t),max_results:1};let calls=0;
 const result=await searchPlan(input,{...options,execute:async(req)=>{calls++;assert.equal(req.input.limit,1);return receipt([row('a')]);}});
 assert.equal(calls,1);assert.equal(result.stop_reason,'result_limit');
});
test('plan deadline bounds gateway timeout and prevents next dispatch',async t=>{
 const input=await setup(t);let time=0,calls=0;
 const result=await searchPlan(input,{...options,now:()=>time,execute:async()=>{calls++;time=60001;return receipt([row('a')]);}});
 assert.equal(calls,1);assert.equal(result.stop_reason,'time_budget');
});
test('partial interruption preserves rows and stops without retry',async t=>{
 const input=await setup(t);let calls=0;
 const result=await searchPlan(input,{...options,execute:async()=>{calls++;return {status:'partial',data:{results:[row('a')],interruption:'timeout'},resume:{cursor:'x'}};}});
 assert.equal(calls,1);assert.equal(result.counts.named,1);assert.equal(result.stop_reason,'operation_interrupted');assert.ok(result.groups[0].resume);
});
test('anonymous references and observations never become named candidates',async t=>{
 const input=await setup(t,1);
 const result=await searchPlan(input,{...options,execute:async()=>receipt([{name:'',id:'ACo123',identity_status:'unresolved'},{name:'LinkedIn Member'}])});
 assert.equal(result.counts.named,0);assert.equal(result.counts.anonymous_references,1);assert.equal(result.counts.unkeyed_observations,1);
});
test('missing confirmation prevents all calls',async t=>{
 const input=await setup(t);await assert.rejects(searchPlan({...input,confirmed:false},options),{code:'search_confirmation_required'});
});
test('task page budget remains enforced',async t=>{
 const input=await setup(t,2,{max_pages:1});let calls=0;
 const result=await searchPlan(input,{...options,execute:async()=>{calls++;return receipt([row('a')]);}});
 assert.equal(calls,1);assert.equal(result.groups[1].error.code,'task_page_budget_exhausted');
});
test('account connection failure dispatches nothing',async t=>{
 const input=await setup(t);let calls=0;
 const result=await searchPlan(input,{...options,listProfiles:async()=>({daemonRunning:false,profiles:[]}),execute:async()=>{calls++;}});
 assert.equal(calls,0);assert.equal(result.groups[0].error.code,'task_bridge_service_unavailable');
});
test('crashed plan cannot resume silently',async t=>{
 const input=await setup(t);await mkdir(join(input.directory,'search-plans'));await writeFile(join(input.directory,'search-plans/one.planned.json'),JSON.stringify({fingerprint:createHash('sha256').update(JSON.stringify(input)).digest('hex')}));
 await assert.rejects(searchPlan(input,options),{code:'search_plan_outcome_unknown'});
});

test('duplicates consume list budget; no extra search to replace them',async t=>{
 const input={...await setup(t,3),max_results:2};let calls=0;
 const result=await searchPlan(input,{...options,execute:async()=>{calls++;return receipt([row('a')]);}});
 assert.equal(calls,2);assert.equal(result.counts.observed_rows,2);assert.equal(result.counts.named,1);assert.equal(result.stop_reason,'zero_new_named');assert.deepEqual(result.queries_not_executed,['query2']);
});
test('anonymous-only first group stops expansion but is not declared rate limited',async t=>{
 const input=await setup(t);let calls=0;
 const result=await searchPlan(input,{...options,execute:async()=>{calls++;return receipt([{id:'ACo123',name:'',identity_status:'unresolved'}]);}});
 assert.equal(calls,1);assert.equal(result.stop_reason,'zero_new_named');assert.equal(result.counts.anonymous_references,1);
});
test('all queries finishing does not claim exhaustive platform coverage',async t=>{
 const input=await setup(t,1);const result=await searchPlan(input,{...options,execute:async()=>({...receipt([row('a')]),status:'partial',resume:{cursor:'cursor'}})});
 assert.equal(result.plan_completed,true);assert.equal(result.search_coverage,'bounded_not_exhaustive');assert.equal(result.groups[0].status,'partial');
});

test('spaced Linked In Member placeholder is not a named candidate',async t=>{
 const input=await setup(t,1);const result=await searchPlan(input,{...options,execute:async()=>receipt([{name:'Linked In Member',id:'ACo456'}])});
 assert.equal(result.counts.named,0);assert.equal(result.stop_reason,'zero_new_named');
});

test('concurrent identical plans dispatch only once',async t=>{
 const input=await setup(t,1);let release;const wait=new Promise(r=>release=r);let entered;const ready=new Promise(r=>entered=r);let calls=0;
 const opts={...options,execute:async()=>{calls++;entered();await wait;return receipt([row('a')]);}};
 const first=searchPlan(input,opts);await ready;
 await assert.rejects(searchPlan(input,opts),{code:'search_plan_outcome_unknown'});
 release();await first;assert.equal(calls,1);assert.equal((await searchPlan(input,opts)).replayed,true);
});

// Fresh-directory acceptance: callers supply an approved plan, not task internals.
test('approved search creates its missing task and replays without dispatch',async t=>{
 const input=await setup(t,1);input.directory=join(input.directory,'fresh','task');let calls=0;
 const opts={...options,execute:async()=>{calls++;return receipt([row('a')]);}};
 const result=await searchPlan(input,opts);
 assert.equal(result.counts.named,1);
 const task=(await taskStatus(input)).task;
 assert.equal(task.intent,'people_discovery');
 assert.deepEqual(task.budgets,{max_operations:1,max_pages:1,max_elapsed_seconds:60});
 assert.equal((await searchPlan(input,opts)).replayed,true);assert.equal(calls,1);
});
test('unconfirmed fresh plan creates no directory',async t=>{
 const input=await setup(t,1);input.directory=join(input.directory,'fresh');
 await assert.rejects(searchPlan({...input,confirmed:false},options),{code:'search_confirmation_required'});
 const {stat}=await import('node:fs/promises');await assert.rejects(stat(input.directory),{code:'ENOENT'});
});

test('missing ledger in nonempty workspace cannot reset budgets',async t=>{
 const input=await setup(t,1);input.directory=join(input.directory,'lost');await mkdir(input.directory);
 await writeFile(join(input.directory,'prior.result.json'),'{}');let calls=0;
 await assert.rejects(searchPlan(input,{...options,execute:async()=>{calls++;}}),{code:'task_ledger_missing_in_nonempty_directory'});
 assert.equal(calls,0);
});
test('fresh plan with invalid query cannot create task or dispatch',async t=>{
 const input=await setup(t,1);input.directory=join(input.directory,'invalid');input.queries[0].max_pages=0;
 await assert.rejects(searchPlan(input,options),{code:'invalid_search_query'});
 const {stat}=await import('node:fs/promises');await assert.rejects(stat(input.directory),{code:'ENOENT'});
});
