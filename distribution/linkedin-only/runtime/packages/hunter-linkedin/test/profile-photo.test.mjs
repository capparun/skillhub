import test from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import {captureProfilePhoto} from '../lib/profile-photo.js';
const url='https://www.linkedin.com/in/fixture/';
const rect={x:1,y:2,width:100,height:100,viewportWidth:1200,viewportHeight:800,src:'portrait'};
test('capture checks stable portrait before embedding a same-page crop',async()=>{
 let screenshots=0,evaluations=0;
 const encoded=jpeg.encode({width:1200,height:800,data:Buffer.alloc(1200*800*4,160)},65).data.toString('base64');
 const page={
  screenshot:async()=>{screenshots++;return encoded;},
  evaluate:async fn=>{evaluations++;assert.equal(fn.name,'inspectPortrait');return rect;},
 };
 const r=await captureProfilePhoto(page,url,'Fixture');
 assert.equal(screenshots,1);
 assert.equal(evaluations,2);
 assert.equal(r.status,'available');
 assert.equal(r.verified,true);
 const crop=jpeg.decode(Buffer.from(r.dataUrl.split(',')[1],'base64'));
 assert.deepEqual([crop.width,crop.height],[192,192]);
});
test('identity change stops and shifted image is never embedded',async()=>{
 for(const moved of [{wrongPage:true},{...rect,y:3}]){
  let calls=0;
  const page={screenshot:async()=> 'png',evaluate:async()=>++calls===1?rect:moved};
  if(moved.wrongPage)await assert.rejects(captureProfilePhoto(page,url,'Fixture'),{code:'profile_identity_mismatch'});
  else assert.equal((await captureProfilePhoto(page,url,'Fixture')).status,'unavailable');
  assert.equal(calls,2);
 }
});

test('an unobserved heading yields unavailable without taking a screenshot',async()=>{
 const page={screenshot:async()=>assert.fail('unexpected screenshot'),
  evaluate:async()=>({unavailable:true,reason:'portrait_heading_unobserved'})};
 assert.equal((await captureProfilePhoto(page,url,'Fixture')).status,'unavailable');
});

test('oversized screenshot never crosses the evaluate request boundary',async()=>{
 let evals=0;
 const page={screenshot:async options=>{
   assert.equal(options.format,'jpeg');
   return 'x'.repeat(1048577);
 },evaluate:async()=>{evals++;return rect;}};
 assert.equal((await captureProfilePhoto(page,url,'Fixture')).status,'unavailable');
 assert.equal(evals,2);
});
test('capture transport failure carries a photo substage without losing the error code',async()=>{
 const page={screenshot:async()=>{throw Object.assign(Error('failed'),{code:'max_attempts_exhausted'});},evaluate:async()=>rect};
 await assert.rejects(captureProfilePhoto(page,url,'Fixture'),
   error=>error.code==='max_attempts_exhausted' && error.details.portrait_stage==='capture');
});
test('lazy image gets a bounded recheck and defaults are not captured',async()=>{
 let reads=0;
 const photo=await captureProfilePhoto({evaluate:async()=>++reads===1?{unavailable:true,reason:'image_not_loaded'}:{defaultPhoto:true},screenshot:()=>assert.fail()},url,'Fixture');
 assert.equal(photo.status,'default_photo');assert.equal(reads,2);
});
test('lazy top card is revealed before checking pixels and only on first observation',async()=>{
 const {runInNewContext}=await import('node:vm');
 const {inspectPortrait}=await import('../lib/profile-photo.js');
 let scrolls=0;
 const img={alt:'Fixture',complete:false,naturalWidth:0,closest:()=>null,scrollIntoView:()=>scrolls++};
 const heading={innerText:'Fixture',closest:()=>({querySelectorAll:()=>[img]})};
 for(const reveal of [true,false]){
  const r=runInNewContext('('+inspectPortrait.toString()+')("/in/fixture","Fixture",reveal)',{reveal,location:new URL(url),document:{querySelector:()=>heading}});
  assert.equal(r.reason,'image_not_loaded');
 }
 assert.equal(scrolls,1);
});
