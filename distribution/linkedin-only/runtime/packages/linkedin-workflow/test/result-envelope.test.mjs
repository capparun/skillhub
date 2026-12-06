import test from 'node:test';import assert from 'node:assert/strict';
import {resultEnvelope} from '../src/linkedin/result-envelope.mjs';
import {runCommand} from '../src/plugin/runner.mjs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
test('blocked is failure even when execution outcome is unknown',()=>{
 const d={status:'blocked',error:{code:'execution_outcome_unknown'},resume:{cursor:'saved'}};const r=resultEnvelope(d);
 assert.equal(r.ok,false);assert.equal(r.completed,false);assert.equal(r.data,d);assert.equal(Object.hasOwn(r,'executed'),false);
});
test('partial is not completed and preserves collected data',()=>{const d={status:'partial',data:{results:[{}]}};const r=resultEnvelope(d);assert.equal(r.ok,true);assert.equal(r.completed,false);assert.equal(r.data,d);});
test('plugin rejects legacy wrapped blocked results',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'blocked-receipt-'));t.after(()=>rm(dir,{recursive:true,force:true}));const input=join(dir,'input.json');await writeFile(input,'\uFEFF{}');
 await assert.rejects(runCommand('task-status',{input},async()=>({stdout:JSON.stringify({ok:true,data:{status:'blocked',error:{code:'profile_busy'}}})})),{code:'profile_busy'});
});
test('task CLI accepts BOM input without accessing browser',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'bom-cli-'));t.after(()=>rm(dir,{recursive:true,force:true}));const input=join(dir,'input.json');await writeFile(input,'\uFEFF'+JSON.stringify({task_id:'bom',intent:'people_discovery',criteria:[],target:{count:1,meaning:'candidates'}}));
 const r=spawnSync(process.execPath,[fileURLToPath(new URL('../src/linkedin-cli.mjs',import.meta.url)),'task-validate',input],{encoding:'utf8'});assert.equal(r.status,0,r.stdout);assert.equal(JSON.parse(r.stdout).ok,true);
});
