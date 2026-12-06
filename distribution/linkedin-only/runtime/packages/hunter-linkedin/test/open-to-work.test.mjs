import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';
import {buildProfileExtractionScript,normalizeRow} from '../profile-read-batch.js';
function extract({name='Example Person',headline='Experienced teacher in education',label='',section=''}={}){
 const intro={innerText:name+'\n'+headline,querySelectorAll:()=>label?[{getAttribute:k=>k==='alt'?label:null}]:[]};
 const heading={innerText:name,closest:()=>intro};
 const document={body:intro,querySelector:()=>heading,querySelectorAll:s=>s==='main section'&&section?[{innerText:section}]:[]};
 return vm.runInNewContext(buildProfileExtractionScript(),{document,window:{location:{href:'https://www.linkedin.com/in/example/'}},Date});
}
test('public profile badge yields evidence and timestamp',()=>{const r=extract({label:'#OpenToWork'}).openToWork;assert.equal(r.status,'publicly_visible');assert.equal(r.evidence,'#OpenToWork');assert.ok(r.observed_at);});
test('explicit Open to work panel is observable',()=>assert.equal(extract({section:'Open to work\nTeaching roles'}).openToWork.status,'publicly_visible'));
test('headline signal does not pretend to be platform badge',()=>{const r=extract({headline:'Experienced teacher looking for a job'}).openToWork;assert.equal(r.status,'not_observed');assert.ok(r.headline_signal);});
test('absence is not false and empty page remains unknown',()=>{assert.equal(extract().openToWork.status,'not_observed');assert.equal(extract({name:'',headline:''}).openToWork.status,'unknown');});

test('final profile normalization preserves observed Open to Work',()=>{const row=extract({label:'#OpenToWork'});assert.deepEqual(normalizeRow(row,row.profile_url).openToWork,row.openToWork);});
