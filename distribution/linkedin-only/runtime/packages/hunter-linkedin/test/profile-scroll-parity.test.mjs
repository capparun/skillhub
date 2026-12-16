import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {getRegistry} from '@jackwener/opencli/registry';
import {installLinkedInCompatibility} from '../../../linkedin-compat.js';

test('profile-read follows installed OpenCLI navigation and scroll sequence', async () => {
  const root = new URL('../../../node_modules/@jackwener/opencli/', import.meta.url);
  await import(new URL('clis/linkedin/profile-read.js', root));
  const url = 'https://www.linkedin.com/in/example/';
  async function trace() {
    const calls = [];
    const page = {
      goto: u => calls.push(['goto',u]),
      wait: n => calls.push(['wait',n]),
      autoScroll: opts => calls.push(['autoScroll',opts]),
      evaluate: fn => {
        if (fn?.name === 'scrollContent') assert.fail('custom scroll');
        return {name:'Example',profile_url:url};
      }
    };
    let auth = true;
    const evaluate = page.evaluate;
    page.evaluate = fn => auth ? (auth = false) : evaluate(fn);
    await getRegistry().get('linkedin/profile-read').func(page, {'profile-url':url});
    return calls;
  }
  const original = await trace();
  assert.deepEqual(original,[['goto',url],['wait',5],['autoScroll',{times:4,delayMs:700}],['wait',1]]);
  await installLinkedInCompatibility(fileURLToPath(root));
  assert.deepEqual(await trace(),original);
});

test('official navigation once, localized fallback on same document only',async()=>{
 const url='https://www.linkedin.com/in/example/';
 const cmd=getRegistry().get('linkedin/profile-read');
 assert.equal(cmd.defaultWindowMode,'background');
 for(const changed of [false,true]){
  let visits=0,official=0;
  const page={
   goto:u=>{assert.equal(u,url); visits++;},wait:()=>{},autoScroll:()=>{},
   evaluate:fn=>{
    if(typeof fn==='string' && fn.includes('skipIntro')){
      official++;
      return {name:'Example',profile_url:url,headline:'Reading, England, United Kingdom',about:'Official'};
    }
    if(fn?.name==='readProfilePage')return {name:'Example',profile_url:changed?url+'other':url,
      headline:'Teacher',location:'Reading, England, United Kingdom',education:'College',about:'Secondary'};
    return false;
   }
  };
  const result=cmd.func(page,{'profile-url':url});
  if(changed)await assert.rejects(result,{code:'profile_identity_mismatch'});
  else {
   const [row]=await result;
   assert.equal(row.headline,'Teacher');
   assert.equal(row.about,'Official');
   assert.equal(row.education,'College');
   assert.equal(row.education_complete,false);
  }
  assert.equal(official,1);
  assert.equal(visits,1);
 }
});

test('late section content is read without another scroll or visit',async()=>{
 const url='https://www.linkedin.com/in/example/';
 let visits=0,scrolls=0,reads=0;
 const page={goto:()=>visits++,wait:()=>{},autoScroll:()=>scrolls++,evaluate:fn=>{
  if(typeof fn==='string'&&fn.includes('skipIntro'))return {name:'Example',profile_url:url};
  if(fn?.name==='readProfilePage')return {name:'Example',profile_url:url,about:++reads===2?'Late content':''};
  return false;
 }};
 const [row]=await getRegistry().get('linkedin/profile-read').func(page,{'profile-url':url});
 assert.equal(row.about,'Late content');
 assert.deepEqual([visits,scrolls,reads],[1,1,2]);
});
