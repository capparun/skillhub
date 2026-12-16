import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {findProfileServicesLink,withScopedServicesLink} from '../lib/services-scope.js';

function observe({sections=[],url='https://www.linkedin.com/in/person/',expectedProfileUrl=url}={}) {
  const main={querySelectorAll:()=>sections};
  return vm.runInNewContext(`(${findProfileServicesLink.toString()})(${JSON.stringify({expectedProfileUrl})})`,
    {URL,location:{href:url},document:{querySelector:()=>main}});
}
function section(heading,hrefs,{aside=false,nested=false}={}) {
  const s={getClientRects:()=>[{}],closest:key=>key==='aside'&&aside?{}:null};
  const h={innerText:heading,getClientRects:()=>[{}],closest:()=>s};
  const links=hrefs.map(href=>({href,getClientRects:()=>[{}],closest:key=>key==='section'?(nested?{}:s):null}));
  s.querySelectorAll=selector=>selector==='h2,h3'?[h]:links;
  return s;
}
test('accepts the unique target services section link',()=>{
 const s=section('Services',['https://www.linkedin.com/services/page/target/?tracking=1']);
 assert.equal(observe({sections:[s]}).services_url,'https://www.linkedin.com/services/page/target/');
});
test('rejects links in unrelated sections or recommendations',()=>{
 const recommendation=section('People also viewed',['https://www.linkedin.com/services/page/other/']);
 const aside=section('Services',['https://www.linkedin.com/services/page/other/'],{aside:true});
 assert.equal(observe({sections:[recommendation,aside]}).services_url,'');
 assert.equal(observe({sections:[section('Services',['https://www.linkedin.com/services/page/other/'],{nested:true})]}).services_url,'');
});
test('multiple target services links and wrong profile fail closed',()=>{
 const s=section('Services',['https://www.linkedin.com/services/page/a/','https://www.linkedin.com/services/page/b/']);
 assert.throws(()=>observe({sections:[s]}),/services_link_ambiguous/);
 assert.throws(()=>observe({expectedProfileUrl:'https://www.linkedin.com/in/other/'}),/services_profile_mismatch/);
});
test('wraps only the pinned locator and forwards the target identity',async()=>{
 function buildFindServicesUrlScript(){return 'document.querySelectorAll("/services/page/"); services_url';}
 async function upstream(page){return page.evaluate(buildFindServicesUrlScript());}
 const calls=[];const page={evaluate:(...args)=>{calls.push(args);return {services_url:'safe'};}};
 assert.deepEqual(await withScopedServicesLink(upstream)(page,{'profile-url':'https://www.linkedin.com/in/person/'}),{services_url:'safe'});
 assert.equal(calls[0][0],findProfileServicesLink);assert.equal(calls[0][1].expectedProfileUrl,'https://www.linkedin.com/in/person/');
 assert.throws(()=>withScopedServicesLink(async()=>{}),/contract changed/);
});
test('does not alter an explicitly provided services page or other evaluations',async()=>{
 function buildFindServicesUrlScript(){return 'document.querySelectorAll("/services/page/"); services_url';}
 async function upstream(page,args){return args.direct ? page.evaluate('ordinary evaluation',42) : page.evaluate(buildFindServicesUrlScript());}
 const calls=[];const page={evaluate:(...args)=>{calls.push(args);return 'unchanged';}};
 assert.equal(await withScopedServicesLink(upstream)(page,{direct:true}),'unchanged');
 assert.deepEqual(calls,[['ordinary evaluation',42]]);
});
