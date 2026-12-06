import {fork} from 'node:child_process';
import {mkdir,writeFile,readFile,unlink} from 'node:fs/promises';
import {tmpdir,homedir} from 'node:os';
import {join,isAbsolute} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {inspectWindowsEnvironment} from './bridge-state.mjs';
const root=join(tmpdir(),'hunter-command-bridge-'+createHash('sha256').update(homedir()).digest('hex').slice(0,16));
const marker=pid=>join(root,String(pid)+'.json');
const fail=(code,message=code)=>Object.assign(Error(message),{code});
export async function clearOwnCommandMarker(){
 await unlink(marker(process.pid)).catch(error=>{if(error.code!=='ENOENT')throw error;});
}
export async function isCommandOwned(pid){
 try{await readFile(marker(pid));return true;}catch(error){if(error.code==='ENOENT')return false;throw error;}
}

export async function canBorrowCommandBridge(pid){
 if(!process.env.HUNTER_COMMAND_BRIDGE_LEASE)return false;
 try{
  const lease=JSON.parse(process.env.HUNTER_COMMAND_BRIDGE_LEASE);
  const record=JSON.parse(await readFile(marker(pid),'utf8'));
  if(lease.pid!==pid||lease.owner!==record.owner||typeof record.token!=='string'||lease.token!==record.token)return false;
  process.kill(record.owner,0);return true;
 }catch{return false;}
}

export async function startCommandBridge({daemon}){
 if(!isAbsolute(daemon??''))throw fail('invalid_daemon_path');
 await mkdir(root,{recursive:true,mode:0o700});
 const child=fork(fileURLToPath(new URL('./command-bridge-child.mjs',import.meta.url)),[],{
  detached:false,windowsHide:true,execArgv:[],stdio:['ignore','pipe','pipe','ipc']
 });
 const lease={owner:process.pid,pid:child.pid,token:randomUUID()};
 let failure,exited=false,marked=false,diagnostic='';
 child.stdout.on('data',()=>{});child.stderr.on('data',chunk=>{diagnostic=(diagnostic+chunk.toString()).slice(-4096);});
 child.on('error',error=>{failure=error;});
 const exit=new Promise(resolve=>child.once('exit',(code,signal)=>{exited=true;resolve({code,signal});}));
 const stop=async()=>{
  if(!exited){
   child.kill('SIGTERM');
   const settled=await Promise.race([exit,sleep(1500).then(()=>null)]);
   if(!settled&&!exited){child.kill('SIGKILL');await Promise.race([exit,sleep(1500)]);}
  }
  if(marked&&exited)await unlink(marker(child.pid)).catch(error=>{if(error.code!=='ENOENT')throw error;});
  if(!exited)throw fail('owned_bridge_cleanup_failed');
 };
 try{
  await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
  await writeFile(marker(child.pid),JSON.stringify(lease),{flag:'wx',mode:0o600});marked=true;
  await new Promise((resolve,reject)=>child.send({type:'load',daemon},error=>error?reject(error):resolve()));
 }catch(error){if(child.pid)await stop();throw error;}
 return {pid:child.pid,lease,stop,check:()=>{if(failure)throw failure;if(exited)throw fail('owned_bridge_exited',diagnostic||'Owned bridge exited before completing the session');}};
}

// No scheduled task, service, autostart or persistence. A host denial is terminal.
// run must finish all work before resolving; no fire-and-forget browser commands.
export async function withCommandBridge({inspect=inspectWindowsEnvironment,start,run,owned=isCommandOwned,borrowed=canBorrowCommandBridge,waitMs=60000,pollMs=200,signal,onLifecycle=()=>{}}={}){
 if(typeof run!=='function'||typeof start!=='function')throw fail('invalid_session_callbacks');
 if(!Number.isFinite(waitMs)||waitMs<0||waitMs>60000)throw fail('invalid_wait_budget');
 const deadline=performance.now()+waitMs;
 let child,readyPid=null,action="none",outcome="failed",errorCode=null;
 const began=performance.now();
 const report=(phase,cleanup=null)=>onLifecycle({event:"bridge_lifecycle",phase,action,started:Boolean(child),pid:child?.pid??readyPid,cleanup,outcome:phase==="ready"?"running":outcome,elapsed_ms:Math.round(performance.now()-began),error_code:errorCode});
 const previousLease=process.env.HUNTER_COMMAND_BRIDGE_LEASE;
 try{
  signal?.throwIfAborted();
  let state=await inspect();
  if(state.status==='failed')throw fail('bridge_probe_failed',state.detail);
  if(previousLease&&(!state.running||!(await borrowed(state.pid))))throw fail('bridge_session_lost');
  if(state.running&&await owned(state.pid)&&!(await borrowed(state.pid)))throw fail('bridge_session_busy');
  if(state.running)action="reuse";
  if(!state.running){action="start";child=await start();if(!Number.isSafeInteger(child.pid)||typeof child.stop!=='function')throw fail('invalid_child_handle');}
  while(true){
   signal?.throwIfAborted();child?.check?.();
   if(child&&state.running&&state.pid!==child.pid)throw fail('bridge_owner_mismatch');
   if(state.runtime_ready)break;
   if(performance.now()>=deadline)throw fail(state.running?'extension_not_connected':'bridge_start_timeout');
   await sleep(Math.min(pollMs,Math.max(1,deadline-performance.now())),undefined,{signal});
   state=await inspect();
   if(state.status==='failed')throw fail('bridge_probe_failed',state.detail);
  }
  if(child?.lease)process.env.HUNTER_COMMAND_BRIDGE_LEASE=JSON.stringify(child.lease);
  readyPid=state.pid;report("ready");
  const value=await run(state);outcome="callback_returned";
  return {started:Boolean(child),pid:state.pid,value};
 }catch(error){errorCode=error.code??error.name??"command_failed";throw error;
 }finally{
  if(previousLease===undefined)delete process.env.HUNTER_COMMAND_BRIDGE_LEASE;else process.env.HUNTER_COMMAND_BRIDGE_LEASE=previousLease;
  try{
   if(child)await child.stop();
  }catch(error){outcome="failed";errorCode=error.code??"cleanup_failed";report("finished","failed");throw error;}
  report("finished",child?"owned_child_stopped":"not_owned");
 }
}
