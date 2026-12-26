import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sectionResult,sectionOutput,navigateExperience,stagePage,assertSectionPage,unwrapSection} from '../lib/section-read.js';
test('absence without page evidence stays unknown, never empty',()=>{
 assert.equal(sectionResult([]).status,'not_rendered');
 assert.throws(()=>sectionOutput(sectionResult([])),{code:'not_rendered'});
});
test('explicit empty section returns legitimate legacy empty list',()=>{
 const r=sectionResult([],{empty_observed:true});assert.equal(r.status,'empty_section');assert.deepEqual(sectionOutput(r),[]);
 assert.equal(sectionOutput(r,true).diagnostics.items_count,0);
});
test('a loading or failed page cannot certify an empty section',()=>{
 assert.equal(sectionResult([],{empty_observed:true,loading_observed:true}).status,'not_rendered');
 assert.equal(sectionResult([],{empty_observed:true,network_error_observed:true}).status,'network_error');
 assert.equal(sectionResult([{title:'Teacher'}],{network_error_observed:true}).status,'network_error');
 assert.throws(()=>sectionOutput(sectionResult([],{empty_observed:true,network_error_observed:true})),{code:'network_error'});
});
test('observed cards failing extraction are parser miss',()=>assert.equal(sectionResult([],{heading_found:true,candidate_count:2}).status,'parser_miss'));
test('successful old callers retain array, diagnostic callers receive status',()=>{
 const items=[{school:'School'}], r=sectionResult(items);assert.equal(sectionOutput(r),items);assert.equal(sectionOutput(r,'true').status,'ok');
});
test('timeouts include operation and navigation count and do not retry',async()=>{
 let calls=0;const p=stagePage({goto:()=>{calls++;return new Promise(()=>{});}},{timeoutMs:5});
 await assert.rejects(p.goto('url'),e=>e.code==='page_operation_timeout'&&/navigation=1/.test(e.message));assert.equal(calls,1);
});
test('preserves existing error code and adds stage',async()=>{
 const p=stagePage({evaluate:()=>{throw Object.assign(Error('blocked'),{code:'verification_required'});}});
 await assert.rejects(p.evaluate('x'),e=>e.code==='verification_required'&&/stage=evaluate/.test(e.message));
});
test('identity and login gates precede data interpretation',()=>{
 assert.throws(()=>assertSectionPage({checkpoint:true},'https://www.linkedin.com/in/a/details/education/'),{code:'verification_required'});
 assert.throws(()=>assertSectionPage({url:'https://www.linkedin.com/in/b/'},'https://www.linkedin.com/in/a/'),{code:'profile_identity_mismatch'});
});

test('education handler compensates same-page delayed rendering without re-navigation',async()=>{
 const {getRegistry}=await import('@jackwener/opencli/registry');
 await import('../profile-education.js');
 const target='https://www.linkedin.com/in/test/details/education/';let reads=0,gotos=0;
 const page={goto:async()=>{gotos++;},wait:async()=>{},evaluate:async script=>{
   if(typeof script==='function')return {url:target,main_observed:true};
   reads++;return reads<2?{heading_found:false,education_rows:[]}:{heading_found:true,education_rows:[{school:'UNISA'}]};
 }};
 const result=await getRegistry().get('hunter-linkedin/profile-education').func(page,{'profile-url':'https://www.linkedin.com/in/test/',diagnostics:true});
 assert.equal(gotos,1);assert.ok(reads>=3);assert.equal(result.status,'ok');assert.equal(result.items[0].school,'UNISA');
});
test('education handler preserves unknown after bounded observations',async()=>{
 const {getRegistry}=await import('@jackwener/opencli/registry');await import('../profile-education.js');let reads=0;
 const page={goto:async()=>{},wait:async()=>{},evaluate:async script=>typeof script==='function'?{url:'https://www.linkedin.com/in/test/details/education/'}:(reads++,{education_rows:[]})};
 const result=await getRegistry().get('hunter-linkedin/profile-education').func(page,{'profile-url':'https://www.linkedin.com/in/test/',diagnostics:true});
 assert.equal(result.status,'not_rendered');assert.ok(reads>=3&&reads<=62);assert.equal(result.diagnostics.wait_timed_out,true);
});


test('unwraps actual OpenCLI session envelopes, preserves arbitrary data fields',()=>{
 const payload={education_rows:[{school:'School'}]};
 assert.equal(unwrapSection({data:payload,session:{id:'s'}}),payload);
 assert.deepEqual(unwrapSection({value:'literal',result:'literal'}),{value:'literal',result:'literal'});
});

test('CLI wire preserves timeout code and stage details',async()=>{
 const {spawnSync}=await import('node:child_process');
 const helper=new URL('../lib/section-read.js',import.meta.url).href;
 const output=new URL('../../../node_modules/@jackwener/opencli/dist/src/command-output.js',import.meta.url).href;
 const script=`import {stagePage} from ${JSON.stringify(helper)}; import {emitFailure} from ${JSON.stringify(output)}; try {await stagePage({goto:()=>new Promise(()=>{})},{timeoutMs:5}).goto('test')}catch(e){emitFailure(e)}`;
 const child=spawnSync(process.execPath,['--input-type=module','-e',script],{encoding:'utf8'});
 assert.equal(child.status,75,child.stderr);const result=JSON.parse(child.stdout);
 assert.equal(result.error.code,'page_operation_timeout');assert.equal(result.error.details.stage,'goto');assert.equal(result.error.details.navigation,1);
});


test('education handler reads actual session-wrapped evaluate payloads',async()=>{
 const {getRegistry}=await import('@jackwener/opencli/registry');await import('../profile-education.js');
 const page={goto:async()=>{},wait:async()=>{},evaluate:async script=>({session:{id:'session'},data:typeof script==='function'?{url:'https://www.linkedin.com/in/test/details/education/'}:{heading_found:true,education_rows:[{school:'School'}]}})};
 const result=await getRegistry().get('hunter-linkedin/profile-education').func(page,{'profile-url':'https://www.linkedin.com/in/test/',diagnostics:true});
 assert.equal(result.status,'ok');assert.equal(result.items[0].school,'School');
});

test('malformed payloads cannot masquerade as empty sections',()=>{
 for(const items of [null,{},''])assert.throws(()=>sectionResult(items),{code:'invalid_section_payload'});
 assert.throws(()=>assertSectionPage(null,'target'),{code:'invalid_section_payload'});
 assert.equal(sectionResult([],{empty_observed:true,heading_found:true,candidate_count:1}).status,'parser_miss');
});
test('frozen and structured transport errors retain their classification',async()=>{
 for(const original of [Object.freeze(Object.assign(new Error('blocked'),{code:'verification_required',exitCode:75})),{message:'blocked',code:'verification_required',exitCode:75}]){
  const page=stagePage({evaluate:async()=>{throw original;}});
  await assert.rejects(page.evaluate(),e=>e.code==='verification_required'&&e.exitCode===75&&e.details.stage==='evaluate');
 }
});
test('deadline stops subsequent operations without pretending to cancel in-flight work',async()=>{
 let reads=0;const page=stagePage({goto:()=>new Promise(()=>{}),evaluate:()=>{reads++;}},{timeoutMs:5});
 await assert.rejects(page.goto(),{code:'page_operation_timeout'});
 await assert.rejects(page.evaluate(),{code:'page_operation_timeout'});
 assert.equal(reads,0);
 for(const timeoutMs of [0,-1,Infinity,NaN])assert.throws(()=>stagePage({},{timeoutMs}),RangeError);
});
test('education malformed extraction stops immediately instead of reporting absence',async()=>{
 const {getRegistry}=await import('@jackwener/opencli/registry');await import('../profile-education.js');let reads=0;
 const page={goto:async()=>{},wait:async()=>{},evaluate:async script=>typeof script==='function'?{url:'https://www.linkedin.com/in/test/details/education/'}:(reads++,null)};
 await assert.rejects(getRegistry().get('hunter-linkedin/profile-education').func(page,{'profile-url':'https://www.linkedin.com/in/test/',diagnostics:true}),{code:'invalid_section_payload'});
 assert.equal(reads,1);
});

test('observed education body without recognized cards is parser miss',()=>assert.equal(sectionResult([],{heading_found:true,candidate_count:0,section_text:'University | B.A., History'}).status,'parser_miss'));

test('transport operation timeout closes the session before later evaluation',async()=>{
 let evaluations=0;
 const page=stagePage({goto:async()=>{throw Object.assign(new Error('transport deadline'),{code:'page_operation_timeout',exitCode:75});},evaluate:async()=>{evaluations++;}});
 await assert.rejects(page.goto('target'),{code:'page_operation_timeout'});
 await assert.rejects(page.evaluate(),{code:'page_operation_timeout'});
 assert.equal(evaluations,0);
});
test('ordinary heading wait timeout remains recoverable on the same page',async()=>{
 const page=stagePage({wait:async()=>{throw new Error('Timeout waiting for heading');},evaluate:async()=>({body:'visible'})});
 await assert.rejects(page.wait({text:'Education',timeout:3000}),/Timeout/);
 assert.deepEqual(await page.evaluate(),{body:'visible'});
});
test('invalid section rows and observation types produce classified errors',()=>{
 for(const items of [[null],[false],['school'],[[]]])assert.throws(()=>sectionResult(items),{code:'invalid_section_payload'});
 for(const section_text of [12,{},[]])assert.throws(()=>sectionResult([],{heading_found:true,section_text}),{code:'invalid_section_payload'});
});

test('education stops after transport evaluation timeout without compensating or navigating again',async()=>{
 const {getRegistry}=await import('@jackwener/opencli/registry');await import('../profile-education.js');
 let navigations=0,evaluations=0,waits=0;
 const page={goto:async()=>{navigations++;},wait:async()=>{waits++;},evaluate:async()=>{
  evaluations++;
  if(evaluations===1)return {url:'https://www.linkedin.com/in/test/details/education/'};
  throw Object.assign(new Error('transport deadline'),{code:'page_operation_timeout',exitCode:75});
 }};
 await assert.rejects(getRegistry().get('hunter-linkedin/profile-education').func(page,{'profile-url':'https://www.linkedin.com/in/test/',diagnostics:true}),e=>e.code==='page_operation_timeout'&&e.details.stage==='evaluate');
 assert.deepEqual({navigations,evaluations,waits},{navigations:1,evaluations:2,waits:0});
});

test('rejected rows make partial extraction explicit even when other rows succeeded',()=>{
 const rejected_rows=[{reason:'date_not_in_role_header',row:{title:'prose',date_range:'2018-2019'}}];
 const result=sectionResult([{title:'Teacher'}],{rejected_rows});
 assert.equal(result.status,'parser_miss');assert.equal(result.items.length,1);
 assert.equal(sectionOutput(result,true).diagnostics.rejected_rows,rejected_rows);
 assert.throws(()=>sectionOutput(result),{code:'parser_miss'});
});

test('education extraction does not call fragile heading waits',async()=>{
 const {getRegistry}=await import('@jackwener/opencli/registry');await import('../profile-education.js');
 const waits=[];
 const page={goto:async()=>{},wait:async options=>{waits.push(options);},evaluate:async script=>typeof script==='function'?{url:'https://www.linkedin.com/in/test/details/education/'}:{heading_found:true,education_rows:[{school:'School'}]}};
 await getRegistry().get('hunter-linkedin/profile-education').func(page,{'profile-url':'https://www.linkedin.com/in/test/',diagnostics:true});
 assert.deepEqual(waits,[]);
});

test('recover country-qualified location from exact standalone role lines only',async()=>{
 const {recoverExperienceLocations:recover}=await import('../lib/section-read.js');
 const row={title:'Teacher',company:'School',date_range:'Sep 2006 - Jul 2011',location:'',description:'Brighton, England, United Kingdom'};
 assert.equal(recover([row],'Teacher\nSchool\nSep 2006 - Jul 2011 · 5 yrs\nBrighton, England, United Kingdom')[0].location,'Brighton, England, United Kingdom');
 for(const text of ['Teacher\nOther School\nSep 2006 - Jul 2011\nBrighton, England, United Kingdom','Teacher\nSchool\nSep 2006 - Jul 2011\nTeaching in Brighton, England, United Kingdom'])assert.deepEqual(recover([row],text),[row]);
 const short={...row,description:'Ormskirk Teaching students'};
 assert.deepEqual(recover([short],'Teacher\nSchool\nSep 2006 - Jul 2011\nOrmskirk\nTeaching students'),[short]);
});

test('experience waits for document commit once, stops on wrong targets and shared deadline', async()=>{
 const profile='https://www.linkedin.com/in/example/',target=profile+'details/experience/';
 for(const [initial,code] of [['about:blank',null],[profile,null],['https://www.linkedin.com/login/','not_logged_in'],['https://www.linkedin.com/checkpoint/','verification_required'],[profile+'wrong','profile_identity_mismatch'],['about:blank','page_operation_timeout']]){
  let time=0,calls=0;
  const page={goto:async(dest,opts)=>{assert.equal(dest,target);assert.deepEqual(opts,{waitUntil:'none'});calls++;time=15500;},evaluate:async fn=>{
    assert.equal(fn.name,'observeSection');
    const url=time<22000||code?initial:target;
    return {url,login:url.includes('/login/'),checkpoint:url.includes('/checkpoint/')};
  }};
  const run=navigateExperience(page,target,profile,{now:()=>time,pause:async ms=>{time+=ms;}});
  if(code)await assert.rejects(run,{code});
  else assert.equal((await run).goto_ack_ms,15500);
  assert.equal(calls,1);
  assert.ok(code ? time===(code==='page_operation_timeout'?30000:15500) : time>=22000&&time<22500);
 }
});

test('homepage navigation can use a longer cap while page evaluations retain their cap',async()=>{
  const page=stagePage({
    goto:()=>new Promise(resolve=>setTimeout(()=>resolve('ready'),25)),
    evaluate:()=>new Promise(()=>{}),
  },{timeoutMs:5,navigationTimeoutMs:250});
  assert.equal(await page.goto('test'),'ready');
  await assert.rejects(page.evaluate(),{code:'page_operation_timeout'});
});

test('a longer navigation cap cannot exceed the command deadline',async()=>{
  const page=stagePage({goto:()=>new Promise(()=>{})},
    {timeoutMs:20,navigationTimeoutMs:200,deadlineMs:5,now:()=>0});
  await assert.rejects(page.goto('test'),{code:'page_operation_timeout'});
});

test('education navigation owns its cap but inherits the batch deadline and terminal state',async()=>{
 const outer=stagePage({goto:()=>new Promise(resolve=>setTimeout(resolve,25)),evaluate:()=>new Promise(()=>{})},{timeoutMs:5,navigationTimeoutMs:5});
 const inner=stagePage(outer,{timeoutMs:500,sectionNavigation:true});
 await inner.goto();
 await assert.rejects(inner.evaluate(),e=>e.details.navigation===1 && e.details.budget_ms===5 && e.details.dispatched===true);
 await assert.rejects(outer.goto(),/session stopped/);
 const limited=stagePage(outerPage(),{deadlineMs:10,now:()=>5});
 function outerPage(){return {goto:()=>new Promise(()=>{})};}
 await assert.rejects(stagePage(limited,{timeoutMs:500,sectionNavigation:true}).goto(),e=>e.details.budget_ms===5);
});
