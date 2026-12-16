import {resolveInstallation} from './installation-location.mjs';
import {withCommandBridge,startCommandBridge} from './command-bridge.mjs';
import {inspectWindowsEnvironment} from './bridge-state.mjs';
import {setTimeout as sleep} from 'node:timers/promises';
const args=process.argv.slice(2);
try{
 if(args.length&&!(args.length===2&&args[0]==='--state-dir'))throw Error('Usage: command-bridge-check.mjs [--state-dir <stateRoot>]');
 const installation=resolveInstallation({stateDir:args[1]});
 const select=s=>({status:s.status,pid:s.pid??null,daemonVersion:s.daemonVersion??null,uptime:s.uptime??null,running:s.running,runtime_ready:s.runtime_ready});
 const baseline=await inspectWindowsEnvironment();
 const session=await withCommandBridge({
  expectedVersion:installation.opencliVersion,
  start:()=>startCommandBridge(installation),
  run:async initial=>{
   const snapshots=[select(initial)];
   for(let i=0;i<2;i++){
    await sleep(500);const current=await inspectWindowsEnvironment();
    if(!current.runtime_ready||current.pid!==initial.pid)throw Error('bridge_session_lost');
    snapshots.push(select(current));
   }
   return snapshots;
  }
 });
 const after=await inspectWindowsEnvironment();
 const cleanup=session.started?after.running===false:after.running&&after.pid===session.pid;
 console.log(JSON.stringify({ok:cleanup,scope:'local_bridge_only',platform_reads:0,baseline:select(baseline),...session,after:select(after),cleanup_verified:cleanup,changes_to_host_configuration:false}));
 if(!cleanup)process.exitCode=2;
}catch(error){console.log(JSON.stringify({ok:false,code:error.code??'bridge_check_failed',message:error.message,platform_reads:0,retry_allowed:false}));process.exitCode=2;}
