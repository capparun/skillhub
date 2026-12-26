import test from 'node:test';
import assert from 'node:assert/strict';
import {readEducation} from '../lib/education-reader.js';
const url='https://www.linkedin.com/in/sample/';
function fixture({readyAt=0,empty=false,parserMiss=false,wrong=false}={}){
 let time=0,navigations=0;
 const page={goto:async(dest,opts)=>{assert.equal(dest,url+'details/education/');assert.deepEqual(opts,{waitUntil:'none'});navigations++;},evaluate:async script=>{
   if(String(script).includes('education_rows'))return {education_rows:time>=readyAt&&!empty&&!parserMiss?[{school:'Example University',degree:'Bachelor of Education',raw_text:'Example University | Bachelor of Education'}]:[],heading_found:time>=readyAt,section_text:parserMiss?'Visible school':''};
   return {url:wrong?'https://www.linkedin.com/login/':url+'details/education/',login:wrong,heading_found:time>=readyAt,candidate_count:parserMiss?1:0,empty_observed:empty&&time>=readyAt};
 }};
 return {page,options:{maxWaitMs:20000,now:()=>time,pause:async ms=>{time+=ms;}},get navigations(){return navigations;}};
}
test('late education is observed after more than three observations without renavigation',async()=>{
 const f=fixture({readyAt:6000});const r=await readEducation(f.page,url,f.options);
 assert.equal(r.status,'ok');assert.ok(r.diagnostics.observations>3);assert.equal(f.navigations,1);assert.equal(r.items[0].education_evidence.same_page,true);
});
test('absent section remains unknown within a bounded time',async()=>{
 const f=fixture({readyAt:99999});const r=await readEducation(f.page,url,f.options);
 assert.equal(r.status,'not_rendered');assert.equal(r.coverage,'incomplete');assert.equal(r.diagnostics.elapsed_ms,20000);assert.equal(r.diagnostics.content_stable,false);assert.equal(f.navigations,1);
});
test('only an explicit empty state is empty',async()=>{
 const f=fixture({empty:true});assert.equal((await readEducation(f.page,url,f.options)).status,'empty_section');
});
test('visible unparsed education remains parser_miss',async()=>{
 const f=fixture({parserMiss:true});assert.equal((await readEducation(f.page,url,f.options)).status,'parser_miss');
});
test('login redirects stop before further observations',async()=>{
 const f=fixture({wrong:true});await assert.rejects(readEducation(f.page,url,f.options),{code:'not_logged_in'});assert.equal(f.navigations,1);
});
test('slow rendering after 30s succeeds within 45s without another navigation',async()=>{
 const f=fixture({readyAt:30000});const r=await readEducation(f.page,url,{...f.options,maxWaitMs:45000});
 assert.equal(r.status,'ok');assert.equal(f.navigations,1);assert.ok(r.diagnostics.elapsed_ms>=31500&&r.diagnostics.elapsed_ms<45000);
});
test('navigation consumes the same budget as rendering',async()=>{
 let time=0,calls=0;const f=fixture();const page={goto:async()=>{time+=30000;},evaluate:async()=>{calls++;return {url:url+'details/education/',education_rows:[]};}};
 const r=await readEducation(page,url,{maxWaitMs:45000,now:()=>time,pause:async ms=>{time+=ms;}});
 assert.equal(r.status,'not_rendered');assert.equal(time,45000);assert.ok(calls>0);
});
test('loading partial rows cannot finish early; final stable rows are retained',async()=>{
 let time=0,navigations=0;
 const page={goto:async()=>navigations++,evaluate:async s=>String(s).includes('education_rows')?{education_rows:Array.from({length:time<30000?1:3},(_,i)=>({school:'School '+i})),heading_found:true}:{url:url+'details/education/',loading_observed:time<30000}};
 const r=await readEducation(page,url,{now:()=>time,pause:async ms=>{time+=ms;}});
 assert.equal(r.status,'ok');assert.equal(r.items.length,3);assert.equal(navigations,1);assert.ok(time>=31500);
});
test('persistent loading never reports successful completeness',async()=>{
 let time=0;const page={goto:async()=>{},evaluate:async s=>String(s).includes('education_rows')?{education_rows:[{school:'School'}]}:{url:url+'details/education/',loading_observed:true}};
 const r=await readEducation(page,url,{maxWaitMs:3000,now:()=>time,pause:async ms=>{time+=ms;}});
 assert.equal(r.status,'not_rendered');assert.equal(r.items.length,1);assert.equal(r.coverage,'incomplete');assert.equal(r.diagnostics.wait_timed_out,true);
});
test('navigation slower than the former 20s cap is allowed inside the total budget',async()=>{
 let time=0;const page={goto:async()=>{time=25000;},evaluate:async s=>String(s).includes('education_rows')?{education_rows:[{school:'School'}]}:{url:url+'details/education/'}};
 const r=await readEducation(page,url,{now:()=>time,pause:async ms=>{time+=ms;}});
 assert.equal(r.status,'ok');assert.ok(time>=26500&&time<45000);
});

test('12-second budget preserves verified rows that arrive too late to stabilize', async () => {
  const f = fixture({ readyAt: 11250 });
  const result = await readEducation(f.page, url, { ...f.options, maxWaitMs: 12000 });
  assert.equal(f.navigations, 1);
  assert.equal(result.diagnostics.timings.first_body_ms, 11250);
  assert.equal(result.diagnostics.elapsed_ms, 12000);
  assert.equal(result.diagnostics.timings.content_stable_ms, null);
  assert.equal(result.diagnostics.wait_timed_out, true);
  assert.equal(result.coverage, 'incomplete');
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].education_evidence.same_page, true);
});

test('12-second budget lets late education settle when time remains', async () => {
  const f = fixture({ readyAt: 9000 });
  const result = await readEducation(f.page, url, { ...f.options, maxWaitMs: 12000 });
  assert.equal(f.navigations, 1);
  assert.equal(result.diagnostics.timings.first_body_ms, 9000);
  assert.equal(result.diagnostics.timings.content_stable_ms, 10500);
  assert.equal(result.status, 'ok');
  assert.equal(result.coverage, 'observed_items_only');
  assert.equal(result.items.length, 1);
});

import {runInNewContext} from 'node:vm';
import {observeSection} from '../lib/section-read.js';

test('education URL rejects stale Experience headings and unrelated empty messages', () => {
  function observe(innerText) {
    const main = {innerText, querySelector:()=>null, querySelectorAll:()=>[]};
    return runInNewContext('('+observeSection.toString()+')()', {
      location: new URL(url+'details/education/'),
      document: {body:main, querySelector:()=>main, readyState:'complete'},
    });
  }
  const stale = observe('Experience\nNothing to see for now\nExperience that Alex adds will appear here.');
  assert.equal(stale.heading_found,false);
  assert.equal(stale.empty_observed,false);
  for (const text of ['暂无工作经历','No experience yet','My research found no education entries in this survey']) {
    assert.equal(observe(text).empty_observed,false);
  }
  for (const text of ['暂无教育经历','No education yet.','Nothing to see for now\nEducation that Alex adds will appear here.']) {
    assert.equal(observe('Education\n'+text).empty_observed,true);
  }
});

test('a sparse first render without a spinner waits for delayed second card',async()=>{
 let time=0;
 const page={goto:async()=>{},evaluate:async s=>String(s).includes('education_rows')
  ?{education_rows:[{school:'First'},{school:'Second'}].slice(0,time>=3000?2:1)}
  :{url:url+'details/education/',loading_observed:false}};
 const r=await readEducation(page,url,{now:()=>time,pause:async ms=>{time+=ms;}});
 assert.equal(r.items.length,2);
 assert.equal(r.coverage,'observed_items_only');
 assert.ok(time>=4500 && time<6000);
});

test('delayed shell stays unknown until a late spinner gives way to five cards',async()=>{
 let time=0;
 const page={goto:async()=>{time=1284;},evaluate:async s=>String(s).includes('education_rows')
  ? {education_rows:time<13245?[]:Array.from({length:5},(_,i)=>({school:'School '+i}))}
  : {url:url+'details/education/',main_observed:true,heading_found:time>=13245,
     loading_observed:time>=12476&&time<13245,empty_observed:false}};
 const result=await readEducation(page,url,{now:()=>time,pause:async ms=>{time+=ms;}});
 assert.equal(result.status,'ok');
 assert.equal(result.items.length,5);
 assert.ok(result.diagnostics.observation_history.some(o=>o.loading));
 assert.ok(result.diagnostics.timings.first_body_ms>=13245);
});

test('education waits for a same-person route transition without reading the previous section', async () => {
  const f = fixture();
  let checks = 0;
  let extracts = 0;
  const evaluate = f.page.evaluate;
  f.page.evaluate = async script => {
    if (String(script).includes('education_rows')) {
      extracts++;
      assert.ok(checks > 2);
    } else if (++checks <= 2) {
      return {url: url + 'details/experience/'};
    }
    return evaluate(script);
  };
  const result = await readEducation(f.page, url, f.options);
  assert.equal(result.status, 'ok');
  assert.equal(result.diagnostics.pending_navigation_checks, 2);
  assert.equal(f.navigations, 1);
  assert.ok(extracts > 0);
});

test('education stops immediately on an unrelated profile and records the failed stage', async () => {
  const f = fixture();
  f.page.evaluate = async () => ({url: 'https://www.linkedin.com/in/other/details/education/'});
  await assert.rejects(readEducation(f.page, url, f.options), error => {
    assert.equal(error.code, 'profile_identity_mismatch');
    assert.equal(error.details.page_identity_stage, 'page_identity');
    assert.equal(error.details.page_identity_state, 'unexpected_page');
    assert.equal(error.details.pending_navigation_checks, 0);
    return true;
  });
});

test('education stops at the commit deadline if the old route persists', async () => {
  const f = fixture();
  f.page.evaluate = async () => ({url: url + 'details/experience/'});
  await assert.rejects(readEducation(f.page, url, {...f.options, maxWaitMs:5000}), error => {
    assert.equal(error.code, 'profile_identity_mismatch');
    assert.equal(error.details.page_identity_state, 'same_profile_experience');
    assert.equal(error.details.elapsed_ms, 3000);
    return true;
  });
  assert.equal(f.navigations, 1);
});

function hiddenFixture({loading=false,readyAt=Infinity,visible=false,batch=true}={}){
 let time=0;
 const page={goto:async()=>{},evaluate:async script=>{
  const ready=time>=readyAt;
  if(String(script).includes('education_rows'))return {education_rows:ready?[{school:'Example',raw_text:'Example'}]:[],section_text:ready?'Example':''};
  return {url:url+'details/education/',main_observed:true,heading_found:ready,empty_observed:false,
   candidate_count:0,loading_observed:loading&&!ready,network_error_observed:false,section_excerpt:'',
   education_region:{visibility:visible?'visible':'hidden',document_ready_state:'complete',body_has_heading:ready,selected_has_heading:ready,selected_text_length:0}};
 }};
 return readEducation(page,url,{stopOnHiddenStall:batch,now:()=>time,pause:async ms=>{time+=ms;}});
}
test('only a continuously blank hidden batch shell stops early, never reports empty',async()=>{
 const r=await hiddenFixture();
 assert.equal(r.status,'not_rendered');assert.equal(r.coverage,'incomplete');
 assert.equal(r.diagnostics.stop_reason,'hidden_no_progress');assert.equal(r.diagnostics.wait_timed_out,false);
 assert.equal(r.diagnostics.elapsed_ms,30000);
 for(const options of [{visible:true},{batch:false}])assert.equal((await hiddenFixture(options)).diagnostics.elapsed_ms,45000);
});
test('progress retains the full budget and late content can stabilize past the stall cutoff',async()=>{
 for(const opts of [{readyAt:15000},{readyAt:23000},{readyAt:33000,loading:true}]){
  const r=await hiddenFixture(opts);assert.equal(r.status,'ok');assert.equal(r.items[0].school,'Example');
 }
});

test('a hidden page rendering at the no-progress boundary still gets time to settle',async()=>{
 const result=await hiddenFixture({readyAt:30000});
 assert.equal(result.status,'ok');
 assert.equal(result.diagnostics.content_stable,true);
 assert.ok(result.diagnostics.elapsed_ms>30000 && result.diagnostics.elapsed_ms<=45000);
});

async function transient(signal) {
 let time=0, before=true;
 const page={goto:async()=>{},evaluate:async script=>{
  if(String(script).includes('education_rows')){
   const schools=['disappear','empty'].includes(signal) && time>0?[]:time>=2250?['One','Two','Three']:['One','Two'];
   return {education_rows:schools.map(school=>({school,raw_text:school}))};
  }
  const pulse=before && time===1500;
  before=!before;
  return {url:url+'details/education/',main_observed:true,heading_found:signal!=='disappear'||!time,
   empty_observed:signal==='empty' && time>0,loading_observed:pulse&&signal==='spinner',network_error_observed:pulse&&signal==='network'};
 }};
 return readEducation(page,url,{now:()=>time,pause:async ms=>{time+=ms;},maxWaitMs:6000});
}
test('pre-extraction spinner resets stability before the last school arrives',async()=>{
 const r=await transient('spinner');
 assert.equal(r.status,'ok');assert.equal(r.items.length,3);
});
test('a pre-extraction network error cannot become stable success',async()=>{
 assert.equal((await transient('network')).status,'network_error');
});
test('disappearing schools remain diagnostic evidence only',async()=>{
 const r=await transient('disappear');
 assert.equal(r.status,'not_rendered');assert.equal(r.items.length,0);
 assert.equal(r.diagnostics.last_verified_items.length,2);
});

test('an empty message after observed schools cannot certify an empty education history',async()=>{
 const r=await transient('empty');
 assert.equal(r.status,'not_rendered');
 assert.equal(r.diagnostics.stop_reason,'conflicting_empty_state');
 assert.equal(r.diagnostics.last_verified_items.length,2);
});
