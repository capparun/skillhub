import {test} from 'node:test';import assert from 'node:assert/strict';
import {selfEmploymentEvidence} from '../lib/profile-evidence.js';
const row={title:'Pianist',company:'',employment_type:'Self-employed',date_range:'Jan 2010 - Oct 2021'};
test('self-employment header verifies observed fields without inventing employer',()=>{
 const result=selfEmploymentEvidence(row,'Experience\nPianist\nSelf-employed\nJan 2010 – Oct 2021 · 11 yrs 10 mos');
 assert.equal(result.verdict,'observed_fields_match');assert.deepEqual(result.unobserved_fields,['company']);assert.equal(row.company,'');
});
test('ambiguous headers and grouped employment do not receive a fabricated pass',()=>{
 const text='Pianist\nSelf-employed\nJan 2010 - Oct 2021';
 assert.equal(selfEmploymentEvidence(row,text+'\n'+text),null);
 assert.equal(selfEmploymentEvidence({...row,employment_type:'Full-time'},text),null);
 assert.equal(selfEmploymentEvidence(row,'Pianist\nDescription\nSelf-employed\nJan 2010 - Oct 2021'),null);
});
test('localized standalone work verifies the type and date but never asserts an employer',()=>{
 const role={title:'Designer',company:'',employment_type:'自雇',date_range:'2019 年 1 月 - 2023 年 10 月'};
 const evidence=selfEmploymentEvidence(role,'Designer\n自雇\n2019 年 1 月 – 2023 年 10 月 · 4 年 10 个月');
 assert.deepEqual(evidence.unobserved_fields,['company']);
 assert.equal(selfEmploymentEvidence({...role,company:'Studio'},'Designer\n自雇\n2019 年 1 月 – 2023 年 10 月'),null);
});
