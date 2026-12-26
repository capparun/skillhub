import {runInNewContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import {scrollExperience, experienceCoverageFromScroll} from '../../../linkedin-compat.js';

test('late content resets bottom stability and busy state prevents early stop', async () => {
 let clock=0;
 const page={
  evaluate:async () => {
   const late=clock>=2800;
   return {top:100,height:200,viewport:100,text_length:late?200:100,last_text:late?'second page':'first page',busy:clock>=6300&&clock<7700};
  },
  wait:async ({time})=>{clock+=time*1000;},
 };
 const result=await scrollExperience(page,0.7,()=>clock);
 assert.equal(result.reason,'bottom_stable');
 assert.ok(clock>=11200);
 assert.ok(clock<16000);
});

test('persistent loading ends at budget without declaring stability', async () => {
 let clock=0;
 const page={evaluate:async()=>({top:100,height:200,viewport:100,text_length:100,last_text:'loading',busy:true}),wait:async ({time})=>{clock+=time*1000;}};
 const result=await scrollExperience(page,0.7,()=>clock);
 assert.equal(result.reason,'scroll_budget');
 assert.equal(clock,24000);
});

test('both intervals wait for a delayed second page before declaring stability', async () => {
 for (const interval of [0.35,0.7]) {
  let clock=0;
  const page={
   evaluate:async()=>({top:100,height:200,viewport:100,text_length:clock>=2800?200:100,last_text:clock>=2800?'page two':'page one',busy:false}),
   wait:async ({time})=>{clock+=time*1000;},
  };
  const result=await scrollExperience(page,interval,()=>clock);
  assert.equal(result.reason,'bottom_stable');
  assert.ok(clock>=6300);
 }
});

test('an apparently stable page can end before very late data, so stability is not completeness', async () => {
 let clock=0;
 const page={
  evaluate:async()=>({top:100,height:200,viewport:100,text_length:100,last_text:'first page',busy:false}),
  wait:async ({time})=>{clock+=time*1000;},
 };
 const result=await scrollExperience(page,0.7,()=>clock);
 assert.equal(result.reason,'bottom_stable');
 assert.ok(clock<8000);
});

test('new content near deadline grants bounded time to reach the new bottom', async () => {
 for (const interval of [0.35,0.7]) {
  let clock=0;
  const page={evaluate:async()=>({top:100,height:clock>=15400?600:200,viewport:100,
    text_length:clock>=15400?400:100,last_text:clock>=15400?'late page':'first page',busy:clock<15400}),
   wait:async ({time})=>{clock+=time*1000;}};
  const result=await scrollExperience(page,interval,()=>clock);
  assert.equal(result.reason,'scroll_budget');
  assert.ok(clock>16000 && clock<=24000);
  assert.ok(result.scroll_budget_ms>16000 && result.scroll_budget_ms<=24000);
 }
});

test('late second page is traversed and observed before stopping', async () => {
 let clock=0,top=100;
 const page={evaluate:async()=>{const height=clock>=15400?600:200;
  const state={top,height,viewport:100,text_length:height,last_text:height===600?'second page':'first page',busy:clock<15400};
  top=Math.min(height-100,top+200);return state;},wait:async ({time})=>{clock+=time*1000;}};
 const result=await scrollExperience(page,0.7,()=>clock);
 assert.equal(result.reason,'bottom_stable');
 assert.ok(clock>19000 && clock<24000);
 assert.equal(top,500);
});

test('replays observed 15.785-second height growth without stopping at 16 seconds', async () => {
 // Sanitized milestones from a real 700ms Mac trace; subsequent scrolling is
 // simulated, so this verifies the algorithm rather than a new live network run.
 const observed=[
  {ms:9,top:0,height:1627,viewport:656,busy:false},
  {ms:727,top:557.5,height:1667,viewport:656,busy:true},
  {ms:15068,top:1011,height:1667,viewport:656,busy:true},
  {ms:15785,top:1011,height:3003,viewport:656,busy:false},
 ];
 let clock=0,index=0,top=1011;
 const page={evaluate:async()=>{
  if(index<observed.length){const v=observed[index++];clock=v.ms;return {...v,text_length:v.height,last_text:`height-${v.height}`};}
  top=Math.min(2347,top+558);
  return {top,height:3003,viewport:656,busy:false,text_length:3003,last_text:'height-3003'};
 },wait:async({time})=>{if(index>=observed.length)clock+=time*1000;}};
 const result=await scrollExperience(page,0.7,()=>clock);
 assert.equal(result.reason,'bottom_stable');
 assert.equal(result.scroll_budget_ms,23785);
 assert.deepEqual(result.budget_extensions,[{
  observed_ms:15785,previous_height:1667,observed_height:3003,budget_ms:23785,
 }]);
 assert.ok(clock>20000 && clock<=24000);
 assert.equal(top,2347);
});

test('after slow navigation, a temporarily quiet bottom does not hide the delayed second page', async () => {
 let clock = 0;
 let lateContentSeen = false;
 const page = {
  evaluate: async () => {
   const late = clock >= 5600;
   lateContentSeen ||= late;
   return {top:late?300:100,height:late?400:200,viewport:100,text_length:late?200:100,last_text:late?'second page':'first page',busy:false};
  },
  wait: async ({time}) => { clock += time * 1000; },
 };
 const result = await scrollExperience(page, 0.7, () => clock, {navigationMs:8903});
 assert.equal(lateContentSeen, true);
 assert.equal(result.reason, 'bottom_stable');
 assert.equal(result.bottom_quiet_ms, 7000);
 assert.ok(clock >= 12600 && clock < 16000);
});

test('restored scroll position is reset before observing the first page', async () => {
 let clock = 0;
 let first = true;
 const page = {
  evaluate: async (_advance, reset) => {
   assert.equal(reset, first);
   if (first) {
    first = false;
    return {top:970.5,height:1000,reset_to_top:true};
   }
   return {top:clock === 700 ? 0 : 500,height:1000,viewport:500,text_length:100,last_text:'experience',busy:false};
  },
  wait: async ({time}) => { clock += time * 1000; },
 };
 const result = await scrollExperience(page, 0.7, () => clock);
 assert.equal(result.restored_scroll_top, 970.5);
 assert.equal(result.initial_scroll_top, 0);
 assert.equal(result.reason, 'bottom_stable');
});

test('opt-in scroll evidence retains text removed before final extraction', async () => {
 for (const captureEvidence of [false, true]) {
  let clock = 0;
  const page = {
   evaluate: async (_advance, _reset, capture) => {
    assert.equal(capture, captureEvidence);
    const text = clock < 1400 ? 'temporary role' : 'final role';
    return {top:100,height:200,viewport:100,text_length:text.length,last_text:text,
      ...(capture ? {text_excerpt:text} : {})};
   },
   wait: async ({time}) => { clock += time * 1000; },
  };
  const result = await scrollExperience(page, 0.7, () => clock, {captureEvidence});
  assert.deepEqual(result.evidence_frames?.map(frame => frame.text_excerpt),
    captureEvidence ? ['temporary role', 'final role'] : undefined);
 }
});

test('pagination control changes are recorded even when page text stays the same', async () => {
 let clock = 0;
 const page = {
  evaluate: async () => ({
   top:100,height:200,viewport:100,text_length:4,last_text:'role',text_excerpt:'role',
   pagination_controls: clock < 1400 ? [] : [{label:'Load more experience',rel:'',disabled:false}],
  }),
  wait: async ({time}) => { clock += time * 1000; },
 };
 const result = await scrollExperience(page, 0.7, () => clock, {captureEvidence:true});
 assert.deepEqual(result.evidence_frames.map(frame => frame.pagination_controls), [
  [], [{label:'Load more experience',rel:'',disabled:false}],
 ]);
});

test('diagnostic scrolling observes a quiet bottom through the budget for late lazy loads', async () => {
 let clock = 0;
 const page = {
  evaluate: async () => {
   const late = clock >= 12000;
   return {top:100,height:late?350:200,viewport:100,text_length:late?8:4,last_text:late?'new role':'role',busy:false};
  },
  wait: async ({time}) => { clock += time * 1000; },
 };
 const result = await scrollExperience(page, 0.7, () => clock, {captureEvidence:true});
 assert.ok(result.samples.some(sample => sample.at_bottom && sample.height === 200));
 assert.ok(result.samples.some(sample => sample.height === 350));
 assert.equal(result.reason, 'scroll_budget');
});

test('late text growth at a fixed scroll height gets time to stabilize', async () => {
  let clock = 0;
  const page = {
    evaluate: async () => ({
      top: 100, height: 200, viewport: 100, busy: clock < 15400,
      text_length: clock < 15400 ? 100 : 260,
      last_text: clock < 15400 ? 'first page' : 'new experience',
    }),
    wait: async ({ time }) => { clock += time * 1000; },
  };
  const result = await scrollExperience(page, 0.7, () => clock);
  assert.equal(result.reason, 'bottom_stable');
  assert.equal(result.budget_extensions.length, 1);
  assert.equal(result.budget_extensions[0].previous_height, result.budget_extensions[0].observed_height);
  assert.equal(result.budget_extensions[0].observed_text_length, 260);
  assert.ok(clock >= 18900 && clock <= 24000);
});

test('bridge interruption preserves numeric scroll progress and the original error code', async () => {
  let clock = 0;
  const cause = Object.freeze(Object.assign(new Error('Bridge timed out'), {
    code: 'bridge_timeout', exitCode: 75,
  }));
  const page = {
    evaluate: async () => {
      if (clock > 0) throw cause;
      return { top: 0, height: 1600, viewport: 600, text_length: 100 };
    },
    wait: async ({ time }) => { clock += time * 1000; },
  };
  await assert.rejects(scrollExperience(page, 0.7, () => clock), error => {
    assert.equal(error.cause, cause);
    assert.equal(error.code, 'bridge_timeout');
    assert.equal(error.exitCode, 75);
    assert.deepEqual(error.details.scroll_progress, {
      observations: 1, elapsed_ms: 700, scroll_budget_ms: 16000, last_height: 1600,
    });
    return true;
  });
});

test('full observation waits for late rows without collecting trace snapshots', async () => {
  let clock = 0;
  let sawLate = false;
  const page = {
    evaluate: async (_evaluate, _reset, captureEvidence) => {
      assert.equal(captureEvidence, false);
      if (clock >= 10800) sawLate = true;
      return {top: 100, height: 200, viewport: 100, text_length: sawLate ? 8 : 4,
        last_text: sawLate ? 'new role' : 'role', busy: false};
    },
    wait: async ({time}) => { clock += time * 1000; },
  };
  const result = await scrollExperience(page, 0.7, () => clock, {fullObservation: true});
  assert.equal(sawLate, true);
  assert.equal(result.reason, 'scroll_budget');
  assert.equal(result.evidence_frames, undefined);
});

test('middle of a constant-length list changes while tail and height stay fixed',async()=>{
 let clock=0;
 const page={
  evaluate:async()=>({top:100,height:200,viewport:100,text_length:900,last_text:'footer',content_hash:clock<3500?1:2,busy:false}),
  wait:async({time})=>{clock+=time*1000;},
 };
 const result=await scrollExperience(page,0.7,()=>clock);
 assert.equal(result.reason,'bottom_stable');
 assert.ok(clock>=7000);
});

for (const total of [1,3,9,10,11,13,20,21,25]) {
 test('nested scroll container reaches '+total+' rows including delayed batches',async()=>{
  let clock=0,top=0,count=Math.min(10,total),due=null,writes=0;
  const scroller={
   get scrollHeight(){return Math.max(600,count*160);},clientHeight:600,
   get scrollTop(){return top;},
   set scrollTop(value){
    writes++;
    assert.ok(value > top && top + this.clientHeight < this.scrollHeight);
    top=Math.min(value,this.scrollHeight-this.clientHeight);
    if(top+this.clientHeight===this.scrollHeight && count<total && due===null)due=clock+2800;
   },
  };
  const main={parentElement:scroller,get innerText(){return 'Role detail\n'.repeat(count);},
   querySelector:()=>due!==null?{}:null};
  const document={scrollingElement:{get scrollTop(){return 0;},set scrollTop(v){assert.ok(total<=3);},scrollHeight:600,clientHeight:600},querySelector:selector=>selector==='main'?main:null};
  const advanceContext={document,getComputedStyle:()=>({overflowY:'auto'})};
  const page={
   evaluate(fn,...args){
    if(due!==null && clock>=due){count=Math.min(total,count+10);due=null;}
    return runInNewContext('('+fn.toString()+')',advanceContext)(...args);
   },
   wait({time}){clock+=time*1000;},
  };
  const result=await scrollExperience(page,0.7,()=>clock);
  assert.equal(result.scroll_writes,writes);
  assert.equal(count,total);
  assert.equal(top+scroller.clientHeight,scroller.scrollHeight);
  assert.equal(result.reason,'bottom_stable');
  assert.equal(result.deep_reentry,false);
 });
}

test('busy indicator beside primary content prevents early stable exit',async()=>{
 let clock=0;
 const outer={scrollTop:0,scrollHeight:900,clientHeight:600,querySelector:()=>clock<5600?{}:null};
 const main={parentElement:outer,innerText:'Visible roles',querySelector:()=>null};
 const document={scrollingElement:{},querySelector:s=>s==='main'?main:null};
 const page={
  evaluate(fn,...args){
   const state=runInNewContext('('+fn.toString()+')',{document,getComputedStyle:()=>({overflowY:'auto'})})(...args);
   outer.scrollTop=Math.min(300,outer.scrollTop);
   return state;
  },
  wait({time}){clock+=time*1000;},
 };
 const result=await scrollExperience(page,0.7,()=>clock);
 assert.equal(result.reason,'bottom_stable');
 assert.ok(clock>=9100);
});

test('adaptive evidence observes delayed growth for the full quiet window',async()=>{
 for (const lateAt of [Infinity,5600]){
  let clock=0;
  const page={
   evaluate:async()=>{
    const late=clock>=lateAt;
    return {top:late?300:100,height:late?400:200,viewport:100,text_length:late?200:100,last_text:late?'second':'first',busy:false};
   },
   wait:async({time})=>{clock+=time*1000;},
  };
  const r=await scrollExperience(page,0.7,()=>clock,{navigationMs:9000,captureEvidence:true,fullObservation:false});
  assert.equal(r.reason,'bottom_stable');
  assert.ok(clock>=(Number.isFinite(lateAt)?lateAt:0)+7000);
  assert.ok(clock<16000);
 }
});

for (const fullObservation of [true,false]) {
 test('late quiet period cannot trigger a last-second scroll away from the bottom, full='+fullObservation,async()=>{
  let clock=0;
  const page={
   evaluate:async()=>({
    top:100,height:200,viewport:100,text_length:100,last_text:'tail',busy:clock<8400,
   }),
   wait:async({time})=>{clock+=time*1000;},
  };
  const result=await scrollExperience(page,0.7,()=>clock,{navigationMs:9000,fullObservation});
  assert.equal(result.reentered_bottom,false);
  assert.ok(clock<=16000);
 });
}

test('a newly busy bottom does not move away from the loading indicator',async()=>{
 const scroller={scrollTop:300,scrollHeight:900,clientHeight:600};
 const main={parentElement:scroller,innerText:'roles',querySelector:()=>({})};
 const document={scrollingElement:{},querySelector:s=>s==='main'?main:null};
 let clock=0;
 const page={
  evaluate(fn){
   const state=runInNewContext('('+fn.toString()+')',{document,getComputedStyle:()=>({overflowY:'auto'})})(false,false,true);
   assert.equal(state.busy,true);
   assert.equal(scroller.scrollTop,300);
   assert.equal(state.scroll_written,undefined);
   return state;
  },
  wait({time}){clock+=time*1000;},
 };
 assert.equal((await scrollExperience(page,0.7,()=>clock)).reason,'scroll_budget');
});

for (const height of [900, 4500]) {
 test('stable bottom never scrolls upward at height ' + height, async () => {
  let clock = 0, top = 0;
  const scroller = {
   scrollHeight: height, clientHeight: 600,
   get scrollTop() { return top; },
   set scrollTop(value) {
    assert.ok(value > top);
    top = Math.min(value, height - 600);
   },
  };
  const document = {scrollingElement: scroller, querySelector: () => null};
  const page = {
   evaluate(fn, ...args) { return runInNewContext('(' + fn.toString() + ')', {document})(...args); },
   wait({time}) { clock += time * 1000; },
  };
  const result = await scrollExperience(page, 0.7, () => clock);
  assert.equal(top, height - 600);
  assert.equal(result.reason, 'bottom_stable');
  assert.equal(result.reentered_bottom, false);
  assert.equal(result.deep_reentry, false);
 });
}

test('silent lazy sentinel blocks stable bottom until replaced by a mounted card', async () => {
 for (const arrival of [12600, Infinity]) {
  let clock=0;
  const card={innerText:'Role detail',getAttribute:()=> 'entity-collection-item-example'};
  const mounted={hasAttribute:()=>true,firstElementChild:card};
  const column={get children(){return [card,clock>=arrival?mounted:{innerText:''}]}};
  const main={innerText:'unchanged',querySelector:s=>s.includes('lazy-column')?column:null};
  const document={scrollingElement:{get scrollTop(){return 0},set scrollTop(v){},scrollHeight:600,clientHeight:600},querySelector:s=>s==='main'?main:null};
  const page={evaluate:async(fn,...args)=>runInNewContext('('+fn+')(...args)',{document,args}),wait:async({time})=>{clock+=time*1000}};
  const result=await scrollExperience(page,0.7,()=>clock);
  assert.equal(result.reason,arrival===Infinity?'scroll_budget':'bottom_stable');
  assert.equal(result.list_tail,arrival===Infinity?'placeholder':'card');
  assert.equal(result.card_count,arrival===Infinity?1:2);
  assert.ok(clock>=Math.min(24000,arrival+3500));
 }
});

test('only select the owned hidden tab once for a pending experience tail', async () => {
 for (const [visibility,tail,busy,target,expected] of [
  ['hidden','placeholder',false,'owned',1],
  ['visible','placeholder',false,'owned',0],
  ['hidden','card',false,'owned',0],
  ['hidden','unknown',false,'owned',0],
  ['hidden','placeholder',true,'owned',0],
  ['hidden','placeholder',false,undefined,0],
 ]) {
  let clock=0;
  const calls=[];
  const page={
   evaluate:async()=>({top:0,height:400,viewport:600,visibility,list_tail:tail,busy}),
   wait:async({time})=>{clock+=time*1000;},
   windowMode:'foreground',getActivePage:()=>target,
   selectTab:async id=>{calls.push(id);},
  };
  const result=await scrollExperience(page,0.7,()=>clock);
  assert.deepEqual(calls,expected?['owned']:[]);
  assert.equal(result.selection_requested,Boolean(expected));
  if (tail==='placeholder') assert.equal(result.reason,'scroll_budget');
 }
});

test('after tab activation, wait for late rows and terminal card stability', async () => {
 let clock=0,selected=false;
 const page={
  windowMode:'foreground',getActivePage:()=> 'owned',
  selectTab:async()=>{selected=true;},
  evaluate:async()=>{
   const ready=selected && clock>=7000;
   return {top:0,height:400,viewport:600,visibility:selected?'visible':'hidden',
    list_tail:ready?'card':'placeholder',busy:selected&&!ready,card_count:ready?14:10};
  },
  wait:async({time})=>{clock+=time*1000;},
 };
 const result=await scrollExperience(page,0.7,()=>clock);
 assert.equal(result.reason,'bottom_stable');
 assert.equal(result.card_count,14);
 assert.ok(clock>=10500);
});

test('explicit background mode never selects a tab on a stalled placeholder', async () => {
 let clock=0;
 const page={
  windowMode:'background',getActivePage:()=> 'owned',
  selectTab:async()=>assert.fail('unexpected foreground selection'),
  evaluate:async()=>({top:0,height:400,viewport:600,visibility:'hidden',list_tail:'placeholder',busy:false}),
  wait:async({time})=>{clock+=time*1000;},
 };
 const result=await scrollExperience(page,0.7,()=>clock);
 assert.equal(result.selection_requested,false);
 assert.equal(result.visible_after_selection,false);
 assert.equal(result.reason,'scroll_budget');
});

for (const scenario of ['complete','hidden','same-count','control','late-second-batch','explicit-full']) {
 test('bounded terminal card observation: '+scenario,async()=>{
  let clock=0;
  const page={
   evaluate:async()=>{
    const late=scenario==='late-second-batch';
    const pending=clock<2100||(late&&clock>=4900&&clock<14700);
    return {top:100,height:200,viewport:100,busy:false,
     visibility:scenario==='hidden'?'hidden':'visible',
     pagination_controls:scenario==='control'?[{label:'Next'}]:[],
     list_tail:pending?'placeholder':'card',
     card_count:clock<2100||scenario==='same-count'?10:late&&clock>=14700?22:14};
   },
   wait:async({time})=>{clock+=time*1000;},
  };
  const result=await scrollExperience(page,0.7,()=>clock,{captureEvidence:true,terminalOnly:true,fullObservation:scenario==='explicit-full'});
  if(scenario==='complete'||scenario==='late-second-batch'){
   assert.equal(result.reason,'terminal_card_stable');
   assert.ok(clock>=(scenario==='complete'?5600:18200));
   assert.equal(result.card_count,scenario==='complete'?14:22);
  } else assert.equal(result.reason,'scroll_budget');
 });
}

test('a quiet bottom with an unrecognized lazy-column tail stays unconfirmed', async () => {
 let clock = 0;
 const page = {
  evaluate: async () => ({
   top:100,height:200,viewport:100,lazy_column:true,list_tail:'unknown',
   card_count:10,visibility:'visible',busy:false,
  }),
  wait: async ({time}) => { clock += time * 1000; },
 };
 const result = await scrollExperience(page, 0.7, () => clock);
 assert.equal(result.reason, 'scroll_budget');
 assert.equal(result.last_sample.at_bottom, true);
});

test('continuation prevents an early stop at an apparently stable bottom', async () => {
 let clock=0;
 const page={
  evaluate:async()=>({top:100,height:200,viewport:100,list_tail:'card',
    card_count:clock<9000?10:13,visibility:'visible',busy:false}),
  wait:async({time})=>{clock+=time*1000;},
 };
 const result=await scrollExperience(page,0.7,()=>clock,{
  continuationPending:async()=>clock<9000,
 });
 assert.equal(result.card_count,13);
 assert.equal(result.reason,'bottom_stable');
 assert.ok(clock>=12500);
});

test('two delayed batches keep the scroll bounded and expose every observed stage', async () => {
 let clock = 0;
 const seen = new Set();
 const page = {
  evaluate: async () => {
   const count = clock < 8000 ? 10 : clock < 17000 ? 20 : 23;
   seen.add(count);
   return {top:100,height:200,viewport:100,list_tail:'card',lazy_column:true,
    card_count:count,visibility:'visible',busy:false};
  },
  wait: async ({time}) => { clock += time * 1000; },
 };
 const result = await scrollExperience(page, 0.7, () => clock, {
  continuationPending: async () => clock < 17000,
 });
 assert.deepEqual([...seen], [10,20,23]);
 assert.equal(result.reason, 'bottom_stable');
 assert.ok(clock >= 20500 && clock <= 24000);
});

test('unresolved continuation leaves coverage uncertain at the hard deadline', async () => {
 let clock = 0;
 const page = {
  evaluate: async () => ({top:100,height:200,viewport:100,list_tail:'card',
   lazy_column:true,card_count:10,visibility:'visible',busy:false}),
  wait: async ({time}) => { clock += time * 1000; },
 };
 const result = await scrollExperience(page, 0.7, () => clock, {
  continuationPending: async () => true,
 });
 assert.equal(result.reason, 'scroll_budget');
 assert.equal(clock, 24000);
});

test('a real loading indicator can extend the budget before the new bottom is reached', async () => {
 let clock = 0;
 const page = {
  evaluate: async () => {
   const loaded = clock >= 20000;
   return {top:loaded?400:100,height:500,viewport:100,lazy_column:true,
    list_tail:loaded?'card':'placeholder',card_count:loaded?21:20,
    visibility:'visible',busy:!loaded};
  },
  wait: async ({time}) => { clock += time * 1000; },
 };
 const result = await scrollExperience(page, 0.7, () => clock);
 assert.equal(result.card_count, 21);
 assert.equal(result.last_sample.at_bottom, true);
 assert.equal(result.scroll_budget_ms, 24000);
 assert.ok(clock <= 24000);
});

test('stable bottom is likely complete unless loading, continuation or an HTTP failure remains', () => {
 const stable={reason:'terminal_card_stable',last_sample:{at_bottom:true,list_tail:'card',busy:false}};
 assert.equal(experienceCoverageFromScroll(stable),'likely_complete');
 assert.equal(experienceCoverageFromScroll({...stable,reason:'scroll_budget'}),'partial');
 assert.equal(experienceCoverageFromScroll({...stable,last_sample:{...stable.last_sample,busy:true}}),'partial');
 for(const response of [{status:200,experience_continuation_observed:true},{status:503}]){
  assert.equal(experienceCoverageFromScroll({...stable,pagination_trace:{responses:[response]}}),'partial');
 }
});

test('a background batch can stop on a persistently hidden idle placeholder early', async () => {
 for (const stopOnHiddenStall of [false, true]) {
  let clock = 0;
  const page = {
   evaluate: async () => ({top:100,height:200,viewport:100,visibility:'hidden',
    list_tail:'placeholder',card_count:10,busy:clock<2800}),
   wait: async ({time}) => { clock += time*1000; },
  };
  const result = await scrollExperience(page, 0.7, () => clock, {stopOnHiddenStall});
  assert.equal(result.reason,stopOnHiddenStall?'hidden_tail_stalled':'scroll_budget');
  assert.equal(experienceCoverageFromScroll(result),'partial');
  assert.ok(clock >= 6300);
  if (stopOnHiddenStall) assert.ok(clock < 8000);
 }
});

test('a hidden empty shell can stop without claiming empty or complete coverage', async () => {
 let clock = 0;
 const page = {
  evaluate: async () => ({
   top:100,height:200,viewport:100,visibility:'hidden',
   list_tail:'unknown',card_count:0,busy:false,
  }),
  wait: async ({time}) => { clock += time*1000; },
 };
 const result = await scrollExperience(page, 0.7, () => clock, {stopOnHiddenStall:true});
 assert.equal(result.reason,'hidden_tail_stalled');
 assert.equal(result.last_sample.card_count,0);
 assert.equal(experienceCoverageFromScroll(result),'partial');
 assert.ok(clock >= 3500 && clock < 5000);
});

for (const arrival of [27300, Infinity]) {
 test(`a second visible pagination batch gets a bounded extension when arrival is ${arrival}`, async () => {
  let clock=0;
  const page={
   evaluate:async()=>{
    // 99.0.68 snapshot: 10 cards, 20 at 19.4s, second spinner at 20.1s.
    const count=clock<19361?10:clock<arrival?20:32;
    return {top:100,height:200,viewport:100,card_count:count,visibility:'visible',lazy_column:true,
     busy:clock<19361||(clock>=20078&&clock<arrival),list_tail:count===32?'card':'placeholder'};
   },
   wait:async({time})=>{clock+=time*1000;},
  };
  const result=await scrollExperience(page,0.7,()=>clock,{terminalOnly:true});
  assert.equal(result.scroll_budget_ms,32000);
  assert.equal(result.card_count,arrival===Infinity?20:32);
  assert.equal(result.reason,arrival===Infinity?'scroll_budget':'terminal_card_stable');
  assert.equal(experienceCoverageFromScroll(result),arrival===Infinity?'partial':'likely_complete');
  assert.ok(clock<=32000);
 });
}

test('hidden placeholder at a fractional bottom stays partial without repeated scroll writes', async () => {
  let clock = 0;
  let writes = 0;
  const scroller = {
    get scrollTop() { return writes ? 970.5 : 0; },
    set scrollTop(value) { writes++; },
    scrollHeight: 1627,
    clientHeight: 656,
  };
  const card = {getAttribute: () => 'entity-collection-item-1', innerText: 'Role'};
  const column = {children: [card, {innerText: ''}]};
  const main = {innerText: 'Role', querySelector: selector => selector.includes('lazy-column') ? column : null};
  const document = {
    visibilityState: 'hidden',
    scrollingElement: scroller,
    querySelector: selector => selector === 'main' ? main : null,
  };
  const page = {
    windowMode: 'background',
    evaluate(fn, ...args) { return runInNewContext('(' + fn.toString() + ')', {document})(...args); },
    wait({time}) { clock += time * 1000; },
  };
  const result = await scrollExperience(page, 0.7, () => clock);
  assert.equal(result.reason, 'scroll_budget');
  assert.ok(result.observations > 1);
  assert.equal(result.scroll_writes, 1);
  assert.equal(writes, 1);
});

test('window scroll uses OpenCLI and waits at bottom until delayed growth', async () => {
  let clock = 0, top = 0, height = 1000;
  const steps = [];
  const document = {
    scrollingElement: {
      get scrollTop() { return top; },
      set scrollTop(value) { top = value; steps.push(top); },
      get scrollHeight() { return height; },
      clientHeight: 600,
    },
    querySelector: selector => selector === 'main' ? {innerText:'roles', querySelector:()=>null} : null,
  };
  const page = {
    scroll(direction, amount) {
      assert.equal(direction, 'down');
      assert.ok(top + 600 < height);
      top = Math.min(top + amount, height - 600);
      steps.push(top);
    },
    evaluate(fn, ...args) {
      if (fn.name === 'waitForExperienceChange') {
        clock += args[0];
        if (clock >= 2100) height = 1400;
        return;
      }
      return runInNewContext('(' + fn.toString() + ')', {document, MutationObserver: class {}})(...args);
    },
    wait({time}) { clock += time * 1000; },
  };
  const result = await scrollExperience(page, 0.7, () => clock, {fullObservation:true});
  assert.deepEqual(steps.slice(0, 2), [400, 800]);
  assert.equal(result.scroll_writes, steps.length);
});

for (const reason of ['timeout', 'changed']) {
  test('experience observer disconnects on ' + reason, async () => {
    const {waitForExperienceChange} = await import('../../../linkedin-compat.js');
    let notify, disconnected = 0;
    const column = {};
    const document = {querySelector: () => ({querySelector: () => column})};
    class MutationObserver {
      constructor(callback) { notify = callback; }
      observe(target) { assert.equal(target, column); }
      disconnect() { disconnected++; }
    }
    const observe = runInNewContext('(' + waitForExperienceChange.toString() + ')',
      {document, MutationObserver, setTimeout, clearTimeout});
    const pending = observe(10);
    if (reason === 'changed') notify();
    assert.equal(await pending, reason);
    assert.equal(disconnected, 1);
  });
}

test('a pending nested list traverses intermediate rows before reaching the placeholder', async () => {
  let clock = 0, top = 0, due = Infinity;
  const card = {getAttribute: () => 'entity-collection-item-1', innerText:'Role'};
  const column = {children:[card, {innerText:''}]};
  const main = {
    clientHeight:600, scrollHeight:2510, innerText:'Role',
    querySelector: selector => selector.includes('lazy-column') ? column : null,
    get scrollTop() { return top; },
    set scrollTop(value) {
      assert.ok(value > top && value - top <= this.clientHeight);
      top = Math.min(value, this.scrollHeight - this.clientHeight);
      if (top < 1750 && top + this.clientHeight > 1500 && due === Infinity) due = clock + 1000;
    },
  };
  const document = {querySelector: selector => selector === 'main' ? main : null};
  const page = {
    evaluate(fn,...args) {
      if (clock >= due) column.children[1] = card;
      return runInNewContext('(' + fn.toString() + ')', {document,getComputedStyle:()=>({overflowY:'auto'})})(...args);
    },
    wait({time}) { clock += time * 1000; },
  };
  const result = await scrollExperience(page,0.7,()=>clock);
  assert.equal(result.reason, 'bottom_stable');
  assert.equal(result.card_count, 2);
});

test('background timer rounding cannot skip a pending tail at the initial deadline', async () => {
  let clock = 0;
  const page = {
    windowMode:'background',
    evaluate() {
      const late = clock >= 17000;
      return {top:100, height:700, viewport:600, visibility:'hidden', lazy_column:true,
        list_tail:late?'card':'placeholder', card_count:late?15:10, busy:false};
    },
    wait() { clock += 1000; },
  };
  const result = await scrollExperience(page,0.7,()=>clock);
  assert.equal(result.card_count,15);
  assert.equal(result.reason,'bottom_stable');
  assert.ok(clock <= 24000);
});

test('unspecified mode must not activate a hidden tab',async()=>{
 let clock=0;
 const result=await scrollExperience({
  getActivePage:()=> 'owned',selectTab:()=>assert.fail('implicit focus'),
  evaluate:async()=>({top:0,height:400,viewport:600,visibility:'hidden',list_tail:'placeholder',busy:false}),
  wait:async({time})=>{clock+=time*1000;}
 },0.7,()=>clock);
 assert.equal(result.selection_requested,false);
 assert.equal(experienceCoverageFromScroll(result),'partial');
});

test('immobile off-bottom experience viewport never certifies completion',async()=>{
 let clock=0;
 const result=await scrollExperience({evaluate:async()=>({top:0,height:900,viewport:500,busy:false,card_count:4,list_tail:'card',scroll_written:true}),wait:async({time})=>{clock+=time*1000}},.7,()=>clock);
 assert.equal(result.reason,'scroll_stalled');
 assert.equal(result.last_sample.at_bottom,false);
 assert.ok(clock<10000);
});
