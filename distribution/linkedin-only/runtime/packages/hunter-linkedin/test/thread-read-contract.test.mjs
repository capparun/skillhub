import test from 'node:test';
import assert from 'node:assert/strict';
import {buildThreadSnapshot} from '../lib/thread-snapshot.js';
const base={headerName:'Cherry Liu',headerProfileUrl:'https://www.linkedin.com/in/cherry/',messages:[]};
test('full multiline text is preserved and incoming grouped bubble gets recipient from header',()=>{
 const r=buildThreadSnapshot({...base,messages:[{other:true,speaker:'',text:'Hello\n\nFull body 😊',timestamp:''}]},'Cherry Liu',{selfName:'Melody He'});
 assert.equal(r.messages[0].speaker,'Cherry Liu');assert.equal(r.messages[0].direction,'incoming');assert.equal(r.messages[0].text,'Hello\n\nFull body 😊');assert.equal(r.messages[0].timestamp,null);
});
test('outgoing requires verified self name; missing sender stays unknown',()=>{
 const r=buildThreadSnapshot({...base,messages:[{speaker:'Melody He',text:'sent'},{speaker:'',text:'unknown'}]},'Cherry Liu',{selfName:'Melody He'});
 assert.equal(r.messages[0].direction,'outgoing');assert.equal(r.messages[1].direction,'unknown');
});
test('different name is rejected unless exact independently checked profile matches',()=>{
 const o={...base,headerName:'严子益',messages:[{speaker:'Melody He',text:'你好'}]};
 assert.throws(()=>buildThreadSnapshot(o,'子益 严'),/mismatch/);
 assert.equal(buildThreadSnapshot(o,'子益 严',{expectedProfileUrl:base.headerProfileUrl}).identityEvidence,'exact_profile_url');
 assert.throws(()=>buildThreadSnapshot(o,'严子益',{expectedProfileUrl:'https://www.linkedin.com/in/wrong/'}),/mismatch/);
});
test('empty body never becomes a successful thread',()=>assert.throws(()=>buildThreadSnapshot(base,'Cherry Liu')));
