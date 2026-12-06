import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {startCommandBridge,isCommandOwned} from '../../distribution/linkedin-only/runtime/command-bridge.mjs';
const daemon=fileURLToPath(new URL('./fixtures/command-bridge-daemon.mjs',import.meta.url));
const alive=pid=>{try{process.kill(pid,0);return true;}catch(e){if(e.code==='ESRCH')return false;throw e;}};
async function waitFor(fn){for(let i=0;i<100;i++){if(await fn())return;await sleep(20);}throw Error('condition timed out');}
test('real foreground child starts, remains owned, and exits on cleanup',{timeout:6000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'hunter-child-'));const old=process.env.HUNTER_TEST_BRIDGE_FILE;
 process.env.HUNTER_TEST_BRIDGE_FILE=join(dir,'pid.json');let handle;
 try{
  handle=await startCommandBridge({daemon});
  await waitFor(async()=>{try{return JSON.parse(await readFile(join(dir,'pid.json'),'utf8')).pid===handle.pid;}catch{return false;}});
  assert.ok(alive(handle.pid));assert.equal(await isCommandOwned(handle.pid),true);handle.check();
  const borrower=fileURLToPath(new URL('./fixtures/command-bridge-borrower.mjs',import.meta.url));
  for(const [lease,expected] of [[handle.lease,true],[{...handle.lease,token:'wrong'},false]]){
   const child=spawnSync(process.execPath,[borrower,String(handle.pid)],{env:{...process.env,HUNTER_COMMAND_BRIDGE_LEASE:JSON.stringify(lease)},encoding:'utf8'});
   assert.equal(child.status,0,child.stderr);assert.equal(JSON.parse(child.stdout).allowed,expected);
  }
  await handle.stop();assert.equal(alive(handle.pid),false);assert.equal(await isCommandOwned(handle.pid),false);
 }finally{if(handle&&alive(handle.pid))await handle.stop();if(old===undefined)delete process.env.HUNTER_TEST_BRIDGE_FILE;else process.env.HUNTER_TEST_BRIDGE_FILE=old;await rm(dir,{recursive:true,force:true});}
});
test('abrupt CLI death disconnects IPC and child exits; no background survivor',{timeout:7000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'hunter-parent-'));let pid;
 const parent=spawn(process.execPath,[fileURLToPath(new URL('./fixtures/command-bridge-parent.mjs',import.meta.url))],{env:{...process.env,HUNTER_TEST_BRIDGE_FILE:join(dir,'pid.json')},stdio:['ignore','pipe','pipe']});
 let output='';parent.stdout.on('data',chunk=>output+=chunk);
 try{
  await waitFor(()=>{try{pid=JSON.parse(output).pid;return Boolean(pid);}catch{return false;}});
  await waitFor(async()=>{try{await readFile(join(dir,'pid.json'));return true;}catch{return false;}});
  const exit=once(parent,'exit');parent.kill('SIGKILL');await exit;
  await waitFor(()=>!alive(pid));assert.equal(await isCommandOwned(pid),false);
 }finally{if(parent.exitCode===null&&parent.signalCode===null)parent.kill('SIGKILL');if(pid&&alive(pid))process.kill(pid,'SIGKILL');await rm(dir,{recursive:true,force:true});}
});
