import test from 'node:test';
import assert from 'node:assert/strict';
import {collectOrdinarySearch,queryKey,pageURL} from '../lib/ordinary-search-collector.js';
const url='https://www.linkedin.com/search/results/people/?keywords=engineer&origin=GLOBAL_SEARCH_HEADER';
const row=id=>({profileId:String(id),profileUrl:`https://www.linkedin.com/in/${id}/`,rawName:'Fixture • 2nd Engineer'});
function fixture(pages,{change,noResults=false,blocked=false}={}){
 let current=1,time=0;const calls={navigate:[],read:0,sleep:[]};
 return {calls,config:{searchUrl:url,limit:200,clock:()=>time,sleep:async ms=>{time+=ms;calls.sleep.push(ms);},scroll:async()=>{},navigate:async value=>{calls.navigate.push(value);current=Number(new URL(value).searchParams.get('page'));},read:async()=>{
  calls.read++;return {url:change??pageURL(url,current),results:pages[current-1]??[],blocked,noResults:noResults||!(pages[current-1]?.length),pagination:{nextExists:true,nextEnabled:current<pages.length,selectedPage:current},scroll:{top:0,height:100,total:100},loading:false};
 }}};
}
test('200 distinct people are collected across 20 actual pages in one invocation',async()=>{
 const f=fixture(Array.from({length:20},(_,i)=>Array.from({length:10},(_,j)=>row(i*10+j))));
 const r=await collectOrdinarySearch(f.config);
 assert.equal(r.returned_count,200);assert.equal(r.pages_viewed,20);assert.equal(r.scroll_rounds,0);assert.equal(r.completeness,'complete');assert.equal(f.calls.navigate.length,19);assert.equal(f.calls.sleep.length,0);
});
test('page turns wait a jittered gap before loading the next page',async()=>{
 const f=fixture(Array.from({length:3},(_,i)=>[row(i)]));
 const r=await collectOrdinarySearch({...f.config,pageGapMs:[2000,6000],random:()=>0.5});
 assert.equal(r.pages_viewed,3);
 assert.equal(f.calls.navigate.length,2);
 assert.deepEqual(f.calls.sleep.filter(ms=>ms>=2000&&ms<=6000),[4000,4000]);
});
test('deduplicates overlap across pages and reports true exhaustion',async()=>{
 const f=fixture([[row(1),row(2)],[row(2),row(3)]]);const r=await collectOrdinarySearch(f.config);
 assert.equal(r.returned_count,3);assert.equal(r.pages_viewed,2);assert.equal(r.stop_reason,'results_exhausted');
});
test('page limit produces resumable checkpoint and does not reread first page',async()=>{
 const f=fixture([[row(1),row(2)],[row(3),row(4)],[row(5)]]);
 const first=await collectOrdinarySearch({...f.config,maxPages:1});
 assert.equal(first.returned_count,2);assert.equal(first.resume.page,2);assert.equal(first.stop_reason,'page_limit');
 const next=await collectOrdinarySearch({...f.config,previous:first.resume});
 assert.equal(next.returned_count,5);assert.equal(next.new_count,3);assert.equal(next.pages_viewed,2);assert.match(f.calls.navigate[0],/page=2/);
 // Card counts are per run while collected_total includes people carried by the cursor.
 assert.equal(next.identity_summary.named_cards,3);assert.equal(next.identity_summary.collected_total,5);
});
test('mid-page result limit resumes without losing the remainder',async()=>{
 const f=fixture([[row(1),row(2),row(3)],[row(4)]]);
 const first=await collectOrdinarySearch({...f.config,limit:2});
 assert.equal(first.resume.page,1);assert.equal(first.resume.page_ids.length,3);
 const next=await collectOrdinarySearch({...f.config,limit:4,previous:first.resume});
 assert.deepEqual(next.results.map(r=>r.profileId),['1','2','3','4']);
});
test('query changes, login, verification and platform restrictions stop without fallback',async()=>{
 for(const [patch,code] of [[{change:'https://www.linkedin.com/search/results/people/?keywords=other'},'query_changed'],[{blocked:true},'search_restricted']]){
  const f=fixture([[row(1)]],patch);await assert.rejects(collectOrdinarySearch(f.config),{code});assert.equal(f.calls.navigate.length,0);
 }
 for(const [key,code] of [['login','not_logged_in'],['verification','verification_required']]){
  const f=fixture([[row(1)]]);const read=f.config.read;f.config.read=async()=>({...await read(),[key]:true});await assert.rejects(collectOrdinarySearch(f.config),{code});
 }
});
test('unknown pagination and repeated pages cannot claim complete',async()=>{
 const f=fixture([[row(1)]]);const read=f.config.read;f.config.read=async()=>({...await read(),pagination:{nextExists:false,nextEnabled:false}});
 assert.equal((await collectOrdinarySearch(f.config)).stop_reason,'pagination_unavailable');
 const repeated=fixture([[row(1)],[row(1)],[row(1)]]);assert.equal((await collectOrdinarySearch(repeated.config)).stop_reason,'no_new_people');
});
test('empty page is distinct from timeout and partial errors retain existing rows',async()=>{
 const f=fixture([[]],{noResults:true});const empty=await collectOrdinarySearch(f.config);assert.equal(empty.stop_reason,'verified_empty');assert.equal(empty.completeness,'complete');
 const slow=fixture([[]]);slow.config.read=async()=>({url,results:[],loading:true,pagination:{}});await assert.rejects(collectOrdinarySearch({...slow.config,waitMs:500}),{code:'search_not_rendered'});
 const partial=fixture([[row(1)],[row(2)]]);const read=partial.config.read;partial.config.read=async()=>{const f=await read();return f.pagination.selectedPage===2?{...f,verification:true}:f;};const r=await collectOrdinarySearch(partial.config);assert.equal(r.returned_count,1);assert.equal(r.interruption.code,'verification_required');assert.equal(r.resume,null);
});
test('resume is query-bound and page numbers cannot drift',async()=>{
 const f=fixture([[row(1)]]);await assert.rejects(collectOrdinarySearch({...f.config,previous:{query_fingerprint:queryKey(url.replace('engineer','designer')),page:1,results:[]}}),{code:'cursor_query_mismatch'});
 const read=f.config.read;f.config.read=async()=>({...await read(),pagination:{nextExists:true,nextEnabled:false,selectedPage:7}});await assert.rejects(collectOrdinarySearch(f.config),{code:'page_changed'});
});

test('scrolling merges new IDs in the same actual page with bounded progress waits',async()=>{
 let reads=0,scrolled=false,time=0;
 const result=await collectOrdinarySearch({searchUrl:url,limit:20,clock:()=>time,sleep:async ms=>{time+=ms;},navigate:async()=>{throw Error('one page only');},scroll:async()=>{scrolled=true;},read:async()=>{
  reads++;return {url,results:scrolled?[row(1),row(2)]:[row(1)],pagination:{nextExists:true,nextEnabled:false},scroll:{top:scrolled?100:0,height:100,total:200},loading:false};
 }});
 assert.equal(result.returned_count,2);assert.equal(result.pages_viewed,1);assert.equal(result.scroll_rounds,1);assert.ok(time<=500);assert.ok(reads>=2);
});

test('combined live DOM observation extracts cards and Next without header noise',async()=>{
 const vm=await import('node:vm');const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const link={href:'https://www.linkedin.com/in/fixture/?tracking=1',textContent:'Fixture • 2nd Engineer Singapore'};
 const card={textContent:link.textContent,querySelector:()=>link};
 const next={disabled:false,textContent:'Next',getBoundingClientRect:()=>({top:80,bottom:100}),getAttribute:k=>k==='aria-label'?'Next':null,getClientRects:()=>[{}]};
 const selected={textContent:'1',getAttribute:()=>null};
 const root={querySelector:()=>null,querySelectorAll:selector=>selector==='li.reusable-search__result-container'?[card]:[]};
 const document={querySelector:()=>root,querySelectorAll:selector=>selector==='[aria-current="page"]'?[selected]:[next],scrollingElement:{scrollTop:0,clientHeight:100,scrollHeight:100}};
 const result=vm.runInNewContext('('+inspectOrdinarySearchDOM.toString()+')()',{document,location:new URL(url),URL,innerHeight:100,getComputedStyle:()=>({overflowY:'visible'})});
 assert.equal(result.results.length,1);assert.equal(result.results[0].profileUrl,'https://www.linkedin.com/in/fixture/');assert.equal(result.pagination.nextEnabled,true);assert.equal(result.pagination.selectedPage,1);
 next.disabled=true;assert.equal(vm.runInNewContext('('+inspectOrdinarySearchDOM.toString()+')()',{document,location:new URL(url),URL,innerHeight:100,getComputedStyle:()=>({overflowY:'visible'})}).pagination.nextEnabled,false);
});

test('new LinkedIn workspace is the scroll target instead of the document body',async()=>{
 const vm=await import('node:vm');const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const workspace={querySelector:()=>null,querySelectorAll:()=>[],scrollTop:0,clientHeight:400,scrollHeight:1600};const body={scrollTop:0,clientHeight:900,scrollHeight:900};
 vm.runInNewContext('('+inspectOrdinarySearchDOM.toString()+')("scroll")',{location:new URL(url),document:{querySelector:()=>workspace,querySelectorAll:()=>[],scrollingElement:body},getComputedStyle:()=>({overflowY:'auto'})});
 assert.equal(workspace.scrollTop,500);assert.equal(body.scrollTop,0);
});
test('completed page is checkpointed before next navigation fails',async()=>{
 const f=fixture([[row(1),row(2)],[row(3)]]);let saved;
 const result=await collectOrdinarySearch({...f.config,onCheckpoint:async p=>{saved=p;},navigate:async()=>{assert.equal(saved.page,2);throw Object.assign(Error('timeout'),{code:'navigation_timeout'});}});
 assert.deepEqual(saved.results.map(r=>r.profileId),['1','2']);
 assert.equal(result.interruption.code,'navigation_timeout');assert.equal(result.resume,null);
 const resumed=await collectOrdinarySearch({...fixture([[row(1),row(2)],[row(3)]]).config,previous:saved});
 assert.equal(resumed.returned_count,3);assert.equal(resumed.new_count,1);
});
test('checkpoint failure prevents next-page navigation',async()=>{
 const f=fixture([[row(1)],[row(2)]]);
 const result=await collectOrdinarySearch({...f.config,onCheckpoint:async()=>{throw Error('disk full');}});
 assert.equal(result.interruption.code,'checkpoint_write_failed');assert.equal(f.calls.navigate.length,0);
});
test('anonymous cards that resolve during readiness are collected without renavigation',async()=>{
 const f=fixture([[row(1),row(2)]]);const read=f.config.read;let reads=0;
 const result=await collectOrdinarySearch({...f.config,read:async()=>{const frame=await read();return ++reads<3?{...frame,results:[],anonymous_count:2}:frame;}});
 assert.equal(result.returned_count,2);assert.equal(result.interruption,null);assert.equal(f.calls.navigate.length,0);assert.equal(result.timing.readiness_ms,500);
});
test('persistent anonymous cards stop only after bounded readiness wait',async()=>{
 const f=fixture([[row(1)]]);const read=f.config.read;
 const result=await collectOrdinarySearch({...f.config,waitMs:1000,read:async()=>({...await read(),results:[],anonymous_count:1})});
 assert.equal(result.stop_reason,'profile_identity_unavailable');assert.equal(result.timing.readiness_ms,1000);assert.equal(f.calls.navigate.length,0);
});
test('loading cards are not accepted merely because names already exist',async()=>{
 const f=fixture([[row(1)]]);const read=f.config.read;let reads=0;
 const result=await collectOrdinarySearch({...f.config,read:async()=>({...await read(),loading:++reads<3})});
 assert.equal(result.returned_count,1);assert.equal(result.timing.readiness_ms,500);
});

for(const nextEnabled of [true,false]) for(const limit of [1,20]) test(`mixed named/anonymous results remain partial (next=${nextEnabled}, limit=${limit})`,async()=>{
 const f=fixture([[row(1)],[row(2)]]);const read=f.config.read;
 const result=await collectOrdinarySearch({...f.config,limit,waitMs:500,read:async()=>{const frame=await read();return {...frame,anonymous_count:1,pagination:{...frame.pagination,nextEnabled}};}});
 assert.equal(result.returned_count,1);assert.equal(result.completeness,'partial');assert.equal(result.stop_reason,'profile_identity_unavailable');assert.equal(result.resume,null);assert.equal(result.interruption.code,'profile_identity_unavailable');assert.equal(f.calls.navigate.length,0);
});

test('role=list markup classifies obfuscated anonymous cards instead of reporting no render',async()=>{
 const vm=await import('node:vm');const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const card=(text,href)=>({textContent:text,querySelector:sel=>sel.includes('/in/')&&href?{href}:null});
 const named=card('One • 2nd Engineer','https://www.linkedin.com/in/one/?trk=public');
 const anonymous=card('LinkedIn Member Software Engineer at Capitec Cape Town');
 const unresolved=card('Untitled result');
 const list={querySelectorAll:sel=>sel==='[role="listitem"]'?[named,anonymous,unresolved]:[]};
 const root={innerText:'',querySelector:()=>null,querySelectorAll:sel=>sel==='[role="list"]'?[list]:[]};
 const document={querySelector:()=>root,querySelectorAll:()=>[],scrollingElement:{scrollTop:0,clientHeight:100,scrollHeight:100}};
 const result=vm.runInNewContext('('+inspectOrdinarySearchDOM.toString()+')()',{document,location:new URL(url),URL,innerHeight:100,getComputedStyle:()=>({overflowY:'visible'})});
 assert.equal(result.identity.cards,3);
 assert.equal(result.identity.identified,1);
 assert.equal(result.identity.visibility_limited,1);
 assert.equal(result.identity.unresolved,1);
 assert.equal(result.identity.source,'result_cards');
 assert.equal(result.diagnostics.matchedSelector,'[role="list"] [role="listitem"]');
 assert.deepEqual([...result.results].map(r=>r.profileId),['one']);
});
test('no cursor is offered when the last page has no readable continuation',async()=>{
 const f=fixture([[row(1),row(2)]]);const read=f.config.read;
 const r=await collectOrdinarySearch({...f.config,read:async()=>{const frame=await read();return {...frame,pagination:{nextExists:false,nextEnabled:false,nextInViewport:false,ambiguous:false,selectedPage:1}};}});
 assert.equal(r.stop_reason,'pagination_unavailable');assert.equal(r.resume,null);
 const g=fixture([[row(1)],[row(1)],[row(2)]]);const gr=await collectOrdinarySearch(g.config);
 assert.equal(gr.stop_reason,'no_new_people');assert.equal(gr.resume,null);
});
test('cursor is offered when the next page exists',async()=>{
 const f=fixture([[row(1)],[row(2)]]);const r=await collectOrdinarySearch({...f.config,maxPages:1});
 assert.equal(r.stop_reason,'page_limit');assert.equal(r.resume.page,2);assert.equal(r.resume.anonymous_policy,'stop');
});
test('anonymous page returns once the card signature settles instead of waiting the cap',async()=>{
 const f=fixture([[row(1)]]);const read=f.config.read;
 const result=await collectOrdinarySearch({...f.config,waitMs:15000,anonymousPolicy:'stop',read:async()=>{const frame=await read();return {...frame,anonymous_count:1};}});
 assert.equal(result.stop_reason,'profile_identity_unavailable');
 assert.ok(result.timing.readiness_ms<=1500,String(result.timing.readiness_ms));
 assert.deepEqual(result.results.map(r=>r.profileId),['1']);
});
test('empty pages still fail at the cap rather than settling early',async()=>{
 const f=fixture([[]]);const read=f.config.read;
 await assert.rejects(collectOrdinarySearch({...f.config,waitMs:500,read:async()=>{const frame=await read();return {...frame,noResults:false};}}),{code:'search_not_rendered'});
});
test('anonymous pages keep paginating by card signature, not named growth',async()=>{
 const f=fixture([[], [], [], []]);const read=f.config.read;
 const result=await collectOrdinarySearch({...f.config,maxPages:3,anonymousPolicy:'continue',read:async()=>{const frame=await read();return {...frame,noResults:false,anonymous_count:1,card_signature:'page-'+frame.pagination.selectedPage};}});
 assert.equal(result.stop_reason,'page_limit');
 assert.equal(result.pages_viewed,3);
 assert.equal(result.resume.page,4);
});
test('identical consecutive card signatures stop as repeated pages',async()=>{
 const f=fixture([[], [], []]);const read=f.config.read;
 const result=await collectOrdinarySearch({...f.config,maxPages:10,anonymousPolicy:'continue',read:async()=>{const frame=await read();return {...frame,noResults:false,anonymous_count:1,card_signature:'same'};}});
 assert.equal(result.stop_reason,'no_new_people');
 assert.equal(result.pages_viewed,2);
 assert.equal(result.resume,null);
});
test('anonymous state is classified per result card, not from whole-page text',async()=>{
 const vm=await import('node:vm');const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const named=n=>({href:`https://www.linkedin.com/in/${n}/?trk=public`,textContent:`${n} • 2nd Engineer`});
 const cards=[{textContent:named('one').textContent,querySelector:()=>({href:named('one').href})},
  {textContent:'LinkedIn Member',querySelector:()=>null},
  {textContent:named('two').textContent,querySelector:()=>({href:named('two').href})}];
 const root={innerText:'LinkedIn Member\n3 mutual connections including LinkedIn Member',querySelector:()=>null,querySelectorAll:selector=>selector==='li.reusable-search__result-container'?cards:[]};
 const document={querySelector:()=>root,querySelectorAll:()=>[],scrollingElement:{scrollTop:0,clientHeight:100,scrollHeight:100}};
 const result=vm.runInNewContext('('+inspectOrdinarySearchDOM.toString()+')()',{document,location:new URL(url),URL,innerHeight:100,getComputedStyle:()=>({overflowY:'visible'})});
 assert.equal(result.anonymous_count,1);
 assert.equal(result.identity.identified,2);assert.equal(result.identity.visibility_limited,1);assert.equal(result.identity.unresolved,0);assert.equal(result.identity.cards,3);assert.equal(result.identity.source,'result_cards');
 assert.deepEqual([...result.results].map(r=>r.profileId),['one','two']);
});

test('sibling result lists are merged so named cards are not dropped',async()=>{
 const vm=await import('node:vm');const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const named=id=>({textContent:`${id} • 2nd Teacher`,querySelector:sel=>sel==='a[href*="/in/"]'?{href:`https://www.linkedin.com/in/${id}/`}:null});
 const member=()=>({textContent:'LinkedIn Member\nTeacher',querySelector:()=>null});
 const parent={};
 const lists=[
  {parentElement:parent,querySelectorAll:sel=>sel==='[role="listitem"]'?[named('a'),named('b'),named('c')]:[]},
  {parentElement:parent,querySelectorAll:sel=>sel==='[role="listitem"]'?Array.from({length:7},member):[]}];
 const root={querySelector:()=>null,querySelectorAll:sel=>sel==='[role="list"]'?lists:[]};
 const document={querySelector:()=>root,querySelectorAll:()=>[],scrollingElement:{scrollTop:0,clientHeight:100,scrollHeight:100}};
 const result=vm.runInNewContext('('+inspectOrdinarySearchDOM.toString()+')()',{document,location:new URL(url),URL,innerHeight:100,getComputedStyle:()=>({overflowY:'visible'})});
 assert.equal(result.identity.identified,3);
 assert.equal(result.identity.visibility_limited,7);
 assert.equal(result.identity.cards,10);
 assert.deepEqual([...result.results].map(r=>r.profileId),['a','b','c']);
});

test('unresolved cards keep readable people and continue to the next page',async()=>{
 const f=fixture([[row(1),row(2)],[row(3)]]);const read=f.config.read;
 f.config.read=async()=>{const frame=await read();
  return frame.pagination.selectedPage===1
    ?{...frame,identity:{identified:frame.results.length,visibility_limited:0,unresolved:1,cards:frame.results.length+1}}
    :{...frame,identity:{identified:frame.results.length,visibility_limited:0,unresolved:0,cards:frame.results.length}};};
 const result=await collectOrdinarySearch({...f.config,waitMs:500});
 assert.deepEqual(result.results.map(r=>r.profileId),['1','2','3']);
 assert.equal(result.completeness,'partial');
 assert.equal(result.interruption,null);
 assert.equal(result.identity_summary.unresolved_cards,1);
 assert.equal(result.identity_summary.visibility_limited_cards,0);
 assert.equal(result.identity_summary.named_cards,3);
 assert.equal(f.calls.navigate.length,1);
});

test('a page with nothing readable and no next page reports unresolved',async()=>{
 const f=fixture([[row(1)]]);const read=f.config.read;
 f.config.read=async()=>({...(await read()),results:[],identity:{identified:0,visibility_limited:0,unresolved:1,cards:1},pagination:{nextExists:false,nextEnabled:false,selectedPage:1},noResults:false});
 const result=await collectOrdinarySearch({...f.config,waitMs:500});
 assert.equal(result.stop_reason,'profiles_unresolved');
 assert.equal(result.interruption.code,'profiles_unresolved');
 assert.equal(result.completeness,'partial');
 assert.equal(result.returned_count,0);
});

test('continue policy preserves named people and advances past anonymous cards',async()=>{
 const f=fixture([[row(1)],[row(2)],[row(3)]]);const read=f.config.read;
 const anonymousPage=(frame,page)=>page<3?{...frame,identity:{identified:frame.results.length,visibility_limited:1,unresolved:0,cards:frame.results.length+1},anonymous_count:1}:frame;
 const result=await collectOrdinarySearch({...f.config,waitMs:500,anonymousPolicy:'continue',read:async()=>{const frame=await read();const page=frame.pagination.selectedPage;return anonymousPage(frame,page);}});
 assert.deepEqual(result.results.map(r=>r.profileId),['1','2','3']);
 assert.equal(result.pages_viewed,3);
 assert.equal(result.completeness,'complete');
 assert.equal(result.stop_reason,'results_exhausted');
 assert.equal(f.calls.navigate.length,2);
 assert.equal(result.identity_summary.visibility_limited_cards,2);
 assert.equal(result.identity_summary.cross_page_dedupe,'profile_reference_or_url');
 assert.equal(result.resume,null);
});

test('continue policy cannot claim completeness at the last anonymous page',async()=>{
 const f=fixture([[row(1)],[row(2)]]);const read=f.config.read;
 const result=await collectOrdinarySearch({...f.config,waitMs:500,anonymousPolicy:'continue',read:async()=>{const frame=await read();
  return frame.pagination.selectedPage<2?{...frame,anonymous_count:1}:{...frame,anonymous_count:1,pagination:{...frame.pagination,nextEnabled:false}};}});
 assert.deepEqual(result.results.map(r=>r.profileId),['1','2']);
 assert.equal(result.stop_reason,'visibility_limited_pagination_end');
 assert.equal(result.completeness,'partial');
 assert.equal(result.resume,null);
});

test('cursor is policy-bound and resumes carry the same policy',async()=>{
 const previous={query_fingerprint:queryKey(url),page:1,results:[],anonymous_policy:'continue'};
 await assert.rejects(collectOrdinarySearch({searchUrl:url,limit:20,previous,anonymousPolicy:'stop',read:async()=>{throw Error('unexpected');},navigate:async()=>{},scroll:async()=>{}}),{code:'cursor_policy_mismatch'});
 const f=fixture([[row(1)],[row(2)]]);const result=await collectOrdinarySearch({...f.config,maxPages:1,anonymousPolicy:'continue'});
 assert.equal(result.resume.anonymous_policy,'continue');
});

 test('unresolved identities cannot disappear through scrolling and become complete',async()=>{
 const f=fixture([[row(1)]]);const read=f.config.read;let scrolled=false;
 const result=await collectOrdinarySearch({...f.config,waitMs:500,
 scroll:async()=>{scrolled=true;},
 read:async()=>({...await read(),anonymous_count:scrolled?0:1,
 results:scrolled?[row(2)]:[row(1)],
 scroll:{top:scrolled?100:0,height:100,total:200}})});
 assert.equal(scrolled,false);
 assert.deepEqual(result.results.map(r=>r.profileId),['1']);
 assert.equal(result.completeness,'partial');
 assert.equal(result.stop_reason,'profile_identity_unavailable');
 assert.equal(result.resume,null);
 });

test('search card preserves public Open to Work evidence without inferring it from job text',async()=>{
 const vm=await import('node:vm');const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const card=(id,label)=>({textContent:'Example • 2nd Teacher looking for a job',innerText:'Example\n2nd\nTeacher looking for a job',querySelector:s=>s.includes('/in/')?{href:`https://www.linkedin.com/in/${id}/`}:null,querySelectorAll:()=>label?[{getAttribute:k=>k==='alt'?label:null}]:[]});
 const cards=[card('public','#OpenToWork'),card('no-badge','')];
 const root={innerText:'',querySelector:()=>null,querySelectorAll:s=>s==='li.reusable-search__result-container'?cards:[]};
 const document={querySelector:()=>root,querySelectorAll:()=>[],scrollingElement:{scrollTop:0,clientHeight:100,scrollHeight:100}};
 const result=vm.runInNewContext('('+inspectOrdinarySearchDOM.toString()+')()',{document,location:new URL(url),URL,innerHeight:100,getComputedStyle:()=>({overflowY:'visible'})});
 assert.equal(result.results[0].openToWork.status,'publicly_visible');assert.equal(result.results[0].openToWork.evidence,'#OpenToWork');
 assert.equal(result.results[1].openToWork.status,'not_observed');assert.ok(result.results[0].openToWork.observed_at);
 const f=fixture([[{...row(1),openToWork:result.results[0].openToWork}],[row(2)]]);
 const first=await collectOrdinarySearch({...f.config,maxPages:1});
 const resumed=await collectOrdinarySearch({...f.config,previous:first.resume});
 assert.equal(resumed.results[0].openToWork.status,'publicly_visible');
});

test('stalled scroll can advance to explicit next page while retaining incomplete coverage',async()=>{
 const f=fixture([[row(1)],[row(2)]]);const read=f.config.read;
 const r=await collectOrdinarySearch({...f.config,read:async()=>{const x=await read();return {...x,scroll:x.pagination.selectedPage===1?{top:0,height:100,total:200}:x.scroll};}});
 assert.equal(r.returned_count,2);assert.equal(r.pages_viewed,2);
 assert.equal(r.completeness,'partial');assert.equal(r.observation_warnings[0].page,1);
 assert.equal(r.observation_warnings[0].code,'page_not_fully_observed');
});

test('anonymous reference participates in coverage, survives resume, and joins a later named card',async()=>{
 const reference='ACoFixture_123';
 const f=fixture([[],[{...row('fixture'),component_keys:['SearchResultssnippet_'+reference]}]]);
 const read=f.config.read;
 f.config.read=async()=>{
  const frame=await read();
  if(new URL(frame.url).searchParams.get('page')==='1'){
   frame.noResults=false;
   frame.identity={identified:0,visibility_limited:1,unresolved:0,cards:1};
   frame.unresolved_references=[{component_keys:['SearchResultssnippet_'+reference],rawLines:['LinkedIn Member','Teacher'],rawName:'LinkedIn Member'}];
  }
  return frame;
 };
 const first=await collectOrdinarySearch({...f.config,maxPages:1});
 assert.equal(first.results.length,1);
 assert.equal(first.results[0].profile_reference,reference);
 assert.equal(first.results[0].identity_status,'unresolved');
 assert.equal(first.stop_reason,'page_limit');
 assert.equal(first.resume.unresolved_references.length,1);
 const second=await collectOrdinarySearch({...f.config,previous:first.resume});
 assert.equal(second.results.length,1);
 assert.equal(second.results[0].profileUrl,url.replace(/search\/results\/people\/.*$/,'in/fixture/'));
 assert.equal(second.results[0].identity_status,'named');
 assert.equal(second.new_count,0);
});

test('conflicting anonymous card references never become identified candidates',async()=>{
 const f=fixture([[]]);
 const read=f.config.read;
 f.config.read=async()=>({...await read(),noResults:false,identity:{identified:0,visibility_limited:1,unresolved:0,cards:1},unresolved_references:[{component_keys:['SearchResultssnippet_ACoOne','SearchResultssnippet_ACoTwo']}]});
 const result=await collectOrdinarySearch(f.config);
 assert.equal(result.results.length,0);
 assert.equal(result.unresolved_references.length,0);
 assert.equal(result.stop_reason,'profile_identity_unavailable');
});

test('DOM extraction retains the actual snippet reference from an anonymous card',async()=>{
 const vm=await import('node:vm');
 const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const reference='ACoFixture_123';
 const node={getAttribute:()=>`SearchResultssnippet_${reference}`};
 const card={textContent:'LinkedIn Member Teacher',innerText:'LinkedIn Member\nTeacher',getAttribute:()=>null,querySelector:()=>null,querySelectorAll:selector=>selector==='[componentkey]'?[node]:[]};
 const list={querySelectorAll:()=>[card]};
 const root={querySelector:()=>null,querySelectorAll:selector=>selector==='[role="list"]'?[list]:[]};
 const document={querySelector:()=>root,querySelectorAll:()=>[],scrollingElement:{scrollTop:0,clientHeight:100,scrollHeight:100}};
 const frame=vm.runInNewContext(`(${inspectOrdinarySearchDOM.toString()})()`,{document,location:new URL(url),URL,innerHeight:100,getComputedStyle:()=>({overflowY:'visible'})});
 assert.ok(frame.unresolved_references[0].component_keys.includes(`SearchResultssnippet_${reference}`));
 assert.equal(frame.unresolved_references[0].rawLines[1],'Teacher');
});


test('search-marked lists merge across parents without collecting recommendation or mutual links',async()=>{
 const vm=await import('node:vm');const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const card=(id,named=true,marked=true)=>({
  textContent:named?id+' Teacher':'LinkedIn Member Teacher',
  querySelector:sel=>sel==='a[href*="/in/"]'&&named?{href:'https://www.linkedin.com/in/'+id+'/'}:null,
  querySelectorAll:sel=>sel==='[componentkey]'&&marked?[{getAttribute:()=> 'SearchResultssnippet_ACo'+id}]:[],
 });
 const named=['a','b','c'].map(id=>card(id));
 const anonymous=Array.from({length:7},(_,i)=>card('anon'+i,false));
 const unknown=card('unknown',false,false);
 const lists=[named,[...anonymous,unknown],Array.from({length:20},(_,i)=>card('recommendation'+i,true,false))]
  .map(items=>({parentElement:{},querySelectorAll:()=>items}));
 const root={querySelector:()=>null,querySelectorAll:sel=>sel==='[role="list"]'?lists:[]};
 const document={querySelector:()=>root,querySelectorAll:()=>[],scrollingElement:{scrollTop:0,clientHeight:100,scrollHeight:100}};
 const result=vm.runInNewContext('('+inspectOrdinarySearchDOM.toString()+')()',{document,location:new URL(url),URL,innerHeight:100,getComputedStyle:()=>({overflowY:"visible"})});
 assert.equal(result.identity.identified,3);
 assert.equal(result.identity.visibility_limited,8);
 assert.equal(result.identity.cards,11);
 assert.deepEqual([...result.results].map(r=>r.profileId),['a','b','c']);
 assert.equal(result.unresolved_references.length,8);
});

test('bottom without pagination waits for a delayed Next before advancing',async()=>{
 const f=fixture([[row(1)],[row(2)]]);
 const read=f.config.read;
 const result=await collectOrdinarySearch({...f.config, read:async()=>{
  const frame=await read();
  if(f.calls.read<=2)frame.pagination={nextExists:false,nextEnabled:false};
  return frame;
 }});
 assert.equal(result.returned_count,2);
 assert.equal(f.calls.navigate.length,1);
});
test('delayed pagination never advances after verification',async()=>{
 const f=fixture([[row(1)],[row(2)]]);const read=f.config.read;
 const result=await collectOrdinarySearch({...f.config,read:async()=>({...await read(),verification:f.calls.read>1,pagination:{nextExists:false}})});
 assert.equal(result.stop_reason,'verification_required');
 assert.equal(f.calls.navigate.length,0);
});
test('nested results use one container for reading and scrolling and accept localized Next',async()=>{
 const {runInNewContext}=await import('node:vm');
 const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const body={scrollTop:0,clientHeight:900,scrollHeight:900};
 const list={parentElement:body,scrollTop:0,clientHeight:400,scrollHeight:1400};
 const link={href:'https://www.linkedin.com/in/one/',textContent:'Test Person'};
 const card={parentElement:list,textContent:link.textContent,querySelector:()=>link};
 const root={querySelector:()=>null,querySelectorAll:s=>s==='li.reusable-search__result-container'?[card]:[]};
 const next={getClientRects:()=>[{}],getBoundingClientRect:()=>({top:1000,bottom:1010}),getAttribute:k=>k==='aria-label'?'前往下一页':null};
 const ctx={document:{querySelector:()=>root,querySelectorAll:s=>s.startsWith('button,')?[next]:[],scrollingElement:body},location:new URL(url),URL,innerHeight:900,getComputedStyle:()=>({overflowY:'auto'})};
 const run=mode=>runInNewContext('('+inspectOrdinarySearchDOM.toString()+')('+JSON.stringify(mode)+')',ctx);
 const frame=run('inspect');assert.equal(frame.scroll.total,1400);assert.equal(frame.pagination.nextEnabled,true);
 run('scroll');assert.equal(list.scrollTop,500);assert.equal(body.scrollTop,0);
});

test('rendered search main wins over hidden duplicate and records geometry without names',async()=>{
 const {runInNewContext}=await import('node:vm');
 const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const body={scrollTop:0,clientHeight:750,scrollHeight:750};
 function main(id,shown){
  const link={href:'https://www.linkedin.com/in/'+id+'/',textContent:'Private Name'};
  const card={textContent:'Private Name',innerText:'Private Name',getClientRects:()=>shown?[{}]:[],querySelector:()=>link};
  const root={...body,tagName:'MAIN',parentElement:body,getClientRects:card.getClientRects,querySelector:()=>null,querySelectorAll:s=>s==='li.reusable-search__result-container'?[card]:[]};
  card.parentElement=root;return root;
 }
 const hidden=main('old',false),live=main('new',true);
 const document={visibilityState:'hidden',querySelector:()=>hidden,querySelectorAll:s=>s==='main'?[hidden,live]:[],scrollingElement:body};
 const frame=runInNewContext('('+inspectOrdinarySearchDOM.toString()+')()',{document,location:new URL(url),URL,innerHeight:750,getComputedStyle:()=>({overflowY:'auto'})});
 assert.equal(frame.results[0].profileId,'new');
 assert.equal(frame.diagnostics.layout.rendered_cards,1);
 assert.equal(frame.diagnostics.layout.mains,2);
 assert.doesNotMatch(JSON.stringify(frame.diagnostics.layout),/Private Name/);
});
test('wait for hidden result shell before counting stale cards',async()=>{
 const f=fixture([[row(1)],[row(2)]]);const read=f.config.read;
 const result=await collectOrdinarySearch({...f.config,read:async()=>{
  const frame=await read();
  if(f.calls.read<=2)return {...frame,results:[row(99)],diagnostics:{layout:{cards:1,rendered_cards:0}}};
  return frame;
 }});
 assert.deepEqual(result.results.map(x=>x.profileId),['1','2']);
});
test('hidden cards after scrolling cannot cause a false last page',async()=>{
 const f=fixture([[row(1)],[row(2)]]);const read=f.config.read;let probes=0;
 const r=await collectOrdinarySearch({...f.config,waitMs:500,inspectTab:async()=>{probes++;return 'active'},read:async()=>{
  const frame=await read();
  if(f.calls.read===1)return {...frame,scroll:{top:0,height:100,total:300}};
  return {...frame,results:[row(99)],pagination:{nextExists:true,nextEnabled:false},diagnostics:{layout:{cards:1,rendered_cards:0}}};
 }});
 assert.equal(probes,1);assert.equal(r.stop_reason,'search_cards_not_rendered');
 assert.equal(r.completeness,'partial');assert.deepEqual(r.results.map(x=>x.profileId),['1']);
 assert.equal(r.timing.layout_by_page[1].tab_state,'active');
});
test('restriction takes priority over tab inspection',async()=>{
 const f=fixture([[row(1)]],{blocked:true});let inspected=false;
 await assert.rejects(collectOrdinarySearch({...f.config,inspectTab:async()=>{inspected=true}}),/search_restricted/);
 assert.equal(inspected,false);
});
for(const delayed of [true,false])test('background second page '+(delayed?'renders after delay':'never renders'),async()=>{
 const f=fixture([[row(1)],[row(2)]]),read=f.config.read;
 const r=await collectOrdinarySearch({...f.config,waitMs:750,read:async()=>{
  const frame=await read();
  const hidden=f.calls.read>1&&(!delayed||f.calls.read<4);
  return {...frame,results:hidden?[row(99)]:frame.results,diagnostics:{layout:{
   visibility:'hidden',cards:1,rendered_cards:hidden?0:1
  }}};
 }});
 assert.equal(f.calls.navigate.length,1);
 assert.deepEqual(r.results.map(x=>x.profileId),delayed?['1','2']:['1']);
 assert.equal(r.completeness,delayed?'complete':'partial');
 assert.equal(r.stop_reason,delayed?'results_exhausted':'search_cards_not_rendered');
 assert.equal(r.resume,null);
});
test('hidden main without cards cannot confirm empty or supply stale fallback links',async()=>{
 for(const stale of [true,false]){
  const f=fixture([[row(1)]]),read=f.config.read;
  const result=await collectOrdinarySearch({...f.config,read:async()=>{
   const frame=await read();
   return f.calls.read===1?{...frame,results:stale?[row(99)]:[],noResults:!stale,
    diagnostics:{layout:{hidden_main:true,cards:0,rendered_cards:0}}}:frame;
  }});
  assert.deepEqual(result.results.map(x=>x.profileId),['1']);
 }
});
test('stable background paragraphs only yield partial data without navigation or cursor',async()=>{
 const f=fixture([[row(1)],[row(2)]]),read=f.config.read;
 const r=await collectOrdinarySearch({...f.config,waitMs:1250,read:async()=>({
  ...await read(),results:[{...row(1),card_source:'background_dom',rawLines:['Person • 2nd','Engineer','London']}],
  diagnostics:{layout:{hidden_main:true,cards:1,rendered_cards:0}}
 })});
 assert.equal(r.results.length,1);assert.equal(r.completeness,'partial');
 assert.equal(r.stop_reason,'background_dom_only');assert.equal(r.resume,null);
 assert.equal(f.calls.navigate.length,0);assert.equal(r.scroll_rounds,0);
});
test('an unstable hidden card cannot be salvaged',async()=>{
 const f=fixture([[row(1)]]),read=f.config.read;
 await assert.rejects(collectOrdinarySearch({...f.config,waitMs:1250,read:async()=>({
  ...await read(),results:[{...row(1),card_source:'background_dom',rawLines:['Person • 2nd','Role '+f.calls.read,'London']}],
  diagnostics:{layout:{hidden_main:true,cards:1,rendered_cards:0}}
 })}),{code:'search_cards_not_rendered'});
});
test('hidden search diagnostics distinguish structural failures without logging card content',async()=>{
 const {runInNewContext}=await import('node:vm');
 const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const body={scrollTop:0,clientHeight:750,scrollHeight:750};
 const link={href:'https://www.linkedin.com/in/private-id/'};
 const nodes=['Private Name • 2nd','Private Role','London'].map((textContent,i)=>({textContent,closest:()=>null,querySelector:s=>i===0&&s.startsWith('a[')?link:null}));
 const links=[link];
 const card={textContent:'Private Name',innerText:'Private Name',getClientRects:()=>[],querySelector:()=>link,
  getAttribute:()=> 'SearchResultssnippet_ACoXYZ',querySelectorAll:s=>s==='p'?nodes:s.startsWith('a[')?links:[]};
 const root={...body,tagName:'MAIN',getClientRects:()=>[],querySelector:()=>null,querySelectorAll:s=>s==='li.reusable-search__result-container'?[card]:[]};
 const document={visibilityState:'hidden',querySelector:()=>root,querySelectorAll:s=>s==='main'?[root]:[],scrollingElement:body};
 const probe=()=>runInNewContext('('+inspectOrdinarySearchDOM.toString()+')()',{document,location:new URL(url),URL,innerHeight:750,getComputedStyle:()=>({display:'none'})}).diagnostics.layout.structure;
 assert.equal(probe().outcomes.accepted,1);
 const original=nodes[0];
 nodes[0]={...original,querySelector:()=>null,closest:s=>s.startsWith('a[')?link:null};
 assert.equal(probe().header_links.wrapper,1);
 nodes[0].closest=()=>null;
 assert.equal(probe().outcomes.header_link_missing,1);
 const outer={href:link.href,contains:()=>true};
 const group={contains:n=>nodes.slice(0,3).includes(n),querySelectorAll:()=>nodes.slice(0,3)};
 nodes[0].parentElement=group;
 nodes[0].closest=s=>s.startsWith('a[')?outer:null;
 card.contains=n=>n===group;
 links[0]=outer;
 nodes.push({textContent:'2 mutual connections',contains:()=>false});
 assert.equal(probe().header_links.whole_card,1);
 nodes[0].textContent='测试姓名 • 2 度';
 assert.equal(probe().outcomes.accepted,1);
 nodes[0].textContent='测试姓名 • 2 度附加文字';
 assert.equal(probe().outcomes.header_format,1);
 nodes[0].textContent='Private Name • 2nd';
 nodes[3].textContent='unrelated paragraph';
 assert.equal(probe().outcomes.header_link_missing,1);
 nodes[3].textContent='2 mutual connections';
 links.push({href:'https://www.linkedin.com/in/unrelated/'});
 assert.equal(probe().outcomes.header_link_missing,1);
 links.pop();links[0]=link;nodes.pop();
 nodes[0]=original;
 const second={href:'https://www.linkedin.com/in/other/'};
 links.push(second);
 assert.equal(probe().outcomes.profile_link_mismatch,1);
 nodes.push({textContent:'Another Person and 2 mutual connections',contains:el=>el===second});
 assert.equal(probe().outcomes.accepted,1);
 nodes.push({textContent:'Current: Project Manager',contains:()=>false});
 assert.equal(probe().by_shape['5:accepted'],1);
 nodes[4].textContent='Past: Analyst';
 assert.equal(probe().by_shape['5:accepted'],1);
 nodes[4].textContent='Unknown private field';
 assert.equal(probe().by_shape['5:paragraph_count'],1);
 const block={contains:n=>nodes.slice(0,3).includes(n),querySelectorAll:()=>nodes.slice(0,3)};
 nodes[0].parentElement=block;
 card.contains=n=>n===block;
 assert.equal(probe().by_shape['5:accepted'],1);
 assert.equal(probe().tail_shapes['separate:mutual:text'],1);
 assert.doesNotMatch(JSON.stringify(probe()),/private|other\/|London/i);
 nodes[4].textContent='Current: Other';
 nodes[4].querySelector=()=>second;
 assert.equal(probe().by_shape['5:paragraph_count'],1);
 nodes.pop();
 nodes[3].textContent='Unrelated person';
 assert.equal(probe().outcomes.paragraph_count,1);
 delete nodes[0].parentElement;
 nodes.pop();links.pop();
 nodes[0].querySelectorAll=()=>[{textContent:''}];
 assert.equal(probe().outcomes.accepted,1);
 nodes[0].querySelectorAll=()=>[{textContent:'conflicting text'}];
 assert.equal(probe().outcomes.mixed_content,1);
 delete nodes[0].querySelectorAll;
 nodes[0].textContent='Private Name';
 assert.equal(probe().outcomes.header_format,1);
 nodes.push(nodes[1]);
 const report=probe();
 assert.equal(report.outcomes.paragraph_count,1);
 assert.equal(report.paragraph_counts[4],1);
 assert.doesNotMatch(JSON.stringify(report),/private|London|ACoXYZ/i);
});
test('mixed hidden page keeps stable cards, accounts for rejects and never follows a hidden next button',async()=>{
 const f=fixture([[row(1)],[row(2)]]),read=f.config.read;
 const r=await collectOrdinarySearch({...f.config,waitMs:1250,read:async()=>({
  ...await read(),results:[row(8),{...row(1),card_source:'background_dom',rawLines:['Person • 2nd','Engineer','London']},row(9)],
  identity:{identified:3,cards:3},diagnostics:{layout:{hidden_main:true,cards:3,rendered_cards:0,hidden_next:1}}
 })});
 assert.deepEqual(r.results.map(x=>x.profileId),['1']);
 assert.equal(r.page_observations[0].unresolved_cards,2);
 assert.equal(r.page_observations[0].cards_inspected,3);
 assert.equal(r.page_observations[0].next_exists,null);
 assert.equal(r.completeness,'partial');assert.equal(r.stop_reason,'background_dom_only');
 assert.equal(r.resume,null);assert.equal(f.calls.navigate.length,0);assert.equal(r.scroll_rounds,0);
});
function backgroundFixture(pages){
 const f=fixture(pages),read=f.config.read;
 f.config.read=async()=>{
  const frame=await read();
  return {...frame,results:frame.results.map(r=>({...r,card_source:'background_dom',rawLines:[r.rawName,'Role','London']})),
    diagnostics:{layout:{ready:'complete',hidden_main:true,cards:frame.results.length,rendered_cards:0,
      numbered_next:frame.pagination.nextEnabled,structure:{gate:'accepted'}}}};
 };
 return f;
}
test('verified hidden pager advances once, preserves partial coverage and exits early at limit',async()=>{
 const f=backgroundFixture([[row(1)],[row(2)]]);
 const r=await collectOrdinarySearch({...f.config,limit:2,maxPages:2});
 assert.equal(f.calls.navigate.length,1);
 assert.deepEqual(r.results.map(x=>x.profileId),['1','2']);
 assert.equal(r.completeness,'partial');
 assert.equal(r.timing.total_ms,4000);
 assert.equal(r.scroll_rounds,0);
});
test('background repeated IDs stop without another navigation',async()=>{
 const f=backgroundFixture([[row(1)],[row(1)],[row(3)]]);
 const r=await collectOrdinarySearch(f.config);
 assert.equal(f.calls.navigate.length,1);
 assert.equal(r.stop_reason,'no_new_people');
 assert.equal(r.results.length,1);
});
test('background page budget stops before navigation',async()=>{
 const f=backgroundFixture([[row(1)],[row(2)]]);
 const r=await collectOrdinarySearch({...f.config,maxPages:1});
 assert.equal(f.calls.navigate.length,0);assert.equal(r.stop_reason,'page_limit');
});
test('incomplete first batch waits for late rows despite stable initial fields',async()=>{
 const f=backgroundFixture([[row(1)]]),read=f.config.read;
 const r=await collectOrdinarySearch({...f.config,limit:2,read:async()=>{
  const frame=await read();
  if(f.config.clock()>=3500){
   frame.results.push({...frame.results[0],...row(2)});
   frame.diagnostics.layout.cards=2;
  }
  return frame;
 }});
 assert.equal(r.results.length,2);assert.equal(r.timing.total_ms,5500);
});
test('shared reference cannot overwrite a different named profile',async()=>{
 const f=fixture([[{...row(1),profile_reference:'same'}],[{...row(2),profile_reference:'same'}]]);
 const r=await collectOrdinarySearch(f.config);
 assert.equal(r.stop_reason,'profile_reference_conflict');
 assert.equal(r.completeness,'partial');
 assert.deepEqual(r.results.map(x=>x.profileId),['1']);
 assert.equal(r.resume,null);
});

test('background numeric pager needs one selected page and an enabled unambiguous successor',async()=>{
 const {runInNewContext}=await import('node:vm');
 const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const button=(textContent,attrs={})=>({textContent,getAttribute:key=>attrs[key]??null,closest:()=>null,getClientRects:()=>[]});
 const current=button('第 1 页',{'aria-pressed':'true'});
 const successor=button('2',{'aria-label':'转到第 2 页'});
 const buttons=[current,successor,button('3')];
 const root={tagName:'MAIN',getClientRects:()=>[],contains:()=>true,querySelector:()=>null,querySelectorAll:()=>[]};
 const nav={contains:n=>buttons.includes(n),closest:selector=>selector.startsWith('nav')?nav:null,matches:()=>true,parentElement:root,querySelector:()=>null,querySelectorAll:()=>buttons};
 for(const control of buttons)control.parentElement=nav;
 const document={querySelector:()=>root,querySelectorAll:s=>s==='main'?[root]:s.startsWith('button,')?buttons:[],scrollingElement:{}};
 const layout=()=>runInNewContext('('+inspectOrdinarySearchDOM.toString()+')()',{document,location:new URL(url),URL,innerHeight:750,getComputedStyle:()=>({display:'none'})}).diagnostics.layout;
 const probe=()=>layout().numbered_next;
 assert.equal(layout().ordinal_summary.adjacent_in_pager,1);
 assert.equal(layout().ordinal_summary.marked_current,1);
 assert.equal(probe(),true);
 successor.disabled=true;assert.equal(probe(),false);successor.disabled=false;
 buttons.push(button('2'));assert.equal(probe(),false);buttons.pop();
 successor.textContent='4';assert.equal(probe(),false);successor.textContent='2';
 nav.matches=()=>false;assert.equal(probe(),false);nav.matches=()=>true;
 current.getAttribute=()=>null;current.disabled=true;assert.equal(probe(),false);
 assert.equal(layout().ordinal_summary.disabled_current,1);
 assert.equal(layout().ordinal_summary.marked_current,0);
 assert.equal(layout().ordinal_summary.adjacent_groups,1);
});

test('background tab with rendered results accepts a verified numeric pager only',async()=>{
 const {runInNewContext}=await import('node:vm');
 const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const visible=()=>[{}];
 const root={tagName:'MAIN',getClientRects:visible,contains:()=>true,querySelector:()=>null,querySelectorAll:()=>[],scrollHeight:100,clientHeight:100};
 const nav={parentElement:root,closest:()=>nav,matches:()=>true,contains:n=>buttons.includes(n),querySelector:()=>null,querySelectorAll:()=>buttons};
 const buttons=['1','2','3'].map((textContent,i)=>({textContent,parentElement:nav,getClientRects:visible,
  closest:s=>s.startsWith('nav')?nav:null,getAttribute:key=>key==='aria-pressed'&&i===0?'true':null}));
 const document={visibilityState:'hidden',querySelector:()=>root,querySelectorAll:s=>s==='main'?[root]:s.startsWith('button,')?buttons:[],scrollingElement:{}};
 const read=()=>runInNewContext('('+inspectOrdinarySearchDOM.toString()+')()',{document,location:new URL(url),URL,innerHeight:750,getComputedStyle:()=>({display:'block'})});
 assert.equal(read().pagination.nextEnabled,true);
 assert.equal(read().diagnostics.layout.ordinal_summary.groups[0].ordered,true);
 buttons[1].getClientRects=()=>[];assert.equal(read().pagination.nextEnabled,false);
 buttons[1].getClientRects=visible;buttons[0].getAttribute=()=>null;
 assert.equal(read().pagination.nextEnabled,false);
});

test('non-nav page strip with aria-current=true requires sequential labeled controls',async()=>{
 const {runInNewContext}=await import('node:vm');
 const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 for(const hidden of [true,false]){
  const getClientRects=()=>hidden?[]:[{}];
  const root={tagName:'MAIN',getClientRects,contains:()=>true,querySelector:()=>null,querySelectorAll:()=>[],scrollHeight:100,clientHeight:100};
  const group={parentElement:root,closest:()=>null,matches:()=>false,contains:n=>buttons.includes(n),querySelector:()=>null,querySelectorAll:()=>buttons};
  const buttons=Array.from({length:10},(_,i)=>({textContent:String(i+1),parentElement:group,getClientRects,
   closest:()=>null,label:'第 '+(i+1)+' 页',active:i===0,
   getAttribute(key){return key==='aria-label'?this.label:key==='aria-current'&&this.active?'true':null;}}));
  const controls=[...buttons];
  const document={visibilityState:'hidden',querySelector:()=>root,querySelectorAll:s=>s==='main'?[root]:s.startsWith('button,')?controls:[],scrollingElement:{}};
  const read=(n=1)=>runInNewContext('('+inspectOrdinarySearchDOM.toString()+')()',{document,location:new URL(pageURL(url,n)),URL,innerHeight:750,getComputedStyle:()=>({display:hidden?'none':'block'})});
  const canAdvance=n=>read(n).diagnostics.layout.numbered_next;
  if(hidden){
   const original=group.closest;
   group.closest=()=>group;
   assert.equal(read().diagnostics.layout.verified_page_strips,1);
   buttons[1].label='Rating';
   assert.equal(read().diagnostics.layout.verified_page_strips,0);
   buttons[1].label='第 2 页';
   group.closest=original;
  }
  assert.equal(canAdvance(1),true);assert.equal(read().pagination.selectedPage,1);
  assert.equal(read().pagination.nextEnabled,!hidden);
  if(hidden){
   const arrow={textContent:'Next',getClientRects,closest:()=>null,getAttribute:()=>null,parentElement:root};
   controls.push(arrow);
   assert.equal(read().diagnostics.layout.verified_page_strips,1);
   assert.equal(canAdvance(1),true,'separate Next does not veto verified page 2');
   arrow.disabled=true;assert.equal(canAdvance(1),false);arrow.disabled=false;
   buttons[1].disabled=true;assert.equal(canAdvance(1),false);buttons[1].disabled=false;
   controls.push({...arrow});assert.equal(canAdvance(1),false);
   controls.splice(buttons.length);
  }
  assert.equal(canAdvance(2),false);
  buttons[1].active=true;assert.equal(canAdvance(1),false);
  buttons[0].active=false;assert.equal(canAdvance(2),true);
  buttons[2].disabled=true;assert.equal(canAdvance(2),false);buttons[2].disabled=false;
  buttons[2].label='Page 9';assert.equal(canAdvance(2),false);buttons[2].label='Page 3';
  buttons[4].label='Rating';assert.equal(canAdvance(2),false);buttons[4].label='Page 5';
  buttons[1].closest=s=>s.includes('carousel')?group:null;assert.equal(canAdvance(2),false);
 }
});

// Reconstruct the 2.1.85 Windows counts, not the unavailable original DOM.
async function hiddenMixed({anonymous=false,duplicate=false,busy=false}={}){
 const {runInNewContext}=await import('node:vm');
 const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const body={scrollTop:0,clientHeight:0,scrollHeight:0};
 const cards=Array.from({length:10},(_,i)=>{
  const id=duplicate&&i===4?1:i;
  const link=[1,4,8].includes(i)?{href:row(id).profileUrl}:null;
  const textContent=link?'Name '+i+' • 2nd':anonymous&&i===0?'LinkedIn Member':'Pending';
  const fields=[textContent,'Role '+i,'City '+i].map((textContent,j)=>({textContent,closest:()=>null,querySelector:s=>j===0&&s.startsWith('a[')?link:null}));
  return {textContent,innerText:textContent,getClientRects:()=>[],getAttribute:()=> 'SearchResultssnippet_ACoXYZ'+i,
   querySelector:s=>s.startsWith('a[')?link:null,querySelectorAll:s=>s==='p'?fields:s.startsWith('a[')&&link?[link]:[]};
 });
 const list={querySelectorAll:()=>cards};
 const root={...body,tagName:'MAIN',getAttribute:k=>k==='aria-busy'?String(busy):null,getClientRects:()=>[],querySelector:()=>null,querySelectorAll:s=>s==='[role="list"]'?[list]:[]};
 const document={readyState:'complete',visibilityState:'hidden',querySelector:()=>root,querySelectorAll:s=>s==='main'?[root]:[],scrollingElement:body};
 return structuredClone(runInNewContext('('+inspectOrdinarySearchDOM.toString()+')()',{document,location:new URL(url),URL,innerHeight:750,getComputedStyle:()=>({display:'none'})}));
}
test('hidden 10 cards, 3 links: bind by card and stop early with partial evidence',async()=>{
 const frame=await hiddenMixed(),f=fixture([]);
 const r=await collectOrdinarySearch({...f.config,limit:3,read:async()=>frame});
 assert.deepEqual(r.results.map(x=>[x.profileId,...x.rawLines]),[1,4,8].map(i=>[String(i),'Name '+i+' • 2nd','Role '+i,'City '+i]));
 assert.equal(r.identity_summary.unresolved_cards,7);
 assert.equal(r.completeness,'partial');assert.equal(r.resume,null);assert.equal(r.timing.readiness_ms,2000);
 assert.equal(f.calls.navigate.length,0);
});
test('hidden anonymous stop never turns into page advance or an anonymous profile',async()=>{
 const frame=await hiddenMixed({anonymous:true}),f=fixture([]);
 const r=await collectOrdinarySearch({...f.config,limit:3,read:async()=>frame});
 assert.equal(r.stop_reason,'profile_identity_unavailable');assert.equal(r.identity_summary.visibility_limited_cards,1);
 assert.equal(r.resume,null);assert.equal(f.calls.navigate.length,0);assert.equal(r.results.length,3);
});
test('duplicate link cannot shift later hidden card evidence',async()=>{
 const frame=await hiddenMixed({duplicate:true});
 assert.deepEqual(frame.results.map(x=>x.rawLines[1]),['Role 1','Role 8']);
});
test('mixed hidden cards wait through loading and restart stability on content changes',async()=>{
 const frame=await hiddenMixed(),f=fixture([]);
 const r=await collectOrdinarySearch({...f.config,limit:3,read:async()=>{
  const next=structuredClone(frame);
  next.loading=f.config.clock()<3000;
  if(f.config.clock()<4500)next.results[1].rawLines[1]='Temporary';
  return next;
 }});
 assert.equal(r.timing.readiness_ms,6500);assert.equal(r.results[1].rawLines[1],'Role 4');
});
test('mixed hidden cards cannot override an identity or platform gate',async()=>{
 const frame=await hiddenMixed();
 for(const [override,code] of [[{verification:true},'verification_required'],[{login:true},'not_logged_in'],[{blocked:true},'search_restricted'],[{url:url.replace('engineer','changed')},'query_changed']]){
  await assert.rejects(collectOrdinarySearch({...fixture([]).config,limit:3,read:async()=>({...frame,...override})}),{code});
 }
});

test('loading on main itself blocks early hidden extraction until cleared',async()=>{
 const busy=await hiddenMixed({busy:true}),ready=await hiddenMixed(),f=fixture([]);
 assert.equal(busy.loading,true);assert.equal(ready.loading,false);
 const r=await collectOrdinarySearch({...f.config,limit:3,read:async()=>f.config.clock()<3000?busy:ready});
 assert.equal(r.timing.readiness_ms,5000);
});
test('stable background local partial needs explicit continue and all cards accounted for',async()=>{
 for(const [anonymousPolicy,unresolved] of [['continue',0],['stop',0],['continue',1]]){
  const f=fixture([[row(1)]]),read=f.config.read;
  const r=await collectOrdinarySearch({...f.config,anonymousPolicy,maxPages:1,read:async()=>({
   ...await read(),results:[{...row(1),card_source:'background_dom',rawLines:['Fixture','Teacher']}],
   identity:{visibility_limited:7-unresolved,unresolved,cards:8},
   diagnostics:{layout:{hidden_main:true,cards:8,ready:'complete',rendered_cards:0}}
  })});
  assert.equal(r.completeness,'partial');
  if(anonymousPolicy==='continue'&&!unresolved){
    assert.equal(r.interruption,null);assert.equal(r.stop_reason,'background_dom_only');
    assert.ok(r.timing.total_ms<4000);
  }else assert.ok(r.interruption);
 }
});
test('stable hidden mixed then anonymous pages use verified pager only',async()=>{
 for(const mode of ['normal','unresolved','repeat','login','delayed','flat_header']){
  const f=fixture([[row(1)],[row(2)],[row(3)]]),read=f.config.read;
  let rounds=0;
  const r=await collectOrdinarySearch({...f.config,maxPages:3,limit:30,anonymousPolicy:'continue',read:async()=>{
   const frame=await read(),p=frame.pagination.selectedPage;
   if(!rounds++)return {...frame,loading:true,results:[],noResults:false};
   const n=p===1?(mode==='delayed'&&rounds<6?2:3):0;
   const u=mode==='unresolved'?1:0;
   return {...frame,login:mode==='login'&&p===2,results:Array.from({length:n},(_,i)=>({...row(i),card_source:'background_dom'})),
    identity:{cards:10,identified:n,visibility_limited:10-n-u,unresolved:u},card_signature:mode==='repeat'?'same':'page'+p,
    diagnostics:{layout:{ready:'complete',visibility:'hidden',hidden_main:true,mains:1,cards:10,rendered_cards:0,numbered_next:true,verified_page_strips:1,
      unlinked_headers:Array.from({length:10-n},(_,i)=>({position:n+i+1,marker:'LinkedIn Member',source:mode==='flat_header'?'flat_prefix':'paragraph'})),
      structure:{gate:n?'card_rejected':'no_identified_cards',outcomes:{accepted:n}}}}};
  }});
  if(mode==='unresolved'||mode==='flat_header'){assert.equal(r.interruption.code,'background_dom_only');assert.equal(f.calls.navigate.length,0);continue}
  if(mode==='login'){assert.ok(r.interruption);assert.equal(f.calls.navigate.length,1);continue}
  assert.equal(r.pages_viewed,mode==='repeat'?2:3);assert.equal(r.results.length,3);assert.equal(r.interruption,null);
  assert.equal(r.stop_reason,mode==='repeat'?'no_new_people':'page_limit');assert.ok(r.timing.total_ms<9000);
 }
});

test('unlinked cards require an explicit member header, not a mutual connection mention',async()=>{
 const vm=await import('node:vm');
 const {inspectOrdinarySearchDOM}=await import('../lib/ordinary-search-collector.js');
 const cards=['LinkedIn Member','领英会员','Loading',''].map(header=>({
  textContent:header+'Teacher · LinkedIn Member',
  querySelector:()=>null,querySelectorAll:s=>s==='p'?[{textContent:header},{textContent:'Teacher · LinkedIn Member'}]:[]
 }));
 const root={querySelector:()=>null,querySelectorAll:s=>s==='li.reusable-search__result-container'?cards:[]};
 const document={querySelector:()=>root,querySelectorAll:()=>[],scrollingElement:{scrollTop:0,clientHeight:100,scrollHeight:100}};
 const r=vm.runInNewContext('('+inspectOrdinarySearchDOM.toString()+')()',{document,location:new URL(url),URL,innerHeight:100,getComputedStyle:()=>({overflowY:'visible'})});
 assert.equal(r.identity.visibility_limited,2);
 assert.equal(r.identity.unresolved,2);
 assert.deepEqual(Array.from(r.diagnostics.layout.unlinked_headers,v=>v.marker),['LinkedIn Member','领英会员',null,null]);
});
