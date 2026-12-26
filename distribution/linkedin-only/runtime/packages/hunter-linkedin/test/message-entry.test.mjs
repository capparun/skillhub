import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {inspectMessageEntry} from '../lib/message-entry.js';
const profileUrl='https://www.linkedin.com/in/fixture-person/';
function inspect(hrefs,{url=profileUrl,name='Fixture Person',card=true,degrees=[]}={}){
 const links=hrefs.map(href=>({textContent:'Message',getClientRects:()=>[{}],getAttribute:()=>href}));
 const top={tagName:'SECTION',querySelectorAll:s=>s==='p,span'?degrees.map(textContent=>({textContent,getClientRects:()=>[{}]})):links,parentElement:null};
 const header={textContent:name,parentElement:card?top:null,closest:s=>s==='section'&&card?top:null};
 return JSON.parse(JSON.stringify(vm.runInNewContext(`(${inspectMessageEntry.toString()})(${JSON.stringify({profileUrl,expectedName:'Fixture Person'})})`,{URL,location:{href:url},document:{querySelectorAll:s=>{assert.equal(s,'main h1, main h2');return [header];}}})));
}
for(const href of ['/messaging/compose/?recipient=abc','https://www.linkedin.com/messaging/compose/?recipient=abc'])test('accepts observed header URL '+href,()=>assert.equal(inspect([href]).route,'compose'));
test('ignores tracking differences for same recipient',()=>assert.equal(inspect(['/messaging/compose/?recipient=a&track=1','/messaging/compose/?recipient=a&track=2']).status,'entry_observed'));
test('removes overlay mode',()=>assert.ok(!inspect(['/messaging/compose/?recipient=a&interop=msgOverlay']).url.includes('interop')));
test('existing thread routes to safe-send',()=>assert.equal(inspect(['/messaging/thread/abc/']).route,'existing_thread'));
test('wrong profile blocked',()=>assert.equal(inspect([],{url:'https://www.linkedin.com/in/other/'}).status,'profile_mismatch'));
test('wrong recipient blocked',()=>assert.equal(inspect([],{name:'Other'}).status,'recipient_not_verified'));
test('missing header scope never falls back to recommendations',()=>assert.equal(inspect([],{card:false}).status,'profile_header_not_found'));
test('multiple recipients blocked',()=>assert.equal(inspect(['/messaging/compose/?recipient=a','/messaging/compose/?recipient=b']).status,'ambiguous_message_entry'));
for(const url of ['https://evil.test/messaging/compose/?recipient=a','javascript:alert(1)','/messaging/compose/'])test('rejects unsafe or incomplete URL '+url,()=>assert.equal(inspect([url]).status,'message_entry_not_found'));
test('accepts 1st only from the verified top card',()=>assert.equal(inspect(['/messaging/compose/?recipient=a'],{degrees:['· 1st']}).profileFirstDegree,true));
test('ambiguous or absent relationship never grants first-degree status',()=>{
 for(const degrees of [[],['· 2nd'],['· 1st','· 2nd']]) assert.equal(inspect(['/messaging/compose/?recipient=a'],{degrees}).profileFirstDegree,false);
});
