import test from 'node:test';
import assert from 'node:assert/strict';
import {observe} from '../lib/profile-loading.js';
const url='https://www.linkedin.com/in/example/';
function run(change, budget=45000, detail=false) {
  let t=0;
  return observe({url, detail, budget, now:()=>t, sleep:async ms=>{t+=ms},
    read:async()=>({url, bottom:true, sections:{experience:'Job',education:'School'}, ...change(t)})});
}
test('fast stable bodies',async()=>assert.ok((await run(()=>({}))).elapsed_ms<2000));
test('late bodies despite stable shell and About',async()=>{
 const r=await run(t=>t<33000?{sections:{about:'intro'}}:{});
 assert.equal(r.sections.education,'School');
 assert.ok(r.elapsed_ms>=33000);
});
test('explicit empty only',async()=>assert.equal((await run(()=>({empty:['education'],sections:{experience:'Job'}}))).states.education,'empty_section'));
test('partial and hidden',async()=>{
 for(const hidden of [true,false])assert.equal((await run(()=>({hidden,sections:{experience:'Job'}}),2000)).reason,hidden?'hidden_timeout':'timeout');
});
test('network, redirect, login and checkpoint stop',async()=>{
 for(const error of ['network_error','not_logged_in','verification_required'])await assert.rejects(run(()=>({error})),{code:error});
 await assert.rejects(run(()=>({url:url+'other'})),{code:'profile_identity_mismatch'});
});
test('detail busy and delayed growth',async()=>{
 const r=await run(t=>({busy:t<5000, count:t<5000?10:13, expected:13}),10000,true);
 assert.equal(r.count,13);
 assert.equal((await run(()=>({count:10,expected:13}),2000,true)).reason,'timeout');
});
test('certificate continuation with leading separator belongs to the same list',async()=>{
 const {certificateRows}=await import('../lib/profile-loading.js');
 const a={tagName:'DIV',innerText:'A'},b={...a,innerText:'B'},c={...a,innerText:'C'},hr={tagName:'HR'};
 assert.deepEqual(certificateRows([[a,hr,b],[hr,c]]),['A','B','C']);
 assert.deepEqual(certificateRows([[a,hr,b],[hr,a]]),[]);
});
test('a blank section disappearing cannot certify missing content; parser miss stays distinct',async()=>{
 const r=await run(t=>({busy:t<1200,placeholders:t<1200?1:0,sections:{experience:'Job'},unparsed:['education']}),4000);
 assert.equal(r.reason,'timeout');
 assert.equal(r.states.education,'parser_miss');
});
test('module busy even after both titles appear, late body replaces prefix before stability',async()=>{
 const r=await run(t=>({busy:t<6000,pending:t<6000?['education']:[],sections:{experience:'Job',education:t<6000?'Prefix':'Prefix and late item'}}));
 assert.equal(r.reason,'stable');
 assert.equal(r.sections.education,'Prefix and late item');
 assert.ok(r.elapsed_ms>=6750);
});
test('observed delays from homepage handoff (title timings are lower bounds)',async()=>{
 for(const [experience,education] of [[31254,32536],[19982,19982],[11136,13485],[15880,22842]]){
  const r=await run(t=>({sections:{about:'Intro',experience:t>=experience?'Job':'',education:t>=education?'College':''},busy:t<education+500,placeholders:t<education+500?1:0}));
  assert.equal(r.reason,'stable');
  assert.ok(r.elapsed_ms>=education+500);
 }
});
test('unresolved slots do not hold stable core sections for the full budget',async()=>{
 const result=await run(()=>({busy:true,placeholders:2}));
 assert.equal(result.reason,'stable_with_unresolved_slots');
 assert.ok(result.elapsed_ms<45000);
 assert.equal(result.placeholders,2);
 assert.equal(result.states.about,'not_rendered');
});
test('recognized core module loading still blocks early completion',async()=>{
 const result=await run(t=>({busy:t<12000,placeholders:2,pending:t<12000?['education']:[]}));
 assert.ok(result.elapsed_ms>=12000);
});

test('a same-page detail link survives later observations without the section',async()=>{
 const skills=url+'details/skills/';
 const result=await run(t=>({links:t===0?{skills}:{}}));
 assert.equal(result.links.skills,skills);
});
test('SDUI skills are bound to the same profile and exclude dividers and adjacent content',async()=>{
 const {readSkillCards}=await import('../lib/profile-loading.js');
 const node=(key,innerText)=>({getAttribute:()=>key,innerText,getClientRects:()=>[{}],closest:()=>null});
 const a=node('com.linkedin.sdui.profile.skill(ACoFixture, 3)','Skill A');
 const b=node('com.linkedin.sdui.profile.skill(ACoFixture, 1)','Skill B');
 const foreign=node('com.linkedin.sdui.profile.skill(ACoOther, 2)','Other person');
 const divider=node('com.linkedin.sdui.profile.skill(ACoFixture, 3)-divider','Divider');
 const scope={getAttribute:()=> 'com.linkedin.sdui.profile.card.refACoFixtureSkillDetails',querySelectorAll:()=>[a,divider,b,foreign]};
 assert.deepEqual(readSkillCards(scope),['Skill A','Skill B']);
 scope.querySelectorAll=()=>[a,a];
 assert.deepEqual(readSkillCards(scope),[]);
});

test('real skills card grouping splits the three skills and excludes a verified language',async()=>{
 const {observedLanguageNames,separateSkillCards}=await import('../lib/profile-loading.js');
 const names=observedLanguageNames('Afrikaans\nProfessional working proficiency\nEnglish\nNative or bilingual proficiency');
 const raw=['Safeguarding Children\n\nChild Protection for International Schools','Teaching','English'];
 const result=separateSkillCards(raw,names,3);
 assert.deepEqual(result,{cards:['Safeguarding Children','Child Protection for International Schools','Teaching'],ambiguous:false});
 assert.equal(separateSkillCards(raw,[],3).ambiguous,true);
 assert.equal(separateSkillCards(['Skill\n\n5 endorsements','Other'],[],3).ambiguous,true);
});

test('a visible settled detail with ambiguous cards returns explicit partial evidence promptly',async()=>{
 const result=await run(t=>({count:9,expected:9,ambiguous_cards:true,busy:t<7000}),45000,true);
 assert.equal(result.reason,'ambiguous_cards_stable');
 assert.equal(result.count,9);
 assert.ok(result.elapsed_ms>=11000 && result.elapsed_ms<13000);
});
test('ambiguous hidden or below-count details never use the early stop',async()=>{
 for(const extra of [{hidden:true,count:9},{hidden:false,count:8}]){
  const result=await run(()=>({expected:9,ambiguous_cards:true,...extra}),6000,true);
  assert.equal(result.reason,extra.hidden?'hidden_timeout':'timeout');
 }
});

test('skill endorsement counts are retained as evidence without counting as titles',async()=>{
 const {separateSkillCards}=await import('../lib/profile-loading.js');
 const raw=['Teamwork\n\n17 endorsements','Assistant Teaching\n\n15 endorsements'];
 assert.deepEqual(separateSkillCards(raw,[],2),{cards:raw,ambiguous:false});
 assert.equal(separateSkillCards(['Teamwork\n\nTeacher at Example','Assistant Teaching'],[],2).ambiguous,true);
});

test('a visible exact owner detail link can be recovered without its section wrapper',async()=>{
 const {discoverOwnDetailLinks}=await import('../lib/profile-loading.js');
 const anchor=href=>({href,visible:true});
 const own=url+'details/certifications/';
 assert.deepEqual(discoverOwnDetailLinks([
   anchor('https://www.linkedin.com/in/another/details/certifications/'),
   {...anchor(own),excluded:true},
   anchor('https://evil.example/in/example/details/certifications/'),
   anchor(own),
 ],'https://www.linkedin.com','/in/example'),{certifications:own});
});

test('a confirmed route survives unrelated pending homepage sections',async()=>{
 for(const hasAll of [true,false]){
  let t=0;
  const result=await observe({url,requestedDetails:['certifications','skills'],budget:10000,now:()=>t,sleep:async ms=>{t+=ms},
   read:async()=>({url,bottom:true,busy:true,sections:{experience:'Job'},links:{skills:url+'details/skills/',...(hasAll?{certifications:url+'details/certifications/'}:{})}})});
  assert.equal(result.reason,'detail_routes_ready_homepage_partial');
  assert.ok(result.elapsed_ms<10000);
  assert.equal(result.states.education,'not_rendered');
 }
});

test('serialized discovery executes as a zero-argument IIFE in the browser evaluator',async()=>{
 const {loadSections}=await import('../lib/profile-loading.js');
 const page={evaluate:async source=>{
   assert.ok(source.startsWith('(()=>{return ('));
   assert.ok(source.endsWith('})()'));
   const output=Function('location','document','return '+source)(
     {origin:'https://www.linkedin.com',href:url,pathname:'/in/example/'},
     {querySelector:()=>null,body:{innerText:''},hidden:false});
   assert.equal(output.url,url);
   assert.equal(output.busy,true);
   throw Object.assign(Error('fixture inspected the serialized frame'),{code:'fixture_stop'});
 }};
 await assert.rejects(loadSections(page,url),{code:'fixture_stop'});
});

test('a hidden homepage stall retains evidence without claiming completeness',async()=>{
 const result=await run(()=>({name:'Example',hidden:true,bottom:true,busy:true,
  sections:{certifications:'Visible certificate'},placeholders:1}),45000);
 assert.equal(result.reason,'hidden_stalled');
 assert.equal(result.states.certifications,'visible_summary_only');
 assert.equal(result.states.experience,'not_rendered');
 assert.ok(result.elapsed_ms>=8000 && result.elapsed_ms<10000);
});

test('a verified certificate route is retained while the homepage remains partial', async () => {
  const route = url + 'details/certifications/';
  let time = 0;
  const homepage = await observe({
    url, requestedDetails: ['certifications'], budget: 45000,
    now: () => time, sleep: async ms => { time += ms; },
    read: async () => ({
      url, name: 'Example', bottom: true, hidden: true, busy: true,
      sections: { certifications: 'Certificate summary' },
      pending: ['experience'], placeholders: 1,
      links: time === 0 ? { certifications: route } : {},
    }),
  });
  assert.equal(homepage.reason, 'detail_routes_ready_homepage_partial');
  assert.equal(homepage.links.certifications, route);
  assert.equal(homepage.states.experience, 'loading');
  assert.ok(homepage.elapsed_ms < 8000);
});

test('only a settled education-only homepage stall defers to the batch detail reader', async () => {
  for (const [deferEducation, pending, expected] of [
    [true, ['education'], 'education_deferred_homepage_partial'],
    [false, ['education'], 'timeout'],
    [true, ['education', 'certifications'], 'timeout'],
  ]) {
    let time = 0;
    const result = await observe({
      url, deferEducation, budget: 15000, now: () => time,
      sleep: async ms => { time += ms; },
      read: async () => ({
        url, name: 'Example', bottom: true, busy: true, placeholders: 0,
        sections: { experience: 'Job' }, pending,
      }),
    });
    assert.equal(result.reason, expected);
    assert.equal(result.states.education, 'loading');
  }
});

test('visible stable core with stalled scrolling hands off as partial only',async()=>{
 for(const moving of [false,true]){
  let t=0;
  const result=await observe({url,deferEducation:true,budget:9000,now:()=>t,sleep:async ms=>{t+=ms},
    read:async()=>({url,name:'Example',hidden:false,busy:false,placeholders:0,bottom:false,scroll_top:moving?t:400,scroll_height:8000,sections:{experience:'Job',education:'School'}})});
  assert.equal(result.reason,moving?'timeout':'core_ready_scroll_stalled');
  if(!moving)assert.ok(result.elapsed_ms<9000);
 }
});

test('moving viewport resets quiet time and leaves position evidence',async()=>{
 const r=await run(t=>({bottom:t>=3000,scroll_top:Math.min(t,3000),scroll_height:4000,count:10,expected:0}),16000,true);
 assert.ok(r.trace.length>=5);
 assert.ok(r.elapsed_ms>=7000);
 assert.equal(r.reason,'observed_unverified_total');
});
test('stuck detail conserves budget without claiming empty or complete',async()=>{
 const r=await run(()=>({scroll_top:25,scroll_height:900,bottom:false,count:10,expected:13,cards:['saved']}),45000,true);
 assert.equal(r.reason,'detail_scroll_stalled');
 assert.ok(r.elapsed_ms<15000);
 assert.deepEqual(r.cards,['saved']);
});
test('pending certificate spinner allows late growth and resets quiet time',async()=>{
 const r=await run(t=>({busy:t<17000,count:t<17000?10:13,expected:13}),45000,true);
 assert.equal(r.reason,'stable');
 assert.equal(r.count,13);
});
test('hidden home ready core still hands off unresolved slots as partial',async()=>{
 const r=await run(()=>({hidden:true,busy:true,placeholders:2,name:'A',pending:[]}));
 assert.equal(r.reason,'stable_with_unresolved_slots');
 assert.ok(r.elapsed_ms<5000);
});

test('certificate frame scrolls the card viewport, then the outer viewport, ignoring unrelated slots',async()=>{
 const {frame,certificateRows}=await import('../lib/profile-loading.js');
 const location=new URL(url+'details/certifications/');
 const viewport=()=>({scrollTop:0,scrollHeight:800,clientHeight:500,scrollBy({top}){this.scrollTop=Math.min(300,this.scrollTop+top)}});
 const root=viewport(),list=viewport();
 const node=(tagName,innerText)=>({tagName,innerText,getClientRects:()=>[1]});
 const hr=node('HR','');
 list.children=[node('DIV','A'),hr,node('DIV','B')];
 hr.parentElement=list;
 const scope={matches:()=>false,innerText:'A B',querySelector:s=>s==='hr'?hr:null,querySelectorAll:s=>s==='hr'?[hr]:[]};
 list.parentElement=scope;
 const other={...node('SECTION',''),closest:()=>null,clientHeight:400};
 const main={matches:()=>false,querySelector:()=>scope,querySelectorAll:s=>s==='section'?[other]:[]};
 const document={body:{innerText:''},scrollingElement:root,querySelector:s=>s==='main'?main:null};
 const read=Function('location','document','getComputedStyle','parse','return ('+frame.toString()+')(location.pathname.slice(0,-1),"certifications",0,parse)');
 const sample=()=>read(location,document,()=>({overflowY:'auto'}),certificateRows);
 const first=sample();
 assert.equal(first.busy,false);
 assert.deepEqual(first.cards,['A','B']);
 assert.equal(list.scrollTop,300);
 assert.equal(root.scrollTop,0);
 assert.equal(sample().bottom,false);
 assert.equal(root.scrollTop,300);
 assert.equal(sample().bottom,true);
});

test('late home core arrival can finish education after 45s without extending stalled pages',async()=>{
 for(const late of [false,true]){
  let t=0;
  const r=await observe({url,homeGraceMs:10000,deferEducation:true,now:()=>t,sleep:async ms=>{t+=ms},
   read:async()=>({url,name:'A',bottom:true,hidden:false,placeholders:t<41000?1:0,
     busy:t<47000,pending:['education'].filter(()=>t<47000),sections:{
       ...(late && t>=41000?{experience:'job'}:{}),...(t>=47000?{education:'school'}:{})}})});
  assert.equal(r.reason,late?'stable':'timeout');
  assert.equal(r.home_grace_ms>0,late);
  assert.ok(r.elapsed_ms<=55000);
 }
});

test('stable requires resolved core and no remaining detail placeholders',async()=>{
 for (const state of [{pending:['education']},{unparsed:['experience']}]){
   const home=await run(()=>({...state,busy:false}),2000);
   assert.equal(home.reason,'timeout');
 }
 const detail=await run(()=>({expected:13,count:13,busy:false,placeholders:1}),2000,true);
 assert.equal(detail.reason,'timeout');
});
test('scroll or content changes restart quiet time independently',async()=>{
 const home=await run(t=>({scroll_top:t<800?0:100,sections:{experience:t<1600?'Job':'Second',education:'School'}}));
 assert.equal(home.elapsed_ms,2400);
 assert.equal(home.stationary_ms,1600);
});
