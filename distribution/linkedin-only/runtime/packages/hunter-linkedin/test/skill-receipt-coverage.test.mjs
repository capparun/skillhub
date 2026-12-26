import test from 'node:test';
import assert from 'node:assert/strict';
import {reassessSkillReceipt} from '../lib/skill-receipt-coverage.js';
const url='https://www.linkedin.com/in/fixture/';
const role={profile_url:url,title:'Teacher',company:'Example School'};
const row={profile_url:url,experience_items:[role]};
const detail={url:url+'details/skills/',ambiguous_cards:true,count:1,expected:1,bottom:true,busy:false,hidden:false,
 elapsed_ms:45000,trace:[{ms:11000,count:1,bottom:true,busy:false,hidden:false}],cards:['Skill\n\nTeacher at Example School']};
test('only an exact same-person role association resolves an ambiguous skill card',()=>{
 assert.deepEqual(reassessSkillReceipt(row,detail),{complete:true,matchedAssociations:1,unresolved:0});
 for(const alt of [{...role,company:'Other School'},{...role,profile_url:url+'other'}]){
   assert.equal(reassessSkillReceipt({...row,experience_items:[alt]},detail).complete,false);
 }
 assert.equal(reassessSkillReceipt(row,{...detail,elapsed_ms:11001}).complete,false);
 assert.equal(reassessSkillReceipt(row,{...detail,cards:['Skill\n\nTeacher at Example School\n\n2 experiences at Other School']}).complete,false);
});
