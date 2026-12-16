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

let compatibilityInstalled;

for (const delay of [0,1000,5000]) {
 const ready=delay===0;
 test(`registered experience command preserves coverage with initial card delay=${delay}`,async t=>{
  const {fileURLToPath}=await import('node:url');
  const {getRegistry}=await import('@jackwener/opencli/registry');
  const {installLinkedInCompatibility}=await import('../../../linkedin-compat.js');
  await (compatibilityInstalled ??= installLinkedInCompatibility(fileURLToPath(new URL('../../../node_modules/@jackwener/opencli/',import.meta.url))));
  let navigations=0,strings=0,clock=0;
  // Observed last-batch pattern: a spinner clears, new cards render, then the
  // bottom settles. The response has no next-page command or explicit total.
  t.mock.method(performance,'now',()=>clock);
  const target=url+'details/experience/';
  const page={goto:async()=>{navigations++;},wait:async duration=>{clock += 1000 * (duration?.time ?? duration);},evaluate:async script=>{
   if(typeof script==='string')return ++strings===1?false:{experienceRows:[]};
   if(String(script)==='() => location.href')return target;
   if(script.name==='observeSection')return {url:target,heading_found:true,candidate_count:1,loading_observed:clock<delay};
   if(script.name==='readUndatedExperience')return [];
   if(script.name==='readExperienceCards')return [card,{...card,date_range:'Mar 2008 - Apr 2012'}];
   if(script.name==='scrollContent')return undefined;
   if(script.name==='advanceExperienceScroll'){
    const busy = clock < 6400;
    return {top:busy?988:1444,height:busy?1644:2100,viewport:656,busy,
     list_tail:busy?'placeholder':'card',card_count:busy?10:13,
     lazy_column:true,visibility:'visible',tail_key:busy?null:'last-card'};
   }
   return {url:target,text:'Experience\nMedSci Healthcare\n6 yrs 2 mos\nUI Design Director'};
  }};
  assert.equal(getRegistry().get('linkedin/profile-experience').siteSession,'ephemeral');
  assert.equal(getRegistry().get('linkedin/profile-experience').defaultWindowMode,'background');
  const result=await getRegistry().get('linkedin/profile-experience').func(page,{'profile-url':url,diagnostics:true});
  assert.equal(navigations,1);assert.equal(result.status,'likely_complete');assert.equal(result.coverage,'likely_complete');assert(result.items.every(row=>row.coverage==='likely_complete'));assert.equal(result.items.length,2);
  assert(result.items.every(row=>row.profile_url===url&&row.total_count===2&&row.company==='MedSci Healthcare'));
  assert.deepEqual(result.items.map(row=>row.rank),[1,2]);
  assert.ok(['bottom_stable','terminal_card_stable'].includes(result.diagnostics.scroll.reason));
  assert.equal(result.diagnostics.scroll.last_sample.at_bottom,true);
  assert.equal(result.diagnostics.navigation_timings.page_wait_skipped,ready);
  assert.equal(result.diagnostics.navigation_timings.page_wait_completed_ms,delay);
 });
}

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


test('matching role and dates with different named employers are preserved',()=>{
 const prior={title:'Teacher',company:'First School',date_range:'2020 - 2021'};
 const next={title:'Teacher',company:'Second School',date_range:'2020 - 2021'};
 assert.deepEqual(mergeExperienceCards([prior],[next],url).map(row=>row.company),['First School','Second School']);
});

test('removes a location misread as a title when its role and date match the card',()=>{
 const bad={title:'Changchun, Jilin, China',company:'PYP Homeroom Teacher',date_range:'Aug 2008 - Present'};
 const card={title:'PYP Homeroom Teacher',company:'Example School',date_range:'Aug 2008 - Present',raw_text:'PYP Homeroom Teacher Aug 2008 - Present Changchun, Jilin, China',evidence_header:'Example School | PYP Homeroom Teacher | Aug 2008 - Present'};
 const rows=mergeExperienceCards([bad],[card],url);
 assert.equal(rows.length,1);
 assert.equal(rows[0].company,'Example School');
});

test('card date replaces a uniquely aligned fallback with a dropped month',async()=>{
 const {mergeExperienceCards}=await import('../lib/section-read.js');
 const fallback={title:'Assistant',company:'Example School',date_range:'2012 - 2013',raw_text:'Assistant | Example School | Sep 2012 - 2013 · 5 mos'};
 const card={...fallback,date_range:'Sep 2012 - 2013',evidence_header:fallback.raw_text};
 const rows=mergeExperienceCards([fallback],[card],'https://www.linkedin.com/in/example/');
 assert.equal(rows.length,1);
 assert.equal(rows[0].date_range,card.date_range);
 assert.equal(mergeExperienceCards([{...fallback,raw_text:'2012 - 2013'}],[card],'sample').length,2);
});

test('roles recovered after upstream extraction follow visible header order, not dates',async()=>{
 const {partitionExperienceRows}=await import('../lib/section-read.js');
 const first={title:'First',date_range:'2010 - 2011'},second={title:'Second',date_range:'2020 - 2024'};
 const rows=[second,first];
 const page='First\nSchool\n2010 – 2011 · 1 yr\nSecond\n2020 - 2024';
 assert.deepEqual(partitionExperienceRows(rows,page).items,[first,second]);
 assert.deepEqual(partitionExperienceRows(rows,page+'\nFirst\n2010 - 2011').items,rows);
});

import {reconcileExperienceFrames} from '../lib/section-read.js';
test('first grouped roles survive unmount, keeping page order and one shared role',()=>{
 const first={...card,title:'Lead'},second={...card,title:'Assistant'};
 const {items,diagnostic}=reconcileExperienceFrames({rows:[first,second,card]}, {rows:[card]},[card],url);
 assert.deepEqual(items.map(x=>x.title),['Lead','Assistant',card.title]);
 assert.equal(diagnostic.restored,2);
 assert.equal(diagnostic.conflicts,0);
 assert.equal(items[0].profile_url,url);
});
test('conflicting employers, disjoint frames and unparsed dates cannot attest completeness',()=>{
 const result=reconcileExperienceFrames({rows:[card],dates:['2021 - 2022']},{rows:[]},[{...card,company:'Other'}],url);
 assert.equal(result.diagnostic.conflicts,1);
 assert.deepEqual(result.diagnostic.unmatched_dates,['2021 - 2022']);
 const disjoint=reconcileExperienceFrames([card],[],[{...card,title:'Other'}],url);
 assert.equal(disjoint.diagnostic.conflicts,1);
 assert.equal(disjoint.items.length,2);
});

test('same location on adjacent jobs does not create an extra job from the previous location',()=>{
 const location='Greater Example Area';
 const raw_text=card.title+' '+card.date_range+' · 2 yrs 7 mos '+location;
 const bounded={...card,location,raw_text,evidence_header:card.evidence_header+' | '+location};
 const fallback={title:location,company:card.title,date_range:card.date_range,location,raw_text:location+' '+raw_text};
 const rows=mergeExperienceCards([fallback],[bounded],url);
 assert.equal(rows.length,1);
 assert.equal(rows[0].company,card.company);
 assert.equal(rows[0].title,card.title);
 assert.deepEqual(rows[0].recovered_from,fallback);
 for(const extra of [{evidence_header:'independent card'},{raw_text:fallback.raw_text+' extra'},{location:'Another city'}]){
   assert.equal(mergeExperienceCards([{...fallback,...extra}],[bounded],url).length,2);
 }
 assert.equal(mergeExperienceCards([fallback,fallback],[bounded],url).length,3);
});
