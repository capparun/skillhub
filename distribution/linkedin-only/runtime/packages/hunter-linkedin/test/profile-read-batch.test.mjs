import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runProfileBatch, readProfileFromPage, withDetailPage, trackPageVisits, createDetailPagePool} from '../profile-read-batch.js';
import {anchorSectionUrl, experienceText, normalizeEducationRows} from '../lib/anchor-sections.js';
import {PACING_PRESETS, createPacer} from '../lib/pacing.js';

const url=id=>`https://www.linkedin.com/in/${id}/`;
const row=id=>({profile_url:url(id),name:`Person ${id}`,headline:'Teacher',location:'Sichuan, China',about:'About text',experience:'Experience text',education:'Education text',services:'',featured:''});
const readRow=async value=>row(value.split('/in/')[1].replace(/\//g,''));

function fakePage({fatalAt}={}){
 const calls={goto:[],wait:[],scroll:[],evaluate:[]};
 return {calls,goto:async u=>{calls.goto.push(u);},wait:async s=>{calls.wait.push(s);},autoScroll:async o=>{calls.scroll.push(o);},
  evaluate:async script=>{
   calls.evaluate.push(script);
   const current=calls.goto.at(-1)??'';
   if(String(script).includes('nameReady'))return {nameReady:true,sections:'111',loading:false};
   if(String(script).includes('section_excerpt'))return {url:current,heading_found:true,candidate_count:1};
   if(String(script).includes('education_rows')){
    const id=current.match(/\/in\/([^/]+)\//)?.[1]??'';
    return {education_rows:[{rank:1,school:`School ${id}`,degree:'MA',date_range:'2010 – 2012',start_date:'2010',end_date:'2012',description:'',raw_text:`School ${id} | MA`}],section_text:`School ${id} | MA`};
   }
   if(String(script).includes('document.title'))return fatalAt&&current.endsWith(`/in/${fatalAt}/`)?{url:`${current}login`,title:'LinkedIn Login'}:{url:current,title:'LinkedIn'};
   const id=current.match(/\/in\/([^/]+)\//)?.[1];
   return row(id);
  }};
}
test('reads several profiles sequentially through one page session and writes a checkpoint',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const page=fakePage();
 const {rows,summary}=await runProfileBatch({page,urls:[url('a'),url('b'),url('c')],outputDir:dir,waitSeconds:0});
 const edu=id=>`https://www.linkedin.com/in/${id}/details/education/`;
 assert.deepEqual(page.calls.goto,[url('a'),edu('a'),url('b'),edu('b'),url('c'),edu('c')]);
 assert.equal(rows.length,3);
 assert.equal(rows[1].name,'Person b');
 assert.equal(rows[1].education,'School b | MA');
 assert.equal(rows[1].education_items[0].school,'School b');
 // This fixture deliberately has no experience adapter.
 assert.equal(summary.read_ok,0);
 assert.deepEqual(rows[0].incomplete_sections,['experience']);
 assert.equal(summary.results_total,3);
 const lines=readFileSync(join(dir,'checkpoint.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
 assert.deepEqual(lines.map(l=>l.status),['partial','partial','partial']);
 const saved=JSON.parse(readFileSync(join(dir,'summary.json'),'utf8'));
 assert.equal(saved.handoff_version,1);
 assert.equal(saved.collection_status,'partial');
 assert.equal(saved.outcomes.length,3);
 assert.deepEqual(saved.outcomes[0].incomplete_sections,['experience']);
 assert.equal(saved.rows_log,join(dir,'profiles.jsonl'));
 assert.equal(page.calls.scroll.length,0);
});
test('the installed profile-read command is used when provided',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-command-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const calls=[];
 const result=await runProfileBatch({urls:[url('a'),url('b')],outputDir:dir,readProfile:async target=>{calls.push(target);return readRow(target);}});
 assert.deepEqual(calls,[url('a'),url('b')]);
 assert.equal(result.rows[1].location,'Sichuan, China');
});
test('resume skips profiles with checkpoint and persisted body',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-resume-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 writeFileSync(join(dir,'checkpoint.jsonl'),JSON.stringify({profile_url:url('a'),status:'ok'})+'\n');
 writeFileSync(join(dir,'profiles.jsonl'),JSON.stringify(row('a'))+'\n');
 const {rows,summary}=await runProfileBatch({urls:[url('a'),url('b')],outputDir:dir,readProfile:readRow});
 assert.equal(rows.length,1);
 assert.equal(summary.resumed_from_checkpoint,1);
});
test('resume keeps profile rows that were written before',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-merge-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 writeFileSync(join(dir,'profiles.json'),JSON.stringify([row('a')],null,2)+'\n');
 writeFileSync(join(dir,'checkpoint.jsonl'),JSON.stringify({profile_url:url('a'),status:'ok'})+'\n');
 const result=await runProfileBatch({urls:[url('a'),url('b')],outputDir:dir,readProfile:readRow});
 assert.equal(result.profiles.length,2);
 assert.deepEqual(result.profiles.map(r=>r.name),['Person a','Person b']);
 assert.equal(result.summary.read_ok,1);
});
test('a failed profile is recorded without dropping the rest of the batch',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-fail-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const readProfile=async target=>{if(target===url('b'))throw Object.assign(new Error('profile_unreadable'),{code:'profile_unreadable'});return readRow(target);};
 const {rows,summary}=await runProfileBatch({urls:[url('a'),url('b'),url('c')],outputDir:dir,readProfile});
 assert.deepEqual(rows.map(r=>r.name),['Person a','Person c']);
 assert.equal(summary.read_ok,2);
 const lines=readFileSync(join(dir,'checkpoint.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
 assert.deepEqual(lines.map(l=>l.status),['ok','failed','ok']);
 assert.equal(lines[1].error,'profile_unreadable');
 assert.equal(lines[1].error_message,'profile_unreadable');
});
test('login failures stop the batch instead of retrying',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-login-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const calls=[];
 const readProfile=async target=>{calls.push(target);if(target===url('b'))throw Object.assign(new Error('not_logged_in'),{code:'not_logged_in'});return readRow(target);};
 const {rows,summary}=await runProfileBatch({urls:[url('a'),url('b'),url('c')],outputDir:dir,readProfile});
 assert.equal(rows.length,1);
 assert.equal(summary.stopped,'not_logged_in');
 assert.deepEqual(calls,[url('a'),url('b')]);
});
test('non profile URLs are rejected before any navigation',async()=>{
 await assert.rejects(runProfileBatch({page:fakePage(),urls:['https://www.linkedin.com/feed/'],outputDir:tmpdir(),waitSeconds:0}),{code:'invalid_profile_url'});
});
test('experience is read through the bundled profile-experience command',async()=>{
 const seen=[];
 const command={func:async(page,args)=>{seen.push(args['profile-url']);return [{title:'Teacher',company:'Springfield School',date_range:'2015 – 2020',location:'Chengdu'}];}};
 const result=await readProfileFromPage(fakePage(),url('a'),0,{getCommand:name=>name==='linkedin/profile-experience'?command:undefined});
 assert.deepEqual(seen,[url('a')]);
 assert.equal(result.experience,'Teacher @ Springfield School (2015 – 2020)');
 assert.equal(result.experience_items[0].company,'Springfield School');
});
test('default pacing uses one wait per boundary and explicit conservative remains available',()=>{
 const pacer=createPacer({random:()=>0});
 assert.equal(pacer.preset,'steady');
 assert.deepEqual(pacer.delayBefore(1),{ms:5000,kind:'gap'});
 assert.deepEqual(pacer.delayBefore(6),{ms:20000,kind:'group_pause'});
 assert.deepEqual(pacer.delayBefore(150),{ms:30000,kind:'rest'});
 assert.equal(createPacer({random:()=>0.999999}).delayBefore(30).ms,45000);
 assert.equal(createPacer({preset:'conservative',random:()=>0}).delayBefore(1).ms,45000);
 assert.throws(()=>createPacer({preset:'typo'}),{code:'invalid_pacing'});
});
test('pacing inserts jittered gaps, group pauses and rests',()=>{
 const steady=PACING_PRESETS.steady;
 const pacer=createPacer({preset:'steady',random:()=>0.5});
 const kinds=[];
 for(let index=1;index<=30;index++){
  const wait=pacer.delayBefore(index);kinds.push(wait.kind);
  assert.ok(wait.ms>=steady.gapMs[0]);
 }
 assert.equal(pacer.delayBefore(0).ms,0);
 assert.equal(kinds.filter(kind=>kind==='gap').length>0,true);
 assert.equal(kinds.includes('group_pause'),true);
 assert.equal(kinds.includes('rest'),true);
});
test('AUTH_REQUIRED stops the batch immediately',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-auth-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const calls=[];
 const readProfile=async target=>{calls.push(target);if(target===url('b'))throw Object.assign(new Error('AUTH_REQUIRED'),{code:'AUTH_REQUIRED'});return readRow(target);};
 const {summary}=await runProfileBatch({urls:[url('a'),url('b'),url('c')],outputDir:dir,readProfile});
 assert.equal(summary.stopped,'AUTH_REQUIRED');
 assert.deepEqual(calls,[url('a'),url('b')]);
});
test('the batch waits between profiles according to the pacer',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-pacing-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const waits=[];
 const pacer={delayBefore:index=>index===0?{ms:0,kind:'none'}:(index===3?{ms:120000,kind:'rest'}:{ms:30000+index,kind:'gap'})};
 const {rows}=await runProfileBatch({urls:['a','b','c','d'].map(url),outputDir:dir,readProfile:readRow,pacer,sleep:async ms=>{waits.push(ms);}});
 assert.equal(rows.length,4);
 assert.deepEqual(waits,[30001,30002,120000]);
});
test('each profile is appended to profiles.jsonl before the run can be interrupted',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-jsonl-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const readProfile=async target=>{if(target===url('c'))throw Object.assign(new Error('AUTH_REQUIRED'),{code:'AUTH_REQUIRED'});return readRow(target);};
 const {summary}=await runProfileBatch({urls:['a','b','c'].map(url),outputDir:dir,readProfile});
 assert.equal(summary.stopped,'AUTH_REQUIRED');
 const lines=readFileSync(join(dir,'profiles.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
 assert.deepEqual(lines.map(r=>r.name),['Person a','Person b']);
 assert.equal(summary.rows_log,join(dir,'profiles.jsonl'));
 assert.deepEqual(JSON.parse(readFileSync(join(dir,'profiles.json'),'utf8')).map(r=>r.name),['Person a','Person b']);
});
test('rows logged before a killed run are merged back on resume',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-jsonl-resume-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 // A killed run logged "a" but never rewrote profiles.json; "b" only survives in
 // profiles.json because its checkpoint line predates the append log.
 writeFileSync(join(dir,'profiles.jsonl'),JSON.stringify(row('a'))+'\n');
 writeFileSync(join(dir,'profiles.json'),JSON.stringify([row('b')],null,2)+'\n');
 writeFileSync(join(dir,'checkpoint.jsonl'),JSON.stringify({profile_url:url('b'),status:'ok'})+'\n');
 const result=await runProfileBatch({urls:['a','b','c'].map(url),outputDir:dir,readProfile:readRow});
 assert.deepEqual(result.profiles.map(r=>r.name).sort(),['Person a','Person b','Person c']);
 assert.equal(result.summary.resumed_from_checkpoint,1);
});
test('the time budget stops before a pause that would overrun the command timeout',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-budget-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 let clock=0;
 const pacer={delayBefore:index=>index===0?{ms:0,kind:'none'}:{ms:40000,kind:'gap'}};
 const readProfile=async target=>{clock+=35000;return readRow(target);};
 const events=[];
 const {rows,summary}=await runProfileBatch({urls:['a','b','c','d'].map(url),outputDir:dir,readProfile,pacer,sleep:async ms=>{clock+=ms;},budgetMs:150000,now:()=>clock,onProgress:event=>events.push(event)});
 assert.deepEqual(rows.map(r=>r.name),['Person a','Person b']);
 assert.equal(summary.stopped,'time_budget');
 assert.equal(summary.remaining_after_run,2);
 assert.equal(summary.budget_scope,'between_profiles');
 assert.equal(summary.elapsed_ms,110000);
 assert.equal(summary.pacing_wait_ms,40000);
 assert.equal(summary.pacing_preset,'custom');
 assert.equal(summary.budget_exceeded,false);
 assert.deepEqual(events.filter(event=>event.event==='profile_pacing_wait').map(event=>event.elapsed_ms),[40000]);
 assert.equal(events.at(-1).event,'batch_completed');
 assert.equal(events.at(-1).stopped,'time_budget');
 const lines=readFileSync(join(dir,'checkpoint.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
 assert.deepEqual(lines.map(l=>l.status),['ok','ok']);
});
test('a delayed pacing timer cannot start a new profile after the budget',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-late-wake-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 let clock=0;
 const calls=[];
 const pacer={delayBefore:index=>index===0?{ms:0,kind:'none'}:{ms:100,kind:'gap'}};
 const result=await runProfileBatch({urls:['a','b'].map(url),outputDir:dir,pacer,budgetMs:1000,now:()=>clock,
  sleep:async()=>{clock=1200;},readProfile:async target=>{calls.push(target);return readRow(target);},onProgress:()=>{}});
 assert.deepEqual(calls,[url('a')]);
 assert.equal(result.summary.stopped,'time_budget');
 assert.equal(result.summary.remaining_after_run,1);
 assert.equal(result.summary.budget_exceeded,true);
 assert.equal(result.summary.outcomes[1].status,'not_processed');
});
test('education anchors and rows are normalized without scrolling',()=>{
 assert.equal(anchorSectionUrl(url('a'),'education'),'https://www.linkedin.com/in/a/details/education/');
 assert.throws(()=>anchorSectionUrl('https://www.linkedin.com/in/me/','education'),{code:'anchor_requires_profile_url'});
 const parsed=normalizeEducationRows({education_rows:[
  {rank:1,school:' Sichuan University ',degree:'MA',date_range:'2010 – 2012',description:'Thesis'},
  {rank:2,school:'',degree:'BA'},
 ],section_text:'Sichuan University | MA'});
 assert.equal(parsed.items.length,1);
 assert.equal(parsed.items[0].school,'Sichuan University');
 assert.equal(parsed.text,'Sichuan University | MA');
 assert.equal(experienceText([{title:'Teacher',company:'School',date_range:'2015 – 2020'}]),'Teacher @ School (2015 – 2020)');
});

test('orphan success checkpoint cannot silently lose a requested person',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-orphan-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 writeFileSync(join(dir,'checkpoint.jsonl'),JSON.stringify({profile_url:url('a'),status:'ok'})+'\n');
 const {summary}=await runProfileBatch({urls:[url('a'),url('b')],outputDir:dir,readProfile:async u=>{if(u===url('b'))throw Error('failed');return readRow(u);}});
 assert.deepEqual(summary.checkpoint_missing_bodies,[url('a')]);
 assert.equal(summary.outcomes.length,2);assert.equal(summary.selected_results_total,1);assert.deepEqual(summary.failed_profiles,[url('b')]);
});

test('education does not depend on a fragile English heading wait',async()=>{const page=fakePage();await readProfileFromPage(page,url('wait-unit'),8);assert.equal(page.calls.wait.some(x=>x?.text==='Education'),false);});

test('alias and canonical requests produce one person and both resume without reading',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-alias-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const alias=url('ACoFixture');
 const canonical=url('fixture');
 const readProfile=async requested=>({...row('fixture'),...(requested===alias?{requested_profile_url:alias,profile_reference:'ACoFixture',identity_resolution:{requested_url:alias,observed_reference:'ACoFixture',name:'Person fixture',url:canonical,status:'resolved'}}:{})});
 const calls=[];
 const first=await runProfileBatch({urls:[alias,canonical],outputDir:dir,readProfile:async u=>{calls.push(u);return readProfile(u);}});
 assert.deepEqual(calls,[alias]);
 assert.equal(first.summary.resumed_from_checkpoint,0);
 assert.deepEqual(first.summary.reused_verified_urls,[canonical]);
 assert.deepEqual(new Set(first.profiles[0].requested_profile_urls),new Set([alias,canonical]));
 assert.equal(first.summary.selected_results_total,2);
 assert.equal(first.summary.results_total,1);
 assert.equal(first.profiles.length,1);
 const second=await runProfileBatch({urls:[alias,canonical],outputDir:dir,readProfile:async()=>{throw new Error('must not read');}});
 assert.equal(second.summary.resumed_from_checkpoint,2);
 assert.equal(second.summary.results_total,1);
 assert.deepEqual(second.summary.unprocessed_profiles,[]);
});

test('batch rejects a fabricated request alias without top-card identity evidence',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-alias-invalid-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const alias=url('ACoFixture');
 const result=await runProfileBatch({urls:[alias],outputDir:dir,readProfile:async()=>({...row('other'),requested_profile_url:alias})});
 assert.equal(result.summary.results_total,0);
 assert.deepEqual(result.summary.failed_profiles,[alias]);
});

test('identity-only profile stays accounted for without counting a content read', async t => {
 const dir = mkdtempSync(join(tmpdir(), 'profile-identity-only-'));
 t.after(() => rmSync(dir, {recursive:true, force:true}));
 const options = {urls:[url('a')], outputDir:dir, readProfile:async () => ({
   profile_url:url('a'), name:'Example', headline:'She/Her', about:' ', experience:'', education:''
 })};
 const first = await runProfileBatch(options);
 assert.equal(first.rows[0].headline, '');
 assert.deepEqual(first.rows[0].observed_sections, []);
 assert.equal(first.summary.read_ok, 0);
 assert.equal(first.summary.results_total, 1);
 const resumed = await runProfileBatch({...options, readProfile:assert.fail});
 assert.deepEqual(resumed.summary.content_unavailable_profiles, [url('a')]);
});

test('batch delegates education to the registered command and retains partial status',async()=>{
 let calls=0;
 const result=await readProfileFromPage(fakePage(),url('a'),0,{educationWaitMs:12000,getCommand:name=>name==='hunter-linkedin/profile-education'?{func:async(page,args)=>{calls++;assert.equal(args.diagnostics,true);assert.equal(args['wait-ms'],12000);return {items:[],status:'not_rendered',coverage:'incomplete',source_url:url('a')+'details/education/',diagnostics:{heading_found:false}};}}:undefined});
 assert.equal(calls,1);assert.equal(result.education,'Education text');assert.equal(result.education_text_source,'homepage_summary');
 assert.equal(result.education_text_url,url('a'));assert.equal(result.collection_status,'partial');
 assert.equal(result.education_status,'not_rendered');assert.deepEqual(result.education_items,[]);
});
test('education network error stops batch without opening the next profile',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-network-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const page=fakePage();
 const readProfile=target=>readProfileFromPage(page,target,0,{getCommand:name=>name==='hunter-linkedin/profile-education'?{func:async()=>({items:[],status:'network_error',coverage:'incomplete'})}:undefined});
 const result=await runProfileBatch({urls:[url('a'),url('b')],outputDir:dir,readProfile,onProgress:()=>{}});
 assert.equal(result.summary.stopped,'network_error');
 assert.deepEqual(page.calls.goto,[url('a')]);
 assert.deepEqual(result.summary.failed_profiles,[url('a')]);
 assert.deepEqual(result.summary.unprocessed_profiles,[url('b')]);
});
test('education timeout is not swallowed or replaced by homepage text',async()=>{
 await assert.rejects(readProfileFromPage(fakePage(),url('a'),0,{getCommand:name=>name==='hunter-linkedin/profile-education'?{func:async()=>{throw Object.assign(new Error('timed out'),{code:'page_operation_timeout'});}}:undefined}),{code:'page_operation_timeout'});
});

test('normalization preserves partial experience and education coverage and handles old records', async () => {
 const {normalizeRow}=await import('../profile-read-batch.js');
 const profile={name:'Example',profile_url:url('a'),experience_items:[{title:'Teacher'}],experience_status:'partial',experience_coverage:'partial',education_status:'not_rendered',education_coverage:'incomplete',education_diagnostics:{observations:2}};
 const current=normalizeRow(profile,url('a'));
 assert.equal(current.experience_status,'partial');
 assert.equal(current.experience_coverage,'partial');
 assert.equal(current.education_status,'not_rendered');
 assert.equal(current.education_coverage,'incomplete');
 assert.equal(current.education_diagnostics.observations,2);
 const old=normalizeRow({name:'Old',profile_url:url('a')},url('a'));
 assert.equal(old.experience_coverage,'unknown');
 assert.equal(old.education_status,'not_observed');
});

test('reports budget overrun when the last profile completes',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-last-budget-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 let clock=0;
 const result=await runProfileBatch({urls:[url('a')],outputDir:dir,budgetMs:1000,now:()=>clock,readProfile:async target=>{clock=2000;return readRow(target);},onProgress:()=>{}});
 assert.equal(result.summary.stopped,null);
 assert.equal(result.summary.remaining_after_run,0);
 assert.equal(result.summary.budget_exceeded,true);
 assert.equal(result.rows.length,1);
});

test('batch rejects malformed experience output rather than recording an empty section',async()=>{
 await assert.rejects(readProfileFromPage(fakePage(),url('a'),0,{getCommand:name=>name==='linkedin/profile-experience'?{func:async()=>({status:'ok'})}:undefined}),{code:'invalid_section_payload'});
});

test('a page timeout stops the batch before the next profile',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-timeout-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const calls=[];
 const result=await runProfileBatch({urls:[url('a'),url('b')],outputDir:dir,readProfile:async target=>{calls.push(target);throw Object.assign(new Error('timed out'),{code:'page_operation_timeout'});},onProgress:()=>{}});
 assert.deepEqual(calls,[url('a')]);
 assert.equal(result.summary.stopped,'page_operation_timeout');
 assert.deepEqual(result.summary.unprocessed_profiles,[url('b')]);
});

test('resume counts successful and failed checkpoints separately',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-resume-mixed-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 writeFileSync(join(dir,'profiles.jsonl'),JSON.stringify(row('a'))+'\n');
 writeFileSync(join(dir,'checkpoint.jsonl'),[
  JSON.stringify({profile_url:url('a'),status:'ok'}),
  JSON.stringify({profile_url:url('b'),status:'failed',error:'page_operation_timeout'}),
 ].join('\n')+'\n');
 const result=await runProfileBatch({urls:[url('a'),url('b')],outputDir:dir,readProfile:assert.fail,onProgress:()=>{}});
 assert.equal(result.summary.resumed_from_checkpoint,1);
 assert.equal(result.summary.skipped_failed_from_checkpoint,1);
 assert.deepEqual(result.summary.failed_profiles,[url('b')]);
});

test('wrapped unknown browser outcome stops before another profile',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-wrapped-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const calls=[];
 const result=await runProfileBatch({urls:[url('a'),url('b')],outputDir:dir,readProfile:async target=>{
  calls.push(target);
  throw new Error('wrapped',{cause:Object.assign(new Error('unknown'),{code:'command_result_unknown'})});
 },onProgress:()=>{}});
 assert.deepEqual(calls,[url('a')]);
 assert.equal(result.summary.stopped,'command_result_unknown');
 assert.deepEqual(result.summary.unprocessed_profiles,[url('b')]);
});

test('uncertain timeout retains the in-flight marker and blocks silent resume',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-flight-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const options={urls:[url('a'),url('b')],outputDir:join(dir,'output'),accountProfile:'test-profile',stateRoot:join(dir,'state'),readProfile:async()=>{throw Object.assign(new Error('timeout'),{code:'page_operation_timeout'});},onProgress:()=>{}};
 const first=await runProfileBatch(options);
 assert.equal(first.summary.account_activity.in_flight,url('a'));
 assert.equal(first.summary.recovery_required,true);
 assert.equal(first.summary.recovery_reason,'page_operation_timeout');
 await assert.rejects(runProfileBatch(options),/review_interrupted_inspect_before_resume/);
});

test('ambiguous identity text survives batch persistence and resume without becoming a field',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-batch-identity-unknown-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const ambiguous={...row('a'),headline:'',location:'',identity_unclassified:'Singapore'};
 const first=await runProfileBatch({urls:[url('a')],outputDir:dir,readProfile:async()=>ambiguous,onProgress:()=>{}});
 assert.equal(first.profiles[0].identity_unclassified,'Singapore');
 const saved=JSON.parse(readFileSync(join(dir,'profiles.json'),'utf8'))[0];
 assert.equal(saved.headline,'');assert.equal(saved.location,'');assert.equal(saved.identity_unclassified,'Singapore');
 const resumed=await runProfileBatch({urls:[url('a')],outputDir:dir,readProfile:assert.fail,onProgress:()=>{}});
 assert.equal(resumed.profiles[0].identity_unclassified,'Singapore');
 assert.equal(resumed.profiles[0].headline,'');assert.equal(resumed.profiles[0].location,'');
});

for (const stage of ['basics','experience','education']) {
 test('batch retains '+stage+' timeout timing and stops before next profile',async t=>{
  const outputDir=mkdtempSync(join(tmpdir(),'profile-stage-'));
  t.after(()=>rmSync(outputDir,{recursive:true,force:true}));
  const page=fakePage();
  const timeout=async()=>{throw Object.freeze(Object.assign(Error('goto'),{code:'page_operation_timeout'}));};
  if(stage==='basics')page.goto=timeout;
  const events=[];
  const readProfile=target=>readProfileFromPage(page,target,0,{
    getCommand:name=>({func:name.endsWith('-'+stage)?timeout:async()=>({items:[]})}),
  });
  const {summary}=await runProfileBatch({urls:[url('a'),url('b')],outputDir,readProfile,onProgress:e=>events.push(e)});
  const row=JSON.parse(readFileSync(join(outputDir,'checkpoint.jsonl'),'utf8'));
  assert.equal(summary.stopped,'page_operation_timeout');
  assert.equal(summary.outcomes[1].status,'not_processed');
  assert.equal(row.failed_stage,stage);
  assert.equal(summary.outcomes[0].failed_stage,stage);
  assert.equal(events.find(e=>e.event==='profile_completed').failed_stage,stage);
  assert.equal(Object.keys(row.collection_timing_ms).at(-1),stage);
  assert.ok(row.collection_timing_ms[stage]>=0);
 });
}

test('batch registration does not navigate to the site root before validating the work', async()=>{
 const {getRegistry}=await import('@jackwener/opencli/registry');
 const cmd=getRegistry().get('hunter-linkedin/profile-read-batch');
 assert.equal(cmd.siteSession,'ephemeral');
 assert.equal(cmd.defaultWindowMode,'background');
 assert.equal(cmd.browser,true);
 assert.equal(cmd.navigateBefore,false);
});

test('batch preserves experience milestones and last scroll state without full frames',async()=>{
 const sample={busy:false,at_bottom:true};
 const budgetExtension={observed_ms:23653,budget_ms:32000,reason:'visible_pagination_in_progress'};
 const result=await readProfileFromPage(fakePage(),url('a'),0,{getCommand:name=>name==='linkedin/profile-experience'?{func:async()=>({
  status:'partial',coverage:'partial',items:[],diagnostics:{
   navigation_timings:{goto_completed_ms:120},body_excerpt:'private',
   scroll:{reason:'bottom_stable',samples:[{busy:true},sample],budget_extensions:[{...budgetExtension,excerpt:'private'}],evidence_frames:['private']},
  },
 })}:undefined});
 const {normalizeRow}=await import('../profile-read-batch.js');
 const d=normalizeRow(result,url('a')).experience_diagnostics;
 assert.equal(d.navigation_timings.goto_completed_ms,120);
 assert.deepEqual(d.scroll.last_sample,sample);
 assert.equal(d.scroll.reason,'bottom_stable');
 assert.deepEqual(d.scroll.budget_extensions,[budgetExtension]);
 assert.ok(!JSON.stringify(d).includes('private'));
});

test('hidden detail uses one separate lease, releases only that lease on failure',async()=>{
 const calls=[];
 const owner={contextId:'test',evaluate:async()=> 'hidden',closeWindow:()=>assert.fail()};
 const owned={closeWindow:async()=>calls.push('closed')};
 await assert.rejects(withDetailPage(owner,async page=>{
   assert.equal(page,owned); calls.push('dispatch'); throw Error('stop');
 },async()=>owned),/stop/);
 assert.deepEqual(calls,['dispatch','closed']);
});
test('visible page reused without selecting a tab',async()=>{
 const owner={contextId:'test',evaluate:async()=> 'visible'};
 const d=await withDetailPage(owner,async p=>{assert.equal(p,owner);return {diagnostics:{}}},()=>assert.fail());
 assert.equal(d.diagnostics.session_mode,'reuse');
});
test('partial rows persist and count as delivered without counting as complete',async t=>{
 const outputDir=mkdtempSync(join(tmpdir(),'missing-detail-'));
 t.after(()=>rmSync(outputDir,{recursive:true,force:true}));
 const events=[];
 const options={outputDir,urls:['a','b','c','d'].map(url),onProgress:e=>events.push(e),readProfile:async u=>{
  const id=u.split('/')[4];
  return {...row(id),education_status:({a:'not_rendered',b:'parser_miss',c:'empty_section',d:'ok'})[id],
    experience_status:id==='d'?'partial':'ok',experience_diagnostics:id==='d'?{scroll:{last_sample:{list_tail:'placeholder'}}}:null};
 }};
 const first=await runProfileBatch(options);
 assert.equal(first.summary.collection_status,"partial");
 assert.equal(events.at(-1).collection_status,"partial");
 assert.deepEqual(first.summary.experience_incomplete,[url("d")]);
 assert.deepEqual(first.summary.partial_profiles,['a','b','d'].map(url));
 assert.equal(first.summary.read_ok,1);
 assert.deepEqual(first.summary.education_incomplete,['a','b'].map(url));
 assert.equal(events.find(e=>e.event==='profile_completed').status,'partial');
 const next=await runProfileBatch({...options,readProfile:async()=>assert.fail()});
 assert.equal(next.summary.resumed_from_checkpoint,4);
 assert.equal(next.summary.selected_results_total,4); assert.equal(next.summary.selected_complete_total,1);
 assert.deepEqual(next.summary.partial_profiles,first.summary.partial_profiles);
});

test('a visible last card cannot override unresolved scroll coverage', async t=>{
 const outputDir=mkdtempSync(join(tmpdir(),'partial-tail-'));
 t.after(()=>rmSync(outputDir,{recursive:true,force:true}));
 const {summary}=await runProfileBatch({outputDir,urls:[url('a')],readProfile:async()=>({
   ...row('a'),education_status:'ok',experience_status:'partial',experience_coverage:'partial',
   experience_diagnostics:{scroll:{reason:'scroll_budget',last_sample:{list_tail:'card',at_bottom:true}}}
 })});
 assert.equal(summary.read_ok,0);
 assert.equal(summary.collection_status,'partial');
 assert.deepEqual(summary.experience_incomplete,[url('a')]);
});

test('fresh background navigation remains charged to the batch ledger',async()=>{
 let visits=0;
 const page=trackPageVisits({contextId:'test',evaluate:async()=>'hidden'},()=>visits++);
 await assert.rejects(withDetailPage(page,p=>p.goto('test'),async()=>({
   goto(){throw new Error('navigation failed')},closeWindow:async()=>{}
 })),/navigation failed/);
 assert.equal(visits,1);
});

test('batch reuses one visible fallback lease and replaces a hidden lease', async () => {
  let created = 0;
  const closed = [];
  const pool = createDetailPagePool(async () => {
    const id = ++created;
    return {id, visibility:'visible', evaluate() { return this.visibility; },
      closeWindow: async () => closed.push(id)};
  });
  const first = await pool.acquire({});
  const second = await pool.acquire({});
  assert.equal(second.page, first.page);
  assert.equal(second.mode,'reused_background');
  first.page.visibility = 'hidden';
  const third = await pool.acquire({});
  assert.equal(third.page.id,2);
  assert.equal(third.mode,'fresh_background');
  await pool.close();
  await pool.close();
  assert.deepEqual(closed,[1,2]);
});

test('stale detail identity before dispatch uses a fresh owned page', async () => {
  const source = {contextId:'test', evaluate:async()=>{throw new Error('Page not found: old — stale page identity');}};
  const fresh = {evaluate:async()=>({}),closeWindow:async()=>{}};
  let dispatches = 0;
  const result = await withDetailPage(source, async page => {
    dispatches++;
    assert.equal(page,fresh);
    return {diagnostics:{}};
  }, async()=>fresh);
  assert.equal(dispatches,1);
  assert.equal(result.diagnostics.session_mode,'fresh_background');
});

test('unrelated detail visibility errors do not dispatch or allocate a fallback', async () => {
  const source={contextId:'test',evaluate:async()=>{throw new Error('bridge disconnected');}};
  await assert.rejects(withDetailPage(source,()=>assert.fail(),()=>assert.fail()),/bridge disconnected/);
});

test('a stale page after the section receipt preserves verified section data', async () => {
  let reads = 0;
  const source={contextId:'test',evaluate:async()=>{
    if (reads) throw new Error('Page not found: old — stale page identity');
    return 'visible';
  }};
  const receipt={items:[{title:'Teacher'}],diagnostics:{}};
  const result=await withDetailPage(source,async()=>{reads++;return receipt;},()=>assert.fail());
  assert.equal(reads,1);
  assert.equal(result.items[0].title,'Teacher');
  assert.equal(result.diagnostics.page_closed_after_read,true);
});

for (const status of ['partial','parser_miss','not_rendered']) {
 test('hidden experience '+status+' keeps first receipt and visits education once',async()=>{
  const page=fakePage(), visits=[];
  const items=status==='partial' ? [{title:'Teacher'}] : [];
  const result=await readProfileFromPage(page,url('a'),0,{
   detailPool:createDetailPagePool(()=>assert.fail('duplicate navigation')),
   getCommand:name=>({func:async(target,args)=>{
    visits.push(name);
    if(name==='linkedin/profile-experience'){
     assert.equal(args.stopOnHiddenStall,true);
     return {status,coverage:'partial',items,diagnostics:{scroll:{last_sample:{visibility:'hidden',list_tail:'placeholder'}}}};
    }
    return {status:'ok',items:[{school:'College'}],diagnostics:{}};
   }})
  });
  assert.deepEqual(visits,['linkedin/profile-experience','hunter-linkedin/profile-education']);
  assert.deepEqual(result.experience_items,items);
  assert.equal(result.experience_status,status);
  assert.equal(result.collection_status,'partial');
  assert.equal(result.education_items[0].school,'College');
 });
}

test('unknown outcome on the first detail stops the batch before education or the next profile', async t => {
 const outputDir=mkdtempSync(join(tmpdir(),'profile-fallback-unknown-'));
 t.after(()=>rmSync(outputDir,{recursive:true,force:true}));
 const page=fakePage();
 const fallback=fakePage();
 fallback.closeWindow=async()=>{};
 const detailPool=createDetailPagePool(async()=>fallback);
 let educationReads=0;
 const readProfile=target=>readProfileFromPage(page,target,0,{detailPool,getCommand:name=>{
  if (name !== 'linkedin/profile-experience') return {func:async()=>{educationReads++;}};
  return {func:async()=>{throw Object.assign(new Error('unknown'),{code:'command_result_unknown'});}};
 }});
 try {
  const result=await runProfileBatch({outputDir,urls:[url('a'),url('b')],readProfile,onProgress:()=>{}});
  assert.equal(result.summary.stopped,'command_result_unknown');
  assert.deepEqual(result.summary.unprocessed_profiles,[url('b')]);
  assert.deepEqual(page.calls.goto,[url('a')]);
  assert.equal(educationReads,0);
 } finally {
  await detailPool.close();
 }
});

for(const code of ['command_result_unknown','page_operation_timeout','bind_identity_mismatch','account_restricted']){
 test('stale page message does not override '+code,async()=>{
  const error=Object.assign(Error('Page not found: old — stale page identity'),{code});
  const source={contextId:'offline',evaluate:async()=>{throw error;}};
  await assert.rejects(withDetailPage(source,()=>assert.fail(),()=>assert.fail()),{code});
 });
}
test('explicit foreground mode keeps the selected detail document',async()=>{
 const source={contextId:'offline',windowMode:'foreground',evaluate:async()=> 'hidden'};
 const result=await withDetailPage(source,async p=>{assert.equal(p,source);return {diagnostics:{}}},()=>assert.fail());
 assert.equal(result.diagnostics.session_mode,'reuse');
});

test('education timeout checkpoints the verified basics and roles and stops',async t=>{
 const outputDir=mkdtempSync(join(tmpdir(),'partial-education-'));
 t.after(()=>rmSync(outputDir,{recursive:true,force:true}));
 const page=fakePage();
 const readProfile=target=>readProfileFromPage(page,target,0,{getCommand:name=>({func:async()=>{
  if(name.endsWith('education'))throw Object.freeze(Object.assign(Error('goto'),{code:'page_operation_timeout',details:{timeout_stage:'extract',last_verified_items:[{school:'Sample'}]}}));
  return {status:'likely_complete',coverage:'likely_complete',items:[{title:'Teacher',company:'College',start_date:'2020',end_date:'Present',evidence_lines:['College','2020 – Present']}]};
 }})});
 const {summary,rows}=await runProfileBatch({urls:[url('a'),url('b')],outputDir,readProfile,onProgress:()=>{}});
 assert.equal(summary.stopped,'page_operation_timeout');
 assert.equal(rows[0]?.collection_status,'partial');
 assert.equal(rows[0].experience_items[0].title,'Teacher');
 assert.equal(rows[0].education_status,'timeout');
 assert.deepEqual(rows[0].education_items,[]);
 assert.equal(rows[0].education_diagnostics.timeout_stage,'extract');
 assert.equal(rows[0].education_diagnostics.last_verified_items[0].school,'Sample');
 assert.deepEqual(rows[0].incomplete_sections,['education']);
 assert.equal(JSON.parse(readFileSync(join(outputDir,'profiles.jsonl'),'utf8')).name,rows[0].name);
 assert.deepEqual(page.calls.goto,[url('a')]);
});

test('education fallback stays attributed to the homepage and never replaces explicit empty or parsed items',async()=>{
 for(const status of ['empty_section','parser_miss','not_rendered','ok']){
  const items=status==='ok'?[{raw_text:'Detailed school'}]:[];
  const profile=await readProfileFromPage(fakePage(),url('a'),0,{getCommand:name=>name==='hunter-linkedin/profile-education'?{func:async(_,args)=>{
   assert.equal(args.stopOnHiddenStall,true);
   return {status,items,coverage:items.length?'observed_items_only':status==='empty_section'?'explicit_empty':'incomplete',source_url:url('a')+'details/education/',diagnostics:{}};
  }}:undefined});
  const {normalizeRow}=await import('../profile-read-batch.js');
  const normalized=normalizeRow(profile,url('a'));
  assert.equal(normalized.education,status==='ok'?'Detailed school':status==='empty_section'?'':'Education text');
  assert.equal(normalized.education_text_source,status==='ok'?'detail':status==='empty_section'?null:'homepage_summary');
  assert.deepEqual(normalized.education_items,items);
  assert.equal(normalized.education_status,status);
 }
});

test('experience timeout preserves verified basics and leaves education unobserved',async t=>{
 const outputDir=mkdtempSync(join(tmpdir(),'partial-experience-'));
 t.after(()=>rmSync(outputDir,{recursive:true,force:true}));
 const calls=[];
 const readProfile=target=>readProfileFromPage(fakePage(),target,0,{deadlineMs:Date.now()+5000,getCommand:name=>({func:async()=>{
   calls.push(name);
   throw Object.assign(Error('evaluate'),{code:'page_operation_timeout'});
 }})});
 const {summary,rows}=await runProfileBatch({urls:[url('a'),url('b')],outputDir,readProfile,onProgress:()=>{}});
 assert.deepEqual(calls,['linkedin/profile-experience']);
 assert.equal(summary.stopped,'page_operation_timeout');
 assert.equal(summary.read_ok,0);
 assert.equal(rows[0].experience_status,'timeout');
 assert.equal(rows[0].education_status,'not_observed');
 assert.deepEqual(summary.outcomes[0].incomplete_sections,['experience','education']);
 assert.equal(summary.outcomes[0].status,'partial');
 assert.equal(JSON.parse(readFileSync(summary.rows_log,'utf8')).name,rows[0].name);
});

test('expired shared deadline prevents even the first navigation',async()=>{
 const page=fakePage();
 await assert.rejects(readProfileFromPage(page,url('a'),0,{deadlineMs:Date.now()-1}),{code:'page_operation_timeout'});
 assert.deepEqual(page.calls.goto,[]);
});

test('hung experience evaluation consumes only the remaining shared budget', {timeout:3000},async t=>{
 const outputDir=mkdtempSync(join(tmpdir(),'batch-deadline-'));
 t.after(()=>rmSync(outputDir,{recursive:true,force:true}));
 const page=fakePage();
 const calls=[];
 const readProfile=target=>readProfileFromPage(page,target,0,{deadlineMs:Date.now()+250,getCommand:name=>({func:async detail=>{
   calls.push(name);
   page.evaluate=()=>new Promise(()=>{});
   return detail.evaluate('never returns');
 }})});
 const {summary,rows}=await runProfileBatch({urls:[url('a'),url('b')],outputDir,readProfile,onProgress:()=>{}});
 assert.deepEqual(calls,['linkedin/profile-experience']);
 assert.equal(summary.stopped,'page_operation_timeout');
 assert.deepEqual(summary.unprocessed_profiles,[url('b')]);
 assert.equal(rows[0].collection_status,'partial');
 assert.deepEqual(rows[0].incomplete_sections,['experience','education']);
});

test('no verified row leaves a readable empty log and missing sections',async t=>{
 const outputDir=mkdtempSync(join(tmpdir(),'no-basics-'));
 t.after(()=>rmSync(outputDir,{recursive:true,force:true}));
 const {summary}=await runProfileBatch({urls:[url('a')],outputDir,readProfile:async()=>{throw Error('failed')},onProgress:()=>{}});
 assert.equal(readFileSync(summary.rows_log,'utf8'),'');
 assert.equal(summary.outcomes[0].status,'failed');
 assert.deepEqual(summary.outcomes[0].incomplete_sections,['experience','education']);
});

test('selected partial results remain deliverable on first read and resume',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'profile-partial-delivery-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const target=url('partial-delivery');
 const first=await runProfileBatch({urls:[target],outputDir:dir,readProfile:async u=>({
   ...row('partial-delivery'),profile_url:u,homepage:{reason:'stable_with_unresolved_slots'},
 })});
 assert.equal(first.summary.selected_results_total,1);
 assert.equal(first.summary.selected_complete_total,0);
 assert.equal(first.summary.outcomes[0].status,'partial');
 const resumed=await runProfileBatch({urls:[target],outputDir:dir,readProfile:async()=>assert.fail('unexpected reread')});
 assert.equal(resumed.summary.selected_results_total,1);
 assert.equal(resumed.profiles.length,1);
});

test('explicit visible detail isolation owns and closes a separate foreground lease',async()=>{
 const owner={contextId:'fixture',windowMode:'foreground',evaluate:async()=> 'hidden'};
 let closed=0;
 const child={closeWindow:async()=>{closed++;},evaluate:async()=>({url:'https://www.linkedin.com/in/fixture/',title:'Fixture'})};
 const value=await withDetailPage(owner,async page=>{
   assert.equal(page,child);
   return {trace:[]};
 },async (page,mode)=>{
   assert.equal(page,owner);
   assert.equal(mode,'foreground');
   return child;
 },{acquire:()=>assert.fail('background pool used')},undefined,true);
 assert.equal(value.session_mode,'fresh_foreground');
 assert.equal(value.pre_dispatch_visibility,'hidden');
 assert.equal(closed,1);
});

test('visible education stall hands off to same-profile education and delivers partial', async t => {
 const outputDir=mkdtempSync(join(tmpdir(),'profile-education-handoff-'));
 t.after(()=>rmSync(outputDir,{recursive:true,force:true}));
 const target=url('education-handoff');
 const page=fakePage();
 const evaluate=page.evaluate;
 page.evaluate=async script=>{
   if(String(script).includes('discoverOwnDetailLinks')) return {
     url:target,name:'Person education-handoff',hidden:false,bottom:true,busy:true,
     placeholders:0,pending:['education','education'],sections:{experience:'Experience text'},
   };
   if(String(script).includes('document.visibilityState')) {assert.match(String(script),/warning:/);return {visibility:'visible',url:target};}
   return evaluate(script);
 };
 const {rows,summary}=await runProfileBatch({
   page,urls:[target],outputDir,
   readProfile:value=>readProfileFromPage(page,value,0,{
     adaptive:true,freshHomepage:true,
     getCommand:name=>name==='hunter-linkedin/profile-education'?{func:async(detail,args)=>{
       assert.equal(args['profile-url'],target);
       const source=target+'details/education/';
       await detail.goto(source);
       return {status:'ok',coverage:'observed_items_only',source_url:source,
         items:[{school:'School education-handoff',raw_text:'School education-handoff | MA',
           education_evidence:{same_page:true,source_url:source}}]};
     }}:undefined,
   }),
 });
 const result=rows[0];
 assert.equal(result.homepage.reason,'education_deferred_homepage_partial');
 assert.ok(result.homepage.elapsed_ms>=8000 && result.homepage.elapsed_ms<45000);
 assert.deepEqual(Object.keys(result.homepage.timing_ms),['bind','goto','safety_and_visibility','readiness','extract_and_verify','observation']);
 assert.equal(Object.values(result.homepage.timing_ms).reduce((a,b)=>a+b,0),result.collection_timing_ms.basics);
 assert.equal(result.homepage.document_navigation,null);
 assert.equal(result.homepage.visibility_timeline.after_creation.state,'not_materialized');
 assert.equal(result.homepage.visibility_timeline.after_navigation.state,'visible');
 assert.equal(result.homepage.visibility_timeline.first_observation.state,'visible');
 assert.deepEqual(page.calls.goto,[target,target+'details/education/']);
 assert.equal(result.education_status,'ok');
 assert.equal(result.education_source_url,target+'details/education/');
 assert.equal(result.education_items[0].education_evidence.same_page,true);
 assert.ok(result.education.includes('School education-handoff'));
 assert.ok(result.incomplete_sections.includes('homepage'));
 assert.equal(summary.selected_results_total,1);
 assert.equal(summary.selected_complete_total,0);
 assert.equal(JSON.parse(readFileSync(join(outputDir,'profiles.json'),'utf8'))[0].collection_status,'partial');
});

test('isolated visible navigation is not cut at the evaluate timeout',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const source={contextId:'test',windowMode:'foreground',evaluate:async()=>'visible'};
 await withDetailPage(source,async p=>{
  const go=p.goto('test');
  await Promise.resolve();
  t.mock.timers.tick(24500);
  await go;
 },async()=>({goto:()=>new Promise(resolve=>setTimeout(resolve,24000)),evaluate:async()=>false,closeWindow:async()=>{}}),null,Date.now()+60000,true);
});
test('recovery marker preserves a partial checkpoint with body',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'resume-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const checkpoint=join(dir,'checkpoint.jsonl');
 writeFileSync(checkpoint,[{status:'partial',error:'page_operation_timeout'},{status:'failed',error:'interrupted_unverified'}].map(x=>JSON.stringify({...x,profile_url:url('a')})).join('\n'));
 writeFileSync(join(dir,'profiles.jsonl'),JSON.stringify({...row('a'),collection_status:'partial'})+'\n');
 const resume=async()=> (await runProfileBatch({urls:[url('a')],outputDir:dir,readProfile:()=>assert.fail('unexpected dispatch'),onProgress:()=>{}})).summary;
 const kept=await resume();
 assert.equal(kept.resumed_from_checkpoint,1);
 assert.equal(kept.selected_complete_total,0);
 writeFileSync(join(dir,'profiles.jsonl'),'');
 writeFileSync(join(dir,'profiles.json'),'[]');
 assert.equal((await resume()).skipped_failed_from_checkpoint,1);
});

test('missing detail routes require incomplete verified public profile and no conflicting evidence',async()=>{
 const {missingDetailRoute:route}=await import('../profile-read-batch.js');
 const home={name:'Sample',reason:'hidden_stalled',links:{},states:{certifications:'not_rendered'}};
 for(const k of ['certifications','skills'])assert.equal(route(url('sample'),home,k),url('sample')+'details/'+k+'/');
 for(const patch of [{name:''},{reason:'stable'},{states:{certifications:'empty_section'}},{links:{certifications:url('other')}}])assert.equal(route(url('sample'),{...home,...patch},'certifications'),null);
 for(const u of [url('me'),url('ACo123'),url('a%2Fb'),'https://example.org/in/sample/'])assert.equal(route(u,home,'skills'),null);
});

test('hidden homepage without links hands off after education, retaining uncounted certificates as partial',async()=>{
 const target=url('sample'),page=fakePage(),evaluate=page.evaluate;
 const cert=target+'details/certifications/',edu=target+'details/education/';
 page.evaluate=async script=>{
  if(String(script).includes('discoverOwnDetailLinks')){
   if(page.calls.goto.at(-1)===cert)return {url:cert,bottom:true,hidden:false,busy:false,cards:['One','Two'],count:2,expected:0,sections:{}};
   return {url:target,name:'Person sample',hidden:true,bottom:true,busy:true,placeholders:2,pending:[],sections:{}};
  }
  return evaluate(script);
 };
 const result=await readProfileFromPage(page,target,0,{adaptive:true,certificates:true,
  getCommand:name=>name==='hunter-linkedin/profile-education'?{func:async detail=>{
   await detail.goto(edu);return {status:'ok',items:[{school:'School',raw_text:'School'}]};
  }}:undefined});
 assert.deepEqual(page.calls.goto,[target,edu,cert]);
 assert.equal(result.certification_detail.reason,'observed_unverified_total');
 assert.equal(result.certification_detail.expected,null);
 assert.equal(result.certification_detail.cards.length,2);
 assert.ok(result.incomplete_sections.includes('certifications'));
});

test('only a hidden ephemeral adapter homepage selects its own target once',async()=>{
 const {prepareBackgroundHome}=await import('../profile-read-batch.js');
 const selected=[];
 const page={contextId:'profile',windowMode:'background',surface:'adapter',siteSession:'ephemeral',
   getActivePage:()=> 'bound-id',selectTab:async id=>selected.push(id),evaluate:async()=> 'visible'};
 for(const override of [{surface:'browser'},{siteSession:'shared'},{windowMode:'foreground'},
   {getActivePage:()=>0},{getActivePage:()=>''},{contextId:null}]){
   assert.equal(await prepareBackgroundHome({...page,...override},'hidden'),null);
 }
 for(const state of ['visible','stale'])assert.equal(await prepareBackgroundHome(page,state),null);
 assert.equal(await prepareBackgroundHome(page,'hidden'),'visible');
 assert.deepEqual(selected,['bound-id']);
});
test('background selection cannot silently switch target or swallow uncertain outcomes',async()=>{
 const {prepareBackgroundHome}=await import('../profile-read-batch.js');
 let id='first';
 const page={contextId:'p',windowMode:'background',surface:'adapter',siteSession:'ephemeral',
   getActivePage:()=>id,selectTab:async()=>{id='other'}};
 await assert.rejects(prepareBackgroundHome(page,'hidden'),{code:'profile_identity_mismatch'});
 await assert.rejects(prepareBackgroundHome({...page,selectTab:async()=>{throw Error('unknown outcome')}},'hidden'),/unknown outcome/);
});
test('blank preparation binds only a newly owned ephemeral page before navigation',async()=>{
 const {bindBlankHome}=await import('../profile-read-batch.js');
 let target,opens=0;
 const page={contextId:'profile',windowMode:'background',surface:'adapter',siteSession:'ephemeral',
   getActivePage:()=>target,setActivePage:id=>{target=id},newTab:async(...args)=>{assert.deepEqual(args,[]);opens++;return 'own'},
   evaluate:async()=> 'visible'};
 for(const change of [{surface:'browser'},{windowMode:'foreground'},{siteSession:'shared'}])
   assert.equal(await bindBlankHome({...page,...change}),null);
 assert.equal(await bindBlankHome(page),'visible');
 assert.equal(target,'own');
 assert.equal(await bindBlankHome(page),null);
 assert.equal(opens,1);
});

test('only proven local deadline before dispatch ends the attempt without freezing the account',async t=>{
 const {stagePage}=await import('../lib/section-read.js');
 for(const forged of [false,true]){
  const dir=mkdtempSync(join(tmpdir(),'profile-deadline-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let visits=0;
  const page=stagePage({goto(){visits++;throw Object.assign(new Error('timeout'),{code:'page_operation_timeout',details:{dispatched:false}});}},
    {deadlineMs:forged?Infinity:1,now:()=>2});
  const result=await runProfileBatch({urls:[url('a'),url('b')],outputDir:join(dir,'output'),accountProfile:'test-profile',stateRoot:join(dir,'state'),readProfile:()=>page.goto(),onProgress:()=>{}});
  assert.equal(visits,Number(forged));
  assert.equal(result.summary.stopped,'page_operation_timeout');
  assert.equal(result.summary.recovery_required,forged);
  assert.deepEqual(result.summary.unprocessed_profiles,[url('b')]);
 }
});

test('verified education replaces only a pending homepage summary in delivery',async t=>{
 const {collectionState}=await import('../lib/profile-coverage.js');
 const base=url('sample'), source=base+'details/education/';
 const receipt={...row('sample'),homepage:{url:base,reason:'detail_routes_ready_homepage_partial',
   hidden:false,bottom:true,busy:true,scope_busy:false,placeholders:0,slots:[],unparsed:[],
   pending:['education'],states:{education:'loading',experience:'visible_summary_only'}},
   experience_status:'likely_complete',experience_coverage:'likely_complete',experience_items:[{title:'Teacher'}],
   education_status:'ok',education_coverage:'observed_items_only',education_text_source:'detail',
   education_source_url:source,education_diagnostics:{url:source,content_stable:true,wait_timed_out:false,
   loading_observed:false,rejected_rows:[],candidate_accounting:{accepted:1,total:1,rejected:0}},
   education_items:[{school:'School',profile_url:base,education_evidence:{same_page:true,source_url:source,page_excerpt:'School'}}]};
 const dir=mkdtempSync(join(tmpdir(),'summary-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const {summary}=await runProfileBatch({urls:[base],outputDir:dir,readProfile:async()=>receipt,onProgress:()=>{}});
 assert.equal(summary.selected_complete_total,1);
 const [saved]=JSON.parse(readFileSync(join(dir,'profiles.json')));
 assert.equal(saved.collection_status,'ok');
 assert.deepEqual(saved.homepage,receipt.homepage);
 assert.equal(saved.experience_coverage,'likely_complete');
 assert.equal(saved.homepage_resolution,'education_detail_verified');
 for(const mutate of [
  r=>r.homepage.pending.push('skills'),r=>r.homepage.scope_busy=true,r=>r.homepage.hidden=true,
  r=>r.homepage.unparsed.push('about'),r=>r.homepage.placeholders=1,r=>r.homepage.reason='timeout',
  r=>r.homepage.counts={education:2},r=>r.education_diagnostics.candidate_accounting.total=2,
  r=>r.education_items[0].education_evidence.same_page=false,r=>r.education_items[0].profile_url=url('other'),
  r=>r.education_diagnostics.url=url('other')+'details/education/',r=>r.education_diagnostics.wait_timed_out=true,
  r=>r.education_text_source='homepage_summary',r=>r.education_diagnostics.rejected_rows.push({}),
  r=>r.certification_detail={expected:13,cards:['one'],reason:'stable'},r=>r.collection_status='partial'
 ]){
   const copy=structuredClone(receipt);mutate(copy);
   assert.equal(collectionState(copy).collection_status,'partial',String(mutate));
 }
});
