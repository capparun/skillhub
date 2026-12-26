import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {validateAcceptance} from '../../scripts/lib/linkedin-acceptance-guard.mjs';
const bytes=Buffer.from('real-machine receipt fixture'),sha=createHash('sha256').update(bytes).digest('hex');
const release={product:'soho-sourcing',version:'9.9.9',sha256:'a'.repeat(64)};
const fixture=()=>({schemaVersion:1,product:release.product,version:release.version,package_sha256:release.sha256,runs:Object.fromEntries(['mac','windows'].map(p=>[p,{status:'passed',real_machine:true,package_sha256:release.sha256,checks:{installation:'passed',environment:'passed',business_read:'passed',upgrade:'passed',successive_calls_ready:'passed',plan_confirmation:'passed',search:'passed',profile_evidence:'passed',result_delivery:'passed'},external_window_starts:0,manual_security_changes:0,unplanned_technical_interventions:0,temporary_browser_scripts:0,evidence_file:p+'.json',evidence_sha256:sha}]))});
test('matching artifact and both verified evidence files pass',()=>assert.equal(validateAcceptance(release,fixture(),()=>bytes).accepted,true));
test('missing Windows, simulated or incomplete acceptance fail',()=>{for(const mutate of [e=>delete e.runs.windows,e=>e.runs.windows.real_machine=false,e=>e.runs.windows.checks.environment='pending',e=>e.package_sha256='b'.repeat(64)]){const e=fixture();mutate(e);assert.throws(()=>validateAcceptance(release,e,()=>bytes));}});
test('changed or missing evidence files fail',()=>{assert.throws(()=>validateAcceptance(release,fixture(),()=>Buffer.from('different')));assert.throws(()=>validateAcceptance(release,fixture(),()=>{throw Error('missing');}));});

test('full Windows journey cannot be replaced by an install-only or clearer-error pass',()=>{
 for(const check of ['upgrade','successive_calls_ready','plan_confirmation','search','profile_evidence','result_delivery']){
  const e=fixture();delete e.runs.windows.checks[check];assert.throws(()=>validateAcceptance(release,e,()=>bytes),/User journey incomplete/);
 }
});
test('workarounds and missing intervention counts cannot count as smooth acceptance',()=>{
 for(const key of ['unplanned_technical_interventions','temporary_browser_scripts'])for(const count of [undefined,1,-1,'0']){
  const e=fixture();e.runs.windows[key]=count;assert.throws(()=>validateAcceptance(release,e,()=>bytes));
 }
});

test('planned external windows and security changes also fail smooth acceptance',()=>{
 for(const key of ['external_window_starts','manual_security_changes'])for(const count of [undefined,1,-1,'0']){
  const e=fixture();e.runs.windows[key]=count;
  assert.throws(()=>validateAcceptance(release,e,()=>bytes),/in-app operation/);
 }
});

test('disclosed QA incidents require reconciliation and no business intervention',()=>{
 const e=fixture(),w=e.runs.windows;
 Object.assign(w,{unplanned_technical_interventions:1,business_interventions:0,reports:{original:sha},
  qa_incidents:[{id:'one',phase:'post_install_inspection',business_impact:false,review:'accepted_with_disclosure',description:'deleted backup',report_sha256:sha}]});
 function check(v,record=v){
  const b=Buffer.from(JSON.stringify(record));
  v.evidence_sha256=createHash('sha256').update(b).digest('hex');
  return validateAcceptance(release,{...e,runs:{...e.runs,windows:v}},f=>f===v.evidence_file?b:bytes);
 }
 w.evidence_file='windows.json';
 check(w);
 for(const change of [{business_interventions:1},{unplanned_technical_interventions:0},{qa_incidents:[]},{reports:{}},
  ...[{business_impact:true},{phase:'search'},{review:null}].map(x=>({qa_incidents:[{...w.qa_incidents[0],...x}]}))])
  assert.throws(()=>check({...w,...change}));
 assert.throws(()=>check(w,{...w,business_interventions:1}));
});
