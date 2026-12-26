import test from 'node:test';
import assert from 'node:assert/strict';
import {buildThreadSnapshot} from '../lib/thread-snapshot.js';
import vm from 'node:vm';
import {executeThreadSnapshot, inspectionScript} from '../thread-snapshot.js';
const base={headerName:'Fixture Peer',headerProfileUrl:'https://www.linkedin.com/in/fixture-peer/',messages:[]};
test('full multiline text is preserved and incoming grouped bubble gets recipient from header',()=>{
 const r=buildThreadSnapshot({...base,messages:[{other:true,speaker:'',text:'Hello\n\nFull body 😊',timestamp:''}]},'Fixture Peer',{selfName:'Fixture Self'});
 assert.equal(r.messages[0].speaker,'Fixture Peer');assert.equal(r.messages[0].direction,'incoming');assert.equal(r.messages[0].text,'Hello\n\nFull body 😊');assert.equal(r.messages[0].timestamp,null);
});
test('outgoing requires verified self name; missing sender stays unknown',()=>{
 const r=buildThreadSnapshot({...base,messages:[{speaker:'Fixture Self',text:'sent'},{speaker:'',text:'unknown'}]},'Fixture Peer',{selfName:'Fixture Self'});
 assert.equal(r.messages[0].direction,'outgoing');assert.equal(r.messages[1].direction,'unknown');
});
test('different name is rejected unless exact independently checked profile matches',()=>{
 const o={...base,headerName:'严子益',messages:[{speaker:'Fixture Self',text:'你好'}]};
 assert.throws(()=>buildThreadSnapshot(o,'子益 严'),/mismatch/);
 assert.equal(buildThreadSnapshot(o,'子益 严',{expectedProfileUrl:base.headerProfileUrl}).identityEvidence,'exact_profile_url');
 assert.throws(()=>buildThreadSnapshot(o,'严子益',{expectedProfileUrl:'https://www.linkedin.com/in/wrong/'}),/mismatch/);
});
test('empty body never becomes a successful thread',()=>assert.throws(()=>buildThreadSnapshot(base,'Fixture Peer')));
test('opaque thread ID binds only to the verified target profile message entry',()=>{
 const o={...base,headerProfileUrl:'https://www.linkedin.com/in/ACo123abc',messages:[{text:'hello'}]};
 const entry={status:'entry_observed',route:'compose',recipient:'ACo123abc',profileUrl:base.headerProfileUrl,expectedName:'Fixture Peer'};
 const options={expectedProfileUrl:base.headerProfileUrl,verifiedMessageEntry:entry};
 assert.equal(buildThreadSnapshot(o,'Fixture Peer',options).identityEvidence,'profile_message_entry_recipient_id');
 for(const bad of [{recipient:'ACo999'},{profileUrl:'https://www.linkedin.com/in/other/'},{expectedName:'Other'},{route:'existing_thread'},{status:'recipient_not_verified'}])
  assert.throws(()=>buildThreadSnapshot(o,'Fixture Peer',{...options,verifiedMessageEntry:{...entry,...bad}}),/profile mismatch/);
 assert.throws(()=>buildThreadSnapshot({...o,headerName:'Other'},'Fixture Peer',options),/profile mismatch/);
});
test('alias resolution never navigates to a non-LinkedIn URL',async()=>{
 const visited=[];
 const threadUrl='https://www.linkedin.com/messaging/thread/example/';
 const page={goto:async url=>visited.push(url),evaluate:async()=>({url:threadUrl,headerName:'Fixture Peer',headerProfileUrl:'https://www.linkedin.com/in/ACo123abc',messages:[{text:'hello'}],stable:true})};
 await assert.rejects(executeThreadSnapshot(page,{threadUrl,expectedName:'Fixture Peer',expectedProfileUrl:'https://evil.test/in/fixture-peer/',maxScrolls:0}),/profile mismatch/);
 assert.deepEqual(visited,[threadUrl]);
});

test('a valid requested thread redirected to the inbox is a page mismatch',async()=>{
 const threadUrl='https://www.linkedin.com/messaging/thread/example/';
 const visits=[];
 const page={goto:async url=>visits.push(url),evaluate:async()=>({url:'https://www.linkedin.com/messaging/',messages:[]})};
 await assert.rejects(executeThreadSnapshot(page,{threadUrl,expectedName:'Fixture Peer',maxScrolls:0}),/thread_url_mismatch \(inbox\)/);
 assert.deepEqual(visits,[threadUrl]);
});

test('a mismatched browser thread is rejected before querying message elements',async()=>{
 const location=new URL('https://www.linkedin.com/messaging/thread/other/');
 const r=await vm.runInNewContext(inspectionScript(1,'https://www.linkedin.com/messaging/thread/expected/'),{
  location,URL,document:{body:{},querySelectorAll:()=>assert.fail('must not inspect messages on another thread')},
 });
 assert.equal(r.url,location.href);
 assert.equal(r.messages,undefined);
});

test('the same encoded thread ID passes the browser route guard',async()=>{
 const location=new URL('https://www.linkedin.com/messaging/thread/abc%3D/');
 let inspected=false;
 await vm.runInNewContext(inspectionScript(0,'https://www.linkedin.com/messaging/thread/abc=/'),{
  location,URL,document:{body:{},querySelectorAll:()=>{inspected=true;return [];}},
 });
 assert.equal(inspected,true);
});
