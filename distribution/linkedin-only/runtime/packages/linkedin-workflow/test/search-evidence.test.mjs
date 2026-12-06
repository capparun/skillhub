import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {compile,normalize} from '../src/linkedin/gateway.mjs';
import {searchPlan} from '../src/linkedin/search-plan.mjs';
import {captureCardEvidence,replaySearchCards} from '../../hunter-linkedin/lib/search-card-evidence.js';
import {__test__} from '../../hunter-linkedin/scout.js';
const account={profile:'ctx',expected_identity:'Fixture',expected_profile_url:'https://www.linkedin.com/in/fixture/'};
const options={linkedinEntry:'/fixture/opencli.mjs',listProfiles:async()=>({profiles:[{contextId:'ctx',connected:true}]})};
const request={provider:'linkedin',operation:'person.search',account,input:{keyword:'engineer',limit:3,max_pages:1}};
test('only evidence accepts boolean and maps exactly to scout CLI',()=>{
 for(const value of [true,false]){const args=compile({...request,input:{...request.input,evidence:value}},options).args;assert.equal(args[args.indexOf('--evidence')+1],String(value));}
 for(const value of ['true',1,null])assert.throws(()=>compile({...request,input:{...request.input,evidence:value}},options),{code:'unsupported_parameter'});
 assert.throws(()=>compile({...request,input:{...request.input,keyword:true}},options),{code:'unsupported_parameter'});
 assert.ok(!compile(request,options).args.includes('--evidence'));
});
test('fresh plan forwards evidence, persists original lines and replays full plan offline',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'plan-evidence-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const raw={profileUrl:'https://www.linkedin.com/in/fixture/',name:'Fixture',identity_status:'named',rawLines:['Fixture • 3rd+','Software Engineer @ Stripe | Ex-Amazon, Ex-BrowserStack','Greater Indore Area'],source_url:'https://www.linkedin.com/search/results/people/',observed_at:'2026-12-06T00:00:00Z'};
 const parsed=__test__.parseLinkedInNameCard(raw.rawLines.join('\n'));
 const row={...raw,title:parsed.title,headline:parsed.title,location:parsed.location,card_evidence:captureCardEvidence(raw)};delete row.rawLines;
 let calls=0;
 const input={directory,task_id:'test',plan_id:'one',confirmed:true,account,queries:[{...request.input,evidence:true}],max_results:3,max_seconds:60};
 const opts={...options,execute:async req=>{calls++;assert.equal(req.input.evidence,true);return normalize(req,{ok:true,data:{candidates:[row],completeness:'partial'}});}};
 const result=await searchPlan(input,opts);
 assert.deepEqual(result.results[0].card_evidence.raw_lines,raw.rawLines);
 const saved=JSON.parse(await readFile(join(directory,'one-q1.result.json'),'utf8'));
 assert.deepEqual(saved.data.results[0].card_evidence.raw_lines,raw.rawLines);
 const replay=replaySearchCards({ok:true,data:result},__test__.parseLinkedInNameCard);
 assert.equal(replay.items[0].matches_previous,true);assert.equal(replay.platform_reads,0);
 assert.equal((await searchPlan(input,opts)).replayed,true);assert.equal(calls,1);
});
