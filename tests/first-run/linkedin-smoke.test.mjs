import {test} from 'node:test';
import assert from 'node:assert/strict';
import {smoke} from '../../distribution/linkedin-only/skills/cskh-linkedin-verify/scripts/smoke.mjs';
const url='https://www.linkedin.com/in/self/';
const list={daemonRunning:true,profiles:[{contextId:'p1',connected:true}]};
const section=(name,item)=>({status:'ok',items:[item],diagnostics:{url:url+'details/'+name+'/'}});
const data={
 list,'identity-check':{logged_in:true,public_id:'self',name:'Private Person'},
 'profile-read':[{profile_url:url,name:'Private Person',content_status:'content_observed'}],
 'profile-experience':{...section('experience',{title:'Private Role'}),status:'likely_complete'},
 'profile-education':section('education',{school:'Private School'})
};
function fixture(args,changes={}){
 const calls=[];
 const report=smoke(args,(argv,ms)=>{
  assert.ok(ms<=90000);
  if(argv.includes('--help'))return 'Access: read --profile-url --target-url --diagnostics';
  calls.push(argv);const key=argv.at(0)==='profile'?'list':argv[3];
  return {...data,...changes}[key];
 });
 return {report,calls};
}
test('default only lists connections',()=>{
 const {report,calls}=fixture([]);
 assert.equal(report.ok,true);assert.deepEqual(calls,[['profile','list']]);
 assert.equal(report.platform_commands_attempted,0);
});
test('self only, no sensitive output, all four commands in order',()=>{
 const {report,calls}=fixture(['--live']);
 assert.equal(report.ok,true);assert.deepEqual(calls.slice(1).map(a=>a[3]),Object.keys(data).slice(1));
 for(const a of calls.slice(1)){assert.equal(a[1],'p1');assert.ok(a.includes('background'));}
 assert.ok(calls.slice(2).every(a=>a.includes(url)));
 assert.doesNotMatch(JSON.stringify(report),/Private|linkedin.com/);
});
test('cannot inject CLI arguments or arbitrary target',()=>{
 assert.equal(fixture(['--live','--profile-url',url]).calls.length,0);
});
test('multiple profiles require explicit choice',()=>{
 const extra={list:{...list,profiles:[...list.profiles,{contextId:'p2',connected:true}]}};
 assert.equal(fixture(['--live'],extra).report.reason.code,'choose_profile');
 assert.equal(fixture(['--live','--profile','p2'],extra).report.profile,'p2');
 assert.equal(fixture(['--live','--profile','p3'],extra).calls.length,1);
});
for(const [key,value,limit] of [
 ['list',{daemonRunning:false},1],['identity-check',{logged_in:false},2],
 ['profile-read',[{...data['profile-read'][0],content_status:'content_unavailable'}],3],
 ['profile-read',[{name:'Other',profile_url:url+'wrong/'}],3],
 ...['partial','not_rendered','parser_miss','empty_section'].map(status=>['profile-experience',{...data['profile-experience'],status},4]),
 ['profile-education',{...data['profile-education'],items:[]},5]
])test('stops at '+key+' '+value.status,()=>{
 const {report,calls}=fixture(['--live'],{[key]:value});
 assert.equal(report.ok,false);assert.equal(calls.length,limit);
});
test('explicit empty is distinguishable from missing',()=>{
 const {report}=fixture(['--live'],{'profile-education':{status:'empty_section',items:[],diagnostics:{url:url+'details/education/',empty_observed:true}}});
 assert.equal(report.ok,true);assert.equal(report.steps.at(-1).business_status,'empty_section');
});
test('timeout is final',()=>{
 const report=smoke([],()=>{throw Object.assign(Error(),{code:'ETIMEDOUT'})});
 assert.equal(report.reason.code,'ETIMEDOUT');assert.equal(report.steps.length,1);
});
