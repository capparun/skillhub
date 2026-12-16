import {test} from 'node:test';
import assert from 'node:assert/strict';
import {partitionExperienceRows} from '../lib/section-read.js';
test('inline years in responsibilities do not create employment entries',()=>{
 const row={title:'Managed and Enhanced Programs',company:'Supported Students',date_range:'2025–2026'};
 const result=partitionExperienceRows([row],'Experience\nDeveloped faculty teams for the 2025–2026 academic year.');
 assert.equal(result.items.length,0);assert.equal(result.rejected[0].reason,'date_not_in_role_header');assert.equal(result.rejected[0].row,row);
});
test('date header accepts typographic dashes and duration suffix without accepting inline prose',()=>{
 const row={title:'Teacher',company:'School',date_range:'Jan 2020 - Present'};
 assert.equal(partitionExperienceRows([row],'Teacher\nSchool\nJan 2020 – Present · 6 yrs').items.length,1);
 assert.equal(partitionExperienceRows([row],'In Jan 2020 - Present she taught there').items.length,0);
});
test('structural and undated evidence is preserved; same-year legitimate range is retained',()=>{
 const rows=[{title:'Teacher',date_range:'',source_card_id:'card'}, {title:'Teacher',date_range:'2018-2019'}];
 assert.equal(partitionExperienceRows(rows,'Experience\n2018-2019 · 1 yr').items.length,2);
});

test('inline date can be restored to an adjacent description only with unique page evidence',()=>{
 const description='Awarded the scholarship at the local conservatory. Recitals:';
 const role={title:'Artist',description,raw_text:'Artist '+description};
 const extra={date_range:'2017-2019',raw_text:'Performed at concerts (2017-2019).'};
 const page=role.raw_text+'\n'+extra.raw_text;
 const r=partitionExperienceRows([role,extra],page);
 assert.equal(r.items[0].description,description+' '+extra.raw_text);
 assert.equal(r.ignoredInlineDates[0].restored,true);
 assert.equal(partitionExperienceRows([role,extra],page+'\n'+page).rejected.length,1);
 assert.equal(partitionExperienceRows([role,extra],extra.raw_text).rejected.length,1);
});
test('a dated sentence already inside a verified card is retained exactly once',()=>{
 const raw_text='Taught classes for the 2024–2025 school year.';
 const role={title:'Teacher',evidence_header:'Teacher | School',description:raw_text};
 const r=partitionExperienceRows([role,{raw_text,date_range:'2024–2025'}],'Teacher\n'+raw_text);
 assert.equal(r.items.length,1);
 assert.equal(r.items[0].description,raw_text);
 assert.equal(r.ignoredInlineDates[0].restored,false);
});

test('fallback spanning a card tail and the next dated title is not another role',()=>{
 const title='Coordinator (2018-2022), Lead (2016-2018)';
 const prev={title:'Leave',date_range:'2022-2023',evidence_header:'Leave | 2022-2023',raw_text:'Leave 2022-2023 Abroad Family travel.',description:'Family travel.'};
 const next={title,company:'College',date_range:'2016-2022',evidence_header:title+' | College | 2016-2022'};
 const extra={date_range:'2018-2022',raw_text:'Abroad Family travel. '+title};
 const page=['Leave','2022-2023','Abroad','Family travel.',title,'College','2016-2022'].join('\n');
 const result=partitionExperienceRows([prev,extra,next],page);
 assert.deepEqual(result.items,[prev,next]);
 assert.equal(result.ignoredInlineDates[0]?.reason,'date_in_card_title');
 for(const rows of [[extra,next],[prev,extra,next,{...next}],[prev,{...extra,raw_text:'Unrelated '+title},next]]){
  assert.equal(partitionExperienceRows(rows,page).rejected.length,1);
 }
});

test('unique dated fragment contained in a verified description retains its source text',()=>{
 const raw_text='Project lead, 2019–2021 - Reviewed curriculum';
 const role={title:'Teacher',company:'Example',date_range:'2017-2024',evidence_header:'Teacher | Example | 2017-2024',description:'Activities: '+raw_text};
 const extra={date_range:'2019–2021',raw_text};
 const page='Teacher\nExample\n2017-2024\n'+role.description;
 const result=partitionExperienceRows([role,extra],page);
 assert.deepEqual(result.items,[role]);
 assert.equal(result.ignoredInlineDates[0]?.reason,'date_in_prose');
 assert.equal(partitionExperienceRows([role,extra],page+'\n'+raw_text).rejected.length,1);
});

test('restore a missing start month only from a unique adjacent role header',()=>{
 const row={title:'Support Lead',company:'Example',date_range:'2018 - 2019',start_date:'2018',end_date:'2019',raw_text:'Support Lead Example Nov 2018 - 2019 · 3 mos'};
 const block='Support Lead\n\nExample\n\nNov 2018 – 2019 · 3 mos';
 const {items,rejected}=partitionExperienceRows([row],block);
 assert.equal(rejected.length,0);
 assert.equal(items[0].date_range,'Nov 2018 - 2019');
 assert.equal(items[0].start_date,'Nov 2018');
 assert.equal(items[0].end_date,'2019');
 assert.equal(row.start_date,'2018');
 for(const bad of [block+'\n'+block,block.replace('Example','Other'),block.replace('Nov','Worked Nov'),block.replace('Nov','Jan')]){
  assert.equal(partitionExperienceRows([row],bad).rejected.length,1);
 }
});
