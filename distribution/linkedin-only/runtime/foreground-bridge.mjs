#!/usr/bin/env node
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {inspectWindowsEnvironment} from './bridge-state.mjs';

import {resolveInstallation} from './installation-location.mjs';
export {resolveInstallation};

// User-owned foreground lifetime. No child process, task, service, startup item,
// background detachment, automatic retry, or shutdown of an existing instance.
export async function runForeground({installation,inspect=inspectWindowsEnvironment,load=url=>import(url),report=console.log}={}) {
  const state=await inspect();
  if(state.status==='failed')throw Error('Bridge probe failed: '+state.detail);
  if(state.running) {
    report(JSON.stringify({event:'existing_bridge_preserved',...state}));
    return {action:'reuse',pid:state.pid,runtime_ready:state.runtime_ready};
  }
  report('Hunter Bridge: keep this window open. Closing it stops this instance.');
  report('No scheduled task, autostart entry or system policy is changed.');
  report(JSON.stringify({event:'foreground_start',pid:process.pid,productVersion:installation.productVersion}));
  await load(pathToFileURL(installation.daemon).href);
  // Importing the official module starts its event loop in this same process.
  return {action:'foreground_started',pid:process.pid,runtime_ready:null};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const args=process.argv.slice(2);
    const check=args[0]==='--check';
    if(check)args.shift();
    if(args.length && !(args.length===2&&args[0]==='--state-dir'))throw Error('Usage: foreground-bridge.mjs [--check] [--state-dir <stateRoot>]');
    const installation=resolveInstallation({stateDir:args[1]});
    if(check)console.log(JSON.stringify({ok:true,action:'installation_checked',...installation,platform_reads:0}));
    else await runForeground({installation});
  }catch(error){console.error(JSON.stringify({ok:false,error:error.message}));process.exitCode=2;}
}
