import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {exportCandidateProfiles,toCandidateProfile} from '../lib/candidate-profile-export.js';
const url='https://www.linkedin.com/in/example/';
const row={name:'Example',profile_url:url,homepage:{url,name:'Example',observed_at:'2026-12-18T00:00:00Z',
 sections:{skills:'Teaching'},states:{skills:'visible_summary_only'},counts:{skills:3}},
 experience_status:'empty_section',education_status:'not_rendered'};
test('explicit empty, unobserved section, incomplete counted skills and photo are distinct',()=>{
 const value=toCandidateProfile(row);
 assert.equal(value.schema,'candidate-profile.v1');
 assert.equal(value.sections.find(x=>x.key==='Experience').status,'empty');
 assert.equal(value.sections.find(x=>x.key==='Education').status,'partial');
 assert.equal(value.sections.find(x=>x.key==='Skills').total,3);
 assert.equal(value.photo.status,'unavailable');
 assert.throws(()=>toCandidateProfile({...row,profile_url:url+'other'}),/identity_unverified/);
});
test('repeat local export keeps identical bytes and manifest hashes', t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'candidate-export-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const first=exportCandidateProfiles([row],dir);
 const second=exportCandidateProfiles([row],dir);
 assert.equal(second.platform_reads,0);
 assert.deepEqual(first.entries,second.entries);
 const [entry]=JSON.parse(fs.readFileSync(second.manifest,'utf8'));
 assert.equal(createHash('sha256').update(fs.readFileSync(entry.receipt.path)).digest('hex'),entry.receipt.sha256);
});

test('observed experience count is never substituted for a platform total',()=>{
 const item={title:'Teacher',company:'School',start_date:'2023',end_date:'Present',total_count:1,evidence_lines:['2023 – Present']};
 const result=toCandidateProfile({...row,experience_status:'likely_complete',experience_coverage:'likely_complete',
  experience_items:[item],experience_diagnostics:{rejected_rows:[],scroll:{reason:'bottom_stable',pagination_trace:{responses:[]}}}});
 const section=result.sections.find(x=>x.key==='Experience');
 assert.equal(section.status,'partial');
 assert.equal(section.reason,'likely_complete');
 assert.deepEqual(section.coverage,{classification:'visible_exhausted',observedCount:1,expectedCount:null,expectedCountSource:null,
  termination:'bottom_stable',continuationEvidence:'not_observed',paginationCapture:'no_responses',rejectedCount:0});
});

test('ambiguous skills and homepage summaries remain distinct',()=>{
 const result=toCandidateProfile({...row,skills_detail:{url:url+'details/skills/',cards:['Teaching','Science','Maths'],expected:3,ambiguous_cards:true,reason:'timeout'}});
 const section=result.sections.find(x=>x.key==='Skills');
 assert.equal(section.status,'partial');
 assert.equal(section.reason,'coverage_unverified');
 assert.equal(section.coverage.classification,'parse_failed');
 assert.equal(section.coverage.observedCount,3);
 assert.equal(toCandidateProfile(row).sections.find(x=>x.key==='Skills').coverage.observedCount,null);
});

test('stable uncounted detail retains partial and requires bottom evidence',()=>{
 const detail={url:url+'details/certifications/',reason:'observed_unverified_total',expected:null,
   cards:['A','B'],count:2,bottom:true,busy:false,hidden:false,placeholders:0};
 const get=patch=>toCandidateProfile({...row,certification_detail:{...detail,...patch}}).sections.find(s=>s.key==='Licenses & certifications');
 const s=get({});
 assert.equal(s.status,'partial');
 assert.equal(s.reason,'coverage_unverified');
 assert.equal(s.coverage.expectedCount,null);
 assert.equal(s.coverage.classification,'visible_exhausted');
 for(const patch of [{busy:true},{bottom:false},{hidden:true},{reason:'timeout'},{placeholders:1},{count:3},{cards:['A','A']}])
   assert.notEqual(get(patch).coverage.classification,'visible_exhausted');
 assert.equal(get({expected:3}).coverage.classification,'known_incomplete');
 assert.equal(get({reason:'stable',expected:2,busy:true}).status,'partial');
});
test('verified education cards do not imply a platform total and timeout survives export',()=>{
 const item={school:'School',raw_text:'School | Degree',education_evidence:{source_url:url+'details/education/',same_page:true}};
 const diagnostics={stop_reason:'stable_ok',content_stable:true,wait_timed_out:false,rejected_rows:[],
   candidate_accounting:{scope:'visible_detail_cards',accepted:1,rejected:0,total:1}};
 const get=patch=>toCandidateProfile({...row,education_status:'ok',education_items:[item],education_diagnostics:diagnostics,...patch}).sections.find(s=>s.key==='Education');
 const s=get({});
 assert.equal(s.status,'partial');
 assert.equal(s.coverage.expectedCount,null);
 assert.equal(s.coverage.visibleCardsVerified,true);
 assert.equal(s.coverage.classification,'indeterminate');
 assert.notEqual(get({education_diagnostics:{...diagnostics,wait_timed_out:true}}).coverage.visibleCardsVerified,true);
 assert.equal(get({education_items:[],education_status:'timeout',education_diagnostics:{timeout_stage:'navigation'}}).coverage.termination,'timeout');
});

test('batch and export reject contradictory evidence even with a claimed total',async()=>{
 const {collectionState}=await import('../lib/profile-coverage.js');
 const value={...row,education_status:'empty_section',homepage:{...row.homepage,reason:'stable'},
   certification_detail:{url:url+'details/certifications/',reason:'stable',expected:2,
     cards:['A','A'],count:2,bottom:true,busy:false}};
 assert.deepEqual(collectionState(value).incomplete_sections,['certifications']);
 const section=toCandidateProfile(value).sections.find(x=>x.key==='Licenses & certifications');
 assert.equal(section.status,'partial');
 assert.notEqual(section.coverage.classification,'confirmed_complete');
});

test('pinned OpenCLI command sources match the runtime dependency',()=>{
 const base=new URL('../../../',import.meta.url);
 const version=JSON.parse(fs.readFileSync(new URL('package.json',base))).dependencies['@jackwener/opencli'];
 const contracts=JSON.parse(fs.readFileSync(new URL('packages/linkedin-workflow/src/direct-command-contracts.json',base))).contracts;
 const sources=contracts.map(c=>c.source).filter(s=>s?.startsWith('@jackwener/opencli@'));
 assert.ok(sources.length>0);
 for(const source of sources)assert.ok(source.startsWith('@jackwener/opencli@'+version+'/'),source);
});

test('one month role and undated fallback of exactly the same card are delivered once',()=>{
 const raw_text='Teacher School Dec 2013 · 1 mo City', base={company:'School',title:'Teacher',raw_text};
 const s=toCandidateProfile({...row,experience_items:[{...base,source_card_id:'card',date_status:'not_listed'},
 {...base,start_date:'Dec 2013',date_range:'Dec 2013',evidence_lines:['Teacher','School','Dec 2013 · 1 mo','City']}]}).sections.find(x=>x.key==='Experience');
 assert.equal(s.items.length,1);
 assert.deepEqual(s.items[0].end,{year:2013,month:12});
 assert.equal(s.items[0].current,false);
});
test('a lone month without duration retains known fields and flags the missing end',()=>{
 const s=toCandidateProfile({...row,experience_diagnostics:{rejected_rows:[]},experience_items:[{company:'School',title:'Teacher',start_date:'Jun 2026',date_range:'Jun 2026',evidence_lines:['Teacher','School','Jun 2026']}]}).sections.find(x=>x.key==='Experience');
 assert.equal(s.status,'partial');assert.equal(s.items[0].title,'Teacher');assert.deepEqual(s.items[0].start,{year:2026,month:6});
 assert.equal(s.items[0].current,undefined);assert.equal(s.coverage.unstructuredCount,1);
});
test('portrait unavailable reasons are retained without leaking bytes',()=>{
 assert.equal(toCandidateProfile(row).photo.reason,'not_requested');
 assert.deepEqual(toCandidateProfile({...row,photo:{profile_url:url+'x',verified:true,dataUrl:'private'}}).photo,{status:'unavailable',reason:'identity_unverified'});
});
