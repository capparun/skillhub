import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {resolveInstallation,runForeground} from '../../distribution/linkedin-only/runtime/foreground-bridge.mjs';
const root=new URL('../../distribution/linkedin-only/runtime/',import.meta.url);
const opencliVersion=JSON.parse(fs.readFileSync(new URL('package.json',root),'utf8')).dependencies['@jackwener/opencli'];
function fixture(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hunter-foreground-'));
 const pkg=path.join(dir,'packages/soho-sourcing/runtime/node_modules/@jackwener/opencli');
 fs.mkdirSync(path.join(pkg,'dist/src'),{recursive:true});fs.mkdirSync(path.join(dir,'installations'));
 fs.writeFileSync(path.join(dir,'installations/soho-sourcing.json'),JSON.stringify({product:'soho-sourcing',version:'test'}));
 fs.writeFileSync(path.join(pkg,'package.json'),JSON.stringify({version:opencliVersion,type:'module'}));
 fs.writeFileSync(path.join(pkg,'dist/src/daemon.js'),'');
 return {dir,pkg,cleanup:()=>fs.rmSync(dir,{recursive:true,force:true})};
}
test('foreground launcher resolves explicit installation without changing it',()=>{
 const f=fixture();try{
 const i=resolveInstallation({stateDir:f.dir});assert.equal(i.opencliVersion,opencliVersion);
 const r=spawnSync(process.execPath,[new URL('foreground-bridge.mjs',root).pathname,'--check','--state-dir',f.dir],{encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).platform_reads,0);
 }finally{f.cleanup();}
});
test('wrong product or version fails before starting',()=>{
 const f=fixture();try{
 fs.writeFileSync(path.join(f.pkg,'package.json'),JSON.stringify({version:'9.9.9'}));assert.throws(()=>resolveInstallation({stateDir:f.dir}),/version/);
 fs.writeFileSync(path.join(f.dir,'installations/soho-sourcing.json'),JSON.stringify({product:'other'}));assert.throws(()=>resolveInstallation({stateDir:f.dir}),/product/);
 }finally{f.cleanup();}
});
test('healthy or disconnected existing daemon is never restarted',async()=>{
 for(const ready of [true,false]){
 const r=await runForeground({installation:{},inspect:async()=>({running:true,pid:123,runtime_ready:ready}),load:()=>{throw Error('must not start');},report:()=>{}});
 assert.equal(r.action,'reuse');assert.equal(r.runtime_ready,ready);
 }
});
test('unavailable probe stops rather than opening another service',async()=>{
 await assert.rejects(runForeground({installation:{},inspect:async()=>({status:'failed',detail:'unexpected server'}),load:()=>{throw Error('must not start');}}),/probe failed/);
});
test('missing daemon loads official module exactly once in foreground process',async()=>{
 let calls=0;const r=await runForeground({installation:{daemon:'/tmp/official-daemon.js'},inspect:async()=>({running:false,status:'needs_start'}),load:async url=>{calls++;assert.equal(url,'file:///tmp/official-daemon.js');},report:()=>{}});
 assert.equal(calls,1);assert.equal(r.pid,process.pid);assert.equal(r.runtime_ready,null);
});
test('real child Node hosts fixture daemon in same PID and exits on user signal',async()=>{
 const f=fixture();let child;try{
 const daemon=path.join(f.pkg,'dist/src/daemon.js');
 fs.writeFileSync(daemon,`console.log(JSON.stringify({fixture_pid:process.pid}));const timer=setInterval(()=>{},1000);process.on('SIGTERM',()=>{clearInterval(timer);process.exit(0);});`);
 const code=`import {runForeground} from ${JSON.stringify(new URL('foreground-bridge.mjs',root).href)};await runForeground({installation:{daemon:${JSON.stringify(daemon)}},inspect:async()=>({running:false}),report:()=>{}});`;
 child=spawn(process.execPath,['--input-type=module','--eval',code],{stdio:['ignore','pipe','pipe']});
 const output=await Promise.race([once(child.stdout,'data'),new Promise((_,reject)=>setTimeout(()=>reject(Error('fixture timeout')),3000).unref())]);
 assert.equal(JSON.parse(output[0].toString()).fixture_pid,child.pid);assert.equal(child.exitCode,null);
 const done=once(child,'exit');child.kill('SIGTERM');const [exit]=await done;assert.equal(exit,0);
 }finally{if(child?.exitCode===null)child.kill();f.cleanup();}
});
test('foreground distribution does not depend on scheduler, service or detached spawning',()=>{
 for(const file of ['foreground-bridge.mjs','bridge-state.mjs','Open-Hunter-Bridge.cmd']){
  const s=fs.readFileSync(new URL(file,root),'utf8');assert.doesNotMatch(s,/schtasks|windows-task|child_process|ExecutionPolicy|wmic|Register-ScheduledTask|detached\s*:/i);
 }
});
