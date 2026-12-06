import {inspectWindowsEnvironment,probeBridge} from './bridge-state.mjs';
import {fileURLToPath} from 'node:url';

import {registerAndStartTask} from './windows-task.mjs';

export async function ensureWindowsBridge({probe=probeBridge,start=registerAndStartTask,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),waitMs=60000,runtime=fileURLToPath(new URL('.',import.meta.url))}={}) {
  if(!Number.isFinite(waitMs)||waitMs<0||waitMs>120000)throw Error('Invalid bridge wait budget');
  const began=now();
  let launched=null;
  try {
    let state=await inspectWindowsEnvironment({probe});
    if(state.status==='failed')return state;
    if(state.runtime_ready)return {...state,started:false,changes_made:false,elapsed_ms:now()-began};
    if(!state.running) {
      launched=await start({runtime});
      if(launched.status!=='starting')return {...launched,started:false,elapsed_ms:now()-began};
    }
    // One overall deadline, including launcher calls. Never launch twice.
    const deadline=began+waitMs;
    let observations=0;
    while(now()<deadline && observations++<Math.ceil(waitMs/500)) {
      await sleep(Math.min(500,Math.max(0,deadline-now())));
      state=await inspectWindowsEnvironment({probe});
      if(state.status==='failed')return {...state,started:Boolean(launched),task_name:launched?.task_name,elapsed_ms:now()-began};
      if(state.runtime_ready)return {...state,started:Boolean(launched),task_name:launched?.task_name,elapsed_ms:now()-began};
    }
    return {...state,status:state.running?'needs_user_action':'starting',reason:state.running?'extension_not_connected':'startup_pending',
      ready:false,runtime_ready:false,started:Boolean(launched),task_name:launched?.task_name,
      elapsed_ms:now()-began,next_action:'stop_and_report_do_not_restart'};
  } catch(error) {return {status:'failed',reason:'bridge_prepare_failed',detail:error.message,started:Boolean(launched),elapsed_ms:now()-began};}
}

export {inspectWindowsEnvironment} from './bridge-state.mjs';
export async function prepareWindowsBrowser(options={}) { return inspectWindowsEnvironment(options); }

export async function bridgeRecoveryPlan({inspect=inspectWindowsEnvironment}={}) {
  const environment=await inspect();
  return {status:environment.status,environment,automatic_start:false,changes_made:false,
    recovery:environment.status==='needs_start'?{
      entry:fileURLToPath(new URL('./opencli.mjs',import.meta.url)),args:['profile','list'],
      execution_context:'current_cli_invocation',agent_execution_allowed:true,
      possible_changes:['start_owned_child_until_command_finishes'],
      requires_scheduled_task:false,requires_autostart:false,
      if_blocked_by_host:'stop_and_contact_host_administrator_do_not_bypass',host_block_observed:false,
      lifetime:'command_scoped; completed_or_disconnected_parent_stops_owned_child'
    }:null};
}
