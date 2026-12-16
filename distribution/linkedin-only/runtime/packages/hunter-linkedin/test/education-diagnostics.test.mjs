import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {buildEducationExtractionScript,normalizeEducationRows} from '../lib/anchor-sections.js';
import {readEducation} from '../lib/education-reader.js';
const url='https://www.linkedin.com/in/sample/';
function extraction(cards){
 const nodes=cards.map(lines=>({innerText:lines.join('\n'),querySelector:()=>null,querySelectorAll:()=>[]}));
 const section={innerText:'Education\n'+cards.flat().join('\n'),querySelectorAll:s=>s==='li, [role="listitem"]'?nodes:[]};
 const heading={textContent:'Education',closest:()=>section};
 return normalizeEducationRows(runInNewContext(buildEducationExtractionScript(),{document:{querySelector:()=>({querySelectorAll:()=>[heading]})},location:{href:url+'details/education/'}}));
}
test('school-only DOM card owns its following date, not preceding card date',()=>{
 const r=extraction([['University','Bachelor','Sep 1993 – Jun 1996'],['Warwick School','Sep 1987 – Jun 1993']]);
 assert.equal(r.items.length,2);assert.equal(r.items[1].date_range,'Sep 1987 – Jun 1993');assert.equal(r.diagnostics.rejected_rows.length,0);
});
test('two dates within an unbounded card remain explicitly unresolved',()=>{
 const r=extraction([['Sep 1993 – Jun 1996','Warwick School','Sep 1987 – Jun 1993']]);
 assert.equal(r.items.length,0);assert.equal(r.diagnostics.rejected_rows[0].reason,'ambiguous_date_ownership');
 assert.deepEqual(Array.from(r.diagnostics.rejected_rows[0].unassigned_dates),['Sep 1993 – Jun 1996','Sep 1987 – Jun 1993']);
});
test('same school distinct cards preserve both qualifications and dates',()=>{
 const r=extraction([['University','Bachelor','1990 – 1993'],['University','Master','1993 – 1996']]);
 assert.equal(r.items.length,2);assert.equal(r.diagnostics.rejected_rows.length,0);
});
test('timing separates navigation, identity, first body, stability and exit',async()=>{
 let t=0;const page={goto:async()=>{t+=3000},evaluate:async s=>String(s).includes('education_rows')?{education_rows:t>=9000?[{school:'School',raw_text:'School'}]:[]}:{url:url+'details/education/',loading_observed:t<9000}};
 const r=await readEducation(page,url,{maxWaitMs:20000,now:()=>t,pause:async ms=>{t+=ms}});
 assert.equal(r.status,'ok');assert.equal(r.diagnostics.timings.navigation_started_ms,0);assert.equal(r.diagnostics.timings.navigation_completed_ms,3000);assert.equal(r.diagnostics.timings.identity_confirmed_ms,3000);assert.ok(r.diagnostics.timings.first_body_ms>=9000);assert.ok(r.diagnostics.timings.content_stable_ms>=10500);assert.equal(r.diagnostics.timings.exited_ms,t);
});
test('explicit network error stops early without declaring empty',async()=>{
 let t=0;const page={goto:async()=>{},evaluate:async s=>String(s).includes('education_rows')?{education_rows:[]}:{url:url+'details/education/',network_error_observed:true}};
 const r=await readEducation(page,url,{maxWaitMs:45000,now:()=>t,pause:async ms=>{t+=ms}});
 assert.equal(r.status,'network_error');assert.equal(r.coverage,'incomplete');assert.ok(t<45000);
});

function anchorExtraction(cards) {
 const anchors=cards.map(lines=>({tagName:'A',querySelectorAll:()=>lines.map(innerText=>({innerText})),getAttribute:()=>'/school/example/',parentElement:{tagName:'DIV',children:[]}}));
 const section={innerText:'Education\n'+cards.flat().join('\n'),querySelectorAll:s=>s==='a[href*="/school/"]'?anchors:[]};
 const heading={textContent:'Education',closest:()=>section};
 return normalizeEducationRows(runInNewContext(buildEducationExtractionScript(),{document:{querySelector:()=>({querySelectorAll:()=>[heading]})},location:{href:url+'details/education/'}}));
}
test('school anchors expose separate DOM boundaries for adjacent date ranges',()=>{
 const r=anchorExtraction([['University of Oxford','Bachelor of Arts - BA, HISTORY','Sep 1993 – Jun 1996'],['Warwick School','Sep 1987 – Jun 1993']]);
 assert.equal(r.items.length,2);
 assert.equal(r.diagnostics.rejected_rows.length,0);
 assert.equal(r.diagnostics.card_boundaries.length,2);
 assert.equal(r.diagnostics.card_boundaries[1].boundary,'school_anchor');
 assert.deepEqual(Array.from(r.diagnostics.card_boundaries[1].lines),['Warwick School','Sep 1987 – Jun 1993']);
});
test('school anchor with competing dates cannot silently choose the first',()=>{
 const r=anchorExtraction([['Warwick School','Sep 1993 – Jun 1996','Sep 1987 – Jun 1993']]);
 assert.equal(r.items.length,0);
 assert.equal(r.diagnostics.rejected_rows[0].boundary,'school_anchor');
 assert.equal(r.diagnostics.rejected_rows[0].unassigned_dates.length,2);
});

test('transport timeout retains previously identity-checked items and extraction timing', async () => {
 let t=0, reads=0;
 const page={goto:async()=>{t=5},evaluate:async script=>{
   if(String(script).includes('education_rows')){
     t+=10;
     if(++reads===2)throw Object.assign(new Error('timed out'),{code:'page_operation_timeout'});
     return {education_rows:[{school:'School',raw_text:'School'}]};
   }
   return {url:url+'details/education/',main_observed:true,heading_found:true};
 }};
 await assert.rejects(readEducation(page,url,{now:()=>t,pause:async ms=>{t+=ms}}),error=>{
   assert.equal(error.details.timeout_stage,'extract');
   assert.equal(error.details.coverage,'incomplete');
   assert.equal(error.details.last_verified_items[0].school,'School');
   assert.equal(error.details.timings.extraction_roundtrip_ms,20);
   assert.equal(error.details.timings.controls_ready_ms,5);
   assert.equal(error.details.timings.remaining_budget_at_identity_ms,44995);
   assert.equal(error.details.timings.body_observation_window_ms,770);
   return true;
 });
});

test('registered education command delegates navigation to the education reader', async () => {
 const {getRegistry} = await import('@jackwener/opencli/registry');
 await import('../profile-education.js');
 assert.equal(getRegistry().get('hunter-linkedin/profile-education').navigateBefore, false);
});

test('slow navigation leaves five seconds for delayed education on the same page', async () => {
 let clock = 0;
 const page = {
   goto: async () => { clock = 40000; },
   evaluate: async script => String(script).includes('education_rows')
     ? { education_rows: clock >= 43000 ? [{school:'School', raw_text:'School'}] : [] }
     : { url: url+'details/education/', loading_observed: clock < 43000 }
 };
 const result = await readEducation(page,url,{now:()=>clock,pause:async ms=>{clock+=ms;}});
 assert.equal(result.status,'ok');
 assert.equal(result.diagnostics.timings.remaining_budget_at_identity_ms,5000);
 assert.equal(result.diagnostics.timings.body_observation_window_ms,4500);
});

test('navigation timeout has no identity sample or body window', async () => {
 const page = {goto:async()=>{throw Object.assign(new Error('timeout'),{code:'page_operation_timeout'});}};
 await assert.rejects(readEducation(page,url),error=>{
   assert.equal(error.details.timings.remaining_budget_at_identity_ms,null);
   assert.equal(error.details.timings.body_observation_window_ms,0);
   return true;
 });
});

test('shell without education remains incomplete and preserves every completed observation', async () => {
 let t=0;
 const page={goto:async()=>{},evaluate:async script=>String(script).includes('education_rows')
   ? {education_rows:[],section_text_length:0}
   : {url:url+'details/education/', main_observed:true, heading_found:false, loading_observed:t===0,
      empty_observed:false, network_error_observed:false,section_excerpt:''}};
 const r=await readEducation(page,url,{maxWaitMs:3000,now:()=>t,pause:async ms=>{t+=ms;}});
 assert.equal(r.status,'not_rendered');
 assert.equal(r.coverage,'incomplete');
 assert.equal(r.diagnostics.timings.first_body_ms,null);
 const history=r.diagnostics.observation_history;
 assert.equal(history.length,r.diagnostics.observations);
 assert.deepEqual(history.map(x=>x.elapsed_ms),[0,750,1500,2250]);
 assert.deepEqual(history.map(x=>x.loading),[true,false,false,false]);
 assert.ok(history.every(x=>x.main && !x.heading && !x.explicit_empty && x.item_count===0));
});

test('empty primary uses only one visible education section with a school link', () => {
 const main={innerText:'',querySelectorAll:()=>[]};
 function makeSection(visible=true){
   const anchor={querySelectorAll:()=>['School','BA','2000 – 2001'].map(innerText=>({innerText})),parentElement:{children:[]}};
   const section={innerText:'Education\nSchool\nBA\n2000 – 2001',
     getClientRects:()=>visible?[{}]:[], closest:()=>null, querySelector:()=>anchor,
     querySelectorAll:selector=>selector.includes('role="heading"')?[{innerText:'Education',closest:()=>section}]:
       selector.includes('/school/')?[anchor]:[]};
   return section;
 }
 function read(sections){
   return runInNewContext(buildEducationExtractionScript(),{document:{querySelector:()=>main,querySelectorAll:()=>sections},location:{href:url+'details/education/'}});
 }
 const found=read([makeSection(),makeSection(false)]);
 assert.equal(found.region_source,'alternate_education_section');
 assert.equal(found.education_rows[0].school,'School');
 for(const sections of [[],[makeSection(false)],[makeSection(),makeSection()]]){
   assert.equal(read(sections).education_rows.length,0);
 }
});
