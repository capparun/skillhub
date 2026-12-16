import test from 'node:test';
import assert from 'node:assert/strict';
import {validateIdentityTarget} from '../lib/identity-probe.js';

test('identity targets accept raw and percent-encoded non-ASCII profile slugs',()=>{
 assert.equal(validateIdentityTarget('https://www.linkedin.com/in/妍-王-a52634337/'),'https://www.linkedin.com/in/%E5%A6%8D-%E7%8E%8B-a52634337/');
 assert.equal(validateIdentityTarget('https://www.linkedin.com/in/%E5%A6%8D-%E7%8E%8B-a52634337/'),'https://www.linkedin.com/in/%E5%A6%8D-%E7%8E%8B-a52634337/');
 assert.equal(validateIdentityTarget('https://www.linkedin.com/in/ascii-user/'),'https://www.linkedin.com/in/ascii-user/');
});
test('identity targets still reject foreign origins, query strings and non-profile paths',()=>{
 for(const bad of ['https://example.com/in/user/','https://www.linkedin.com/in/user/?trk=x','https://www.linkedin.com/feed/','https://www.linkedin.com/in/user/extra/'])
  assert.throws(()=>validateIdentityTarget(bad),{code:'invalid_identity_target'});
});
test('messaging identity check accepts only the landing page',()=>{
 assert.equal(validateIdentityTarget('https://www.linkedin.com/messaging/'),'https://www.linkedin.com/messaging/');
 for(const url of ['https://www.linkedin.com/messaging/thread/123/','https://www.linkedin.com/messaging/?x=1'])assert.throws(()=>validateIdentityTarget(url));
});

test('timing is opt-in, distinguishes page reuse and omits private data on failure',async t=>{
 const {probeIdentity}=await import('../lib/identity-probe.js');
 const target='https://www.linkedin.com/in/private-user/';
 const log=t.mock.method(console,'error',()=>{});
 const old=process.env.HUNTER_IDENTITY_TIMING;
 t.after(()=>{if(old===undefined)delete process.env.HUNTER_IDENTITY_TIMING;else process.env.HUNTER_IDENTITY_TIMING=old;});
 const identity={logged_in:true,name:'Private',public_id:'private-user'};
 let origin='https://www.linkedin.com';
 const page={getCookies:async()=>[{name:'li_at',value:'secret'}],
  evaluate:async script=>script.includes('origin:location')?{origin,path:'/'}:identity,
  goto:async()=>{throw Error('secret');}};
 delete process.env.HUNTER_IDENTITY_TIMING;
 assert.deepEqual(await probeIdentity(page,target),identity);
 assert.equal(log.mock.callCount(),0);
 process.env.HUNTER_IDENTITY_TIMING='1';
 assert.deepEqual(await probeIdentity(page,target),identity);
 origin='null';
 await assert.rejects(probeIdentity(page,target),/secret/);
 const [reuse,failed]=log.mock.calls.map(c=>JSON.parse(c.arguments[0]));
 assert.ok(reuse.identity_request_ms>=0 && !('navigation_and_settle_ms' in reuse));
 assert.ok(failed.navigation_and_settle_ms>=0 && !('identity_request_ms' in failed));
 assert.doesNotMatch(JSON.stringify([reuse,failed]),/private|secret|linkedin/i);
});

test('browser measures headers, body and parsing separately without changing identity output',async t=>{
 const {probeIdentity}=await import('../lib/identity-probe.js');
 const {runInNewContext}=await import('node:vm');
 const log=t.mock.method(console,'error',()=>{});
 const old=process.env.HUNTER_IDENTITY_TIMING;
 t.after(()=>{if(old===undefined)delete process.env.HUNTER_IDENTITY_TIMING;else process.env.HUNTER_IDENTITY_TIMING=old;});
 const url='https://www.linkedin.com/in/example/';
 const data={miniProfile:{publicIdentifier:'example',firstName:'Example',lastName:'User'}};
 const times=[0,2100,2150,2151];
 const page={getCookies:async()=>[{name:'li_at',value:'fake'}],evaluate:script=>runInNewContext(script,{
  location:new URL(url),document:{cookie:'JSESSIONID=fake'},performance:{now:()=>times.shift()},
  fetch:async()=>({ok:true,status:200,text:async()=>JSON.stringify(data),json:async()=>data}),
 })};
 for(const mode of ['0','1']){
  process.env.HUNTER_IDENTITY_TIMING=mode;
  assert.deepEqual(await probeIdentity(page,url),{logged_in:true,name:'Example User',public_id:'example'});
 }
 assert.equal(log.mock.callCount(),1);
 const {headers_ms,body_ms,parse_ms}=JSON.parse(log.mock.calls[0].arguments[0]);
 assert.deepEqual([headers_ms,body_ms,parse_ms],[2100,50,1]);
});
