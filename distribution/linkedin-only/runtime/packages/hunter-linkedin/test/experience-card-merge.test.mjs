import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mergeExperienceCards} from '../lib/section-read.js';
import {readExperienceEmployer} from '../lib/profile-evidence.js';
const url='https://www.linkedin.com/in/sample/';
const card={title:'UI Design Director',company:'MedSci Healthcare',date_range:'Mar 2008 - Oct 2010',description:'',evidence_header:'MedSci Healthcare | UI Design Director | Mar 2008 - Oct 2010'};
test('newly recovered grouped roles retain canonical profile identity',()=>{
 const rows=mergeExperienceCards([], [card,{...card,date_range:'Mar 2008 - Apr 2012'}],url);
 assert.equal(rows.length,2);assert(rows.every(r=>r.profile_url===url));
});
test('bounded card description replaces cross-company contamination without mutating input',()=>{
 const original={...card,company:'Full-time',description:'Original work. Next Company',skills:'Teaching'};
 const rows=mergeExperienceCards([original],[{...card,description:'Original work.'}],url);
 assert.equal(rows.length,1);assert.equal(rows[0].description,'Original work.');assert.equal(rows[0].skills,'Teaching');assert.equal(original.company,'Full-time');
});
test('typographic date dash differences do not duplicate roles',()=>{
 const rows=mergeExperienceCards([{...card,date_range:'Mar 2008 – Oct 2010'}],[card],url);assert.equal(rows.length,1);
});
test('ambiguous same-title same-date roles do not receive arbitrary employer data',()=>{
 const originals=[{...card,company:'A'},{...card,company:'B'}];assert.deepEqual(mergeExperienceCards(originals,[card],url),originals);
 const rows=mergeExperienceCards(originals,[{...card,company:'B',description:'Verified B'}],url);assert.equal(rows[0].description,'');assert.equal(rows[1].description,'Verified B');
});
test('explicit employment type protects a company named Freelance from reinterpretation',()=>{
 const row={company:'Freelance',employment_type:'Self-employed'};assert.equal(readExperienceEmployer(row,'').row,row);
});
test('malformed card rejects instead of silently losing recovered roles',()=>{
 assert.throws(()=>mergeExperienceCards([], [{}],url),{code:'invalid_section_payload'});
});

test('registered experience command emits recovered grouped roles with identity and final counts',async()=>{
 const {fileURLToPath}=await import('node:url');
 const {getRegistry}=await import('@jackwener/opencli/registry');
 const {installLinkedInCompatibility}=await import('../../../linkedin-compat.js');
 await installLinkedInCompatibility(fileURLToPath(new URL('../../../node_modules/@jackwener/opencli/',import.meta.url)));
 let navigations=0,strings=0;
 const target=url+'details/experience/';
 const page={goto:async()=>{navigations++;},wait:async()=>{},evaluate:async script=>{
  if(typeof script==='string')return ++strings===1?false:{experienceRows:[]};
  if(script.name==='observeSection')return {url:target,heading_found:true,candidate_count:1};
  if(script.name==='readUndatedExperience')return [];
  if(script.name==='readExperienceCards')return [card,{...card,date_range:'Mar 2008 - Apr 2012'}];
  if(script.name==='scrollContent')return undefined;
  return {url:target,text:'Experience\nMedSci Healthcare\n6 yrs 2 mos\nUI Design Director'};
 }};
 const result=await getRegistry().get('linkedin/profile-experience').func(page,{'profile-url':url,diagnostics:true});
 assert.equal(navigations,1);assert.equal(result.status,'ok');assert.equal(result.items.length,2);
 assert(result.items.every(row=>row.profile_url===url&&row.total_count===2&&row.company==='MedSci Healthcare'));
 assert.deepEqual(result.items.map(row=>row.rank),[1,2]);
});

test('structural role header replaces a shifted fallback row without leaving a duplicate',()=>{
 const bad={title:'• Advised the previous outreach team',company:'AmeriCorps VISTA Member',date_range:'Nov 2013 - Oct 2014'};
 const recovered={title:'AmeriCorps VISTA Member',company:'Student Veterans of America',date_range:'Nov 2013 - Oct 2014',raw_text:'AmeriCorps VISTA Member Nov 2013 - Oct 2014 · 1 yr',evidence_header:'Student Veterans of America | AmeriCorps VISTA Member | Nov 2013 - Oct 2014 · 1 yr'};
 const rows=mergeExperienceCards([bad],[recovered],url);
 assert.equal(rows.length,1);assert.equal(rows[0].title,recovered.title);assert.equal(rows[0].company,recovered.company);
 assert.deepEqual(rows[0].recovered_from,bad);
});
test('ambiguous shifted fallback rows are preserved instead of arbitrarily overwritten',()=>{
 const bad={title:'previous prose',company:'Member',date_range:'2013 - 2014'};
 const card={title:'Member',company:'Company',date_range:'2013 - 2014',raw_text:'Member 2013 - 2014',evidence_header:'Company | Member | 2013 - 2014'};
 const rows=mergeExperienceCards([bad,{...bad,title:'other prose'}],[card],url);assert.equal(rows.length,3);assert.equal(rows[0].title,'previous prose');assert.equal(rows[1].title,'other prose');
});
