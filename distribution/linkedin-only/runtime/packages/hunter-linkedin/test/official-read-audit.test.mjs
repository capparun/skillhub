import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {getRegistry} from '@jackwener/opencli/registry';
import {installLinkedInCompatibility} from '../../../linkedin-compat.js';

const root=new URL('../../../node_modules/@jackwener/opencli/',import.meta.url);
const names=['profile-read','profile-experience','profile-analytics','posts','post-analytics','services-read','inbox'];
const get=name=>getRegistry().get('linkedin/'+name);
const originals=new Map();
for(const name of names){
 await import(new URL('clis/linkedin/'+name+'.js',root));
 originals.set(name,get(name));
}
await installLinkedInCompatibility(fileURLToPath(root));
test('seven adapter wrappers preserve upstream read scope and original arguments',()=>{
 for(const [name,original] of originals){
  assert.equal(get(name).access,'read',name);
  assert.equal(get(name).navigateBefore,false,name);
  for(const arg of original.args)assert.ok(get(name).args.some(item=>item.name===arg.name),name);
 }
});
const url='https://www.linkedin.com/in/example/';
const args={'profile-url':url,limit:1};
for(const name of ['posts','post-analytics']){
 test(name+' retains unavailable metrics instead of reporting zero',async()=>{
  const raw={body:'Document',reactions:2,comments:null};
  for(const official of [true,false]){
   let visits=0;
   const page={goto(){visits++;},wait(){},evaluate(fn){
    if(typeof fn==='function')return [raw];
    return fn.includes('unmatchedPermalinks')?{rows:[raw]}:false;
   }};
   const [row]=await (official?originals.get(name):get(name)).func(page,args);
   assert.equal(visits,1);
   assert.equal(name==='posts'?row.comments:row.total_comments,official?0:null);
   assert.equal(name==='posts'?row.reactions:row.total_reactions,2);
  }
 });
}
test('analytics preserves a counter that disappears after scrolling',async()=>{
 let frames=0;
 const page={goto(){},wait(){},evaluate(fn){
  if(fn.name==='readProfilePage')return {name:'Example',profile_url:url,raw_analytics:frames++?'':'32 profile views'};
  return false;
 }};
 const [row]=await get('profile-analytics').func(page,args);
 assert.equal(row.profile_views,'32');
 assert.ok(frames>1);
});
