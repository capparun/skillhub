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
test('one local background partial retains evidence and continues approved groups only',async t=>{
 const input=await setup(t);input.queries[0].anonymousPolicy='continue';
 let calls=0;
 const result=await searchPlan(input,{...options,execute:async()=>++calls===1?
 {status:'partial',data:{results:[row('one')],stop_reason:'background_dom_only',interruption:null},coverage:{stop_reason:'background_dom_only'}}:receipt([row('two')])});
 assert.equal(calls,2);assert.equal(result.status,'partial');assert.equal(result.plan_completed,true);
 assert.equal(result.groups[0].stop_reason,'background_dom_only');assert.equal(result.counts.named,2);
});
test('distinguishes cards from unique named profile handoffs',async t=>{
 const input=await setup(t,1);
 const r=await searchPlan(input,{...options,execute:async()=>({status:'partial',data:{page_observations:[{cards_inspected:10,named_people:3}],results:[row('a'),row('a'),{...row('b'),url:'https://example.org/in/b/'}]}})});
 assert.deepEqual([r.funnel.cards,r.funnel.named,r.funnel.valid_profile_rows,r.funnel.ready_for_dedup,r.funnel.shortfall],[10,3,2,1,9]);
});

test('network priority counts valid unique profiles and stops before fallback',async t=>{
 const x=await setup(t,3);x.target_valid=2;
 x.queries.forEach((q,i)=>q.connection=i?'1st':'2nd');
 const seen=[];
 const r=await searchPlan(x,{...options,execute:async req=>{
   seen.push(req.input.keyword);
   return receipt(seen.length===1?[row('Alice'),row('alice'),row('ACo123')]:[row('Bob')]);
 }});
 assert.deepEqual(seen,['query1','query2']);assert.equal(r.stop_reason,'target_reached');
 assert.equal(r.funnel.ready_for_dedup,2);assert.equal(r.effective_results.length,2);
});
test('two no-gain supplement pages stop only that keyword; cumulative rows counted once',async t=>{
 const x=await setup(t,2);x.target_valid=3;
 x.queries.forEach(q=>Object.assign(q,{connection:'2nd',max_pages:3}));
 let n=0;
 const r=await searchPlan(x,{...options,execute:async req=>{
   n++;const rows=req.input.keyword==='query0'?Array.from({length:n},(_,i)=>row('ACo'+i)):[row('bob')];
   return {...receipt(rows),resume:req.input.keyword==='query1'?null:{...req,operation:'search.next',input:{...req.input,cursor:join(x.directory,'cursor'+n)}}};
 }});
 assert.equal(r.groups[1].no_gain_stop,true);assert.equal(r.groups[2].keyword,'query1');
 assert.equal(r.funnel.shortfall,2);assert.equal(r.status,'partial');assert.equal(r.counts.observed_rows,3);
});
test('network strategy stops on challenge even with results',async t=>{
 const x=await setup(t);x.target_valid=1;x.queries.forEach(q=>q.connection='1st');
 const r=await searchPlan(x,{...options,execute:async()=>({...receipt([row('bob')]),error:{code:'challenge'}})});
 assert.equal(r.queries_executed,1);assert.equal(r.stop_reason,'operation_interrupted');
});

for(const variant of ['anonymous','missing','different_order','named_second','first_degree','interrupted']){
 test('second page early stop: '+variant,async t=>{
  const x=await setup(t,1);x.target_valid=10;x.max_results=30;
  Object.assign(x.queries[0],{connection:variant==='first_degree'?'1st':'2nd',limit:30,max_pages:3,evidence:true});
  let page=0;
  const rows=[];
  const r=await searchPlan(x,{...options,execute:async()=>{
   page++;
   const chunk=Array.from({length:10},(_,i)=>page===1&&i<3?row('user'+i):{identity_status:'unresolved',name:'',card_evidence:{raw_lines:['LinkedIn Member']}});
   if(page===1&&variant==='different_order')chunk.reverse();
   if(page===2&&variant==='missing')delete chunk[1].card_evidence;
   if(page===2&&variant==='named_second')chunk[3]=row('next');
   rows.push(...chunk);
   return {status:'partial',data:{stop_reason:'page_limit',results:rows.slice(),page_observations:[{page,cards_inspected:10,named_people:chunk.filter(v=>v.name).length,unresolved_cards:0}],interruption:page===2&&variant==='interrupted'?{code:'challenge'}:null},resume:{input:{cursor:join(x.directory,String(page))}}};
  }});
  assert.equal(page,['anonymous','interrupted'].includes(variant)?2:3);
  assert.equal(r.groups[1].strategy_stop==='second_page_anonymous',variant==='anonymous');
  if(variant==='interrupted')assert.equal(r.stop_reason,'operation_interrupted');
 });
}
