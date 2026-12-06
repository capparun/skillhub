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
