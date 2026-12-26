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

test('fast reuse and slow navigation both return immediately on confirmed identity',async t=>{
 const {probeIdentity}=await import('../lib/identity-probe.js');
 const log=t.mock.method(console,'error',()=>{});
 for(const slow of [false,true]){
  let ms=0, visits=0, requests=0;
  const result=await probeIdentity({
   getCookies:async()=>{ms+=slow?32000:1;return [{name:'li_at',value:'private'}]},
   goto:async(_,opts)=>{visits++;assert.equal(opts.waitUntil,'none');ms+=40000},
   evaluate:async s=>{
    if(s.includes('origin:location'))return {origin:slow&&!visits?'null':'https://www.linkedin.com',path:'/'};
    requests++;return {logged_in:true,name:'Example',public_id:'private'};
   }
  },'https://www.linkedin.com/in/private/',{now:()=>ms,progress:true});
  assert.equal(result.logged_in,true);
  assert.equal(visits,Number(slow));assert.equal(requests,1);
  assert.equal(JSON.parse(log.mock.calls.at(-1).arguments[0]).elapsed_ms,slow?72000:1);
 }
 assert.doesNotMatch(JSON.stringify(log.mock.calls.map(c=>c.arguments)),/private|Example/);
});
test('exhausted identity budget stops before dispatching another operation',async t=>{
 const {probeIdentity}=await import('../lib/identity-probe.js');
 let ms=0;
 const log=t.mock.method(console,'error',()=>{});
 await assert.rejects(probeIdentity({getCookies:async()=>{ms=90001;return [{name:'li_at',value:'secret'}]},
 evaluate:()=>assert.fail()},'https://www.linkedin.com/in/example/',{now:()=>ms,progress:true}),/command_result_unknown/);
 assert.equal(JSON.parse(log.mock.calls[0].arguments[0]).stage,'cookies_ms');
 assert.equal(JSON.parse(log.mock.calls.at(-1).arguments[0]).completed,false);
});

test('one post-navigation call checks origin and login before any identity fetch',async()=>{
 const {probeIdentity}=await import('../lib/identity-probe.js');
 const {runInNewContext}=await import('node:vm');
 for(const [url,code] of [['https://other.example/','identity_document_unconfirmed'],['https://www.linkedin.com/checkpoint/','login_required'],['https://www.linkedin.com/login','login_required'],['https://www.linkedin.com/authwall','login_required'],['https://www.linkedin.com/search/results/people/',null]]){
  let calls=0,fetches=0,visits=0;
  const page={getCookies:async()=>[{name:'li_at',value:'fixture'}],goto:async()=>{visits++},
   evaluate:async script=>{
    calls++;
    return runInNewContext(script,{location:new URL(visits?url:'about:blank'),document:{cookie:'JSESSIONID=fake'},performance,
      fetch:async()=>{fetches++;return {ok:true,status:200,json:async()=>({miniProfile:{publicIdentifier:'example',firstName:'Example'}}),text:async()=>'{"miniProfile":{"publicIdentifier":"example","firstName":"Example"}}'};}});
   }};
  const result=probeIdentity(page,'https://www.linkedin.com/search/results/people/');
  if(code)await assert.rejects(result,{code});
  else assert.equal((await result).public_id,'example');
  assert.equal(calls,2);assert.equal(visits,1);assert.equal(fetches,code?0:1);
 }
});
