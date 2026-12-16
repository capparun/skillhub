import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveCurrentEmployment as resolve} from '../profile-read-batch.js';
const active={title:'Teacher',company:'New',end_date:'Present'};
const base={headline:'Teacher at Old',experience_status:'likely_complete',experience_items:[{...active,company:'Old',end_date:'2025'},active]};
test('current job comes from explicit ongoing experience even below a former job',()=>{
  assert.equal(resolve(base).primary.company,'New');
  assert.equal(base.headline,'Teacher at Old');
});
test('parallel ongoing jobs remain separate',()=>{
  const result=resolve({...base,experience_items:[active,{...active,company:'Other',end_date:'至今'}]});
  assert.equal(result.status,'multiple');
  assert.equal(result.roles.length,2);
  assert.equal(result.primary,null);
});
test('missing dates, missing employer and incomplete coverage cannot establish current job',()=>{
  for(const patch of [{experience_items:[]},{experience_items:[{...active,end_date:''}]},{experience_items:[{...active,company:''}]},{experience_status:'partial'},{experience_coverage:'incomplete'},{experience_diagnostics:{rejected_rows:[{}]}}])
    assert.equal(resolve({...base,...patch}).primary,null);
});
test('legacy employment type placeholders cannot become current employers',()=>{
 for(const company of ['正式','全職','Full-time','Permanent']){
  const result=resolve({...base,experience_items:[{...active,company}]});
  assert.equal(result.status,'unresolved');
  assert.equal(result.roles[0].company,'');
 }
});
