import fs from 'node:fs';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {sessionListArgs} from './lib/session-diagnostic.js';
import {cli,Strategy} from '@jackwener/opencli/registry';
import {withProfileLock} from '../linkedin-workflow/src/profile-lock.mjs';
import {readState,clearPause,saveState,pauseReview} from '../linkedin-workflow/src/review-state.mjs';

export function assertRecoverySessionsIdle(status, context) {
  if (!status || status.daemonRunning !== true || status.extensionConnected !== true ||
      status.extensionSessionsSupported === false || status.contextId !== context ||
      status.profileRequired || status.profileDisconnected || !Array.isArray(status.sessions))
    throw Error('recovery_session_status_unavailable');
  if (status.sessions.some(session => !session || typeof session !== 'object' || !['adapter','browser'].includes(session.surface)))
    throw Error('recovery_session_status_unavailable');
  if (status.sessions.some(session => session.surface === 'adapter' &&
      (session.inFlight !== false || session.activeLease != null || session.lifecycle === 'ephemeral')))
    throw Error('recovery_session_busy');
}

export function assertInterruptedProcessStopped(activity, {hostname = os.hostname(), probe = pid => process.kill(pid, 0)} = {}) {
  if (activity.in_flight_pid == null && activity.in_flight_host == null) return;
  if (activity.in_flight_host !== hostname || !Number.isInteger(activity.in_flight_pid) || activity.in_flight_pid < 1)
    throw Error('recovery_process_status_unavailable');
  try {
    probe(activity.in_flight_pid);
    throw Error('recovery_process_running');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

export function inspectSessions(context, run = spawnSync) {
  // Windows may spend more than 10s loading the CLI alone. Never retry an unknown result.
  const timeout = 45000;
  const start = Date.now();
  const result = run(process.execPath, sessionListArgs(context, false),
    {encoding:'utf8', timeout, windowsHide:true, maxBuffer:1024*1024});
  const fail = reason => {
    throw Error(`recovery_session_status_unavailable: ${reason} elapsed_ms=${Date.now()-start} timeout_ms=${timeout}`);
  };
  if (result.error?.code === 'ETIMEDOUT') fail('timeout');
  if (result.error) fail('spawn_failed');
  if (result.status !== 0) fail(`child_exit=${result.status}`);
  let envelope;
  try { envelope = JSON.parse(result.stdout); } catch { fail('invalid_json'); }
  if (envelope?.ok !== true) fail('command_failed');
  try { assertRecoverySessionsIdle(envelope.data, context); }
  catch (error) {
    if (error.message === 'recovery_session_busy') throw error;
    fail('unverified_session');
  }
}

cli({
  site:'hunter-linkedin', name:'review-account', strategy:Strategy.LOCAL, browser:false, access:'write',
  description:'本地查看审阅计数和账号暂停；人工核实平台已恢复后可按当前回执解除暂停。',
  args:[{name:'context',type:'string',required:true},{name:'pause-reason',type:'string'},{name:'resume-revision',type:'string'},{name:'acknowledge-interrupted-url',type:'string'}],
  func:async args=>withProfileLock(args.context,()=>{
    const activity=readState(args.context,'activity');
    if (args['pause-reason']) {
      if(!['unusual_activity','verification_required','account_restricted','rate_limited'].includes(args['pause-reason']) || args['resume-revision']) throw Error('invalid_pause_reason');
      pauseReview(args.context,args['pause-reason']);
    }
    if (args['resume-revision'] && readState(args.context,'pause')?.revision !== args['resume-revision']) throw Error('pause_revision_mismatch');
    if(args['acknowledge-interrupted-url']){
      if(activity?.in_flight!==args['acknowledge-interrupted-url']) throw Error('interrupted_url_mismatch');
      assertInterruptedProcessStopped(activity);
      inspectSessions(args.context);
      // Record the unknown attempt before releasing it so resume cannot re-open it.
      if(!activity.checkpoint) throw Error('interrupted_checkpoint_unknown');
      fs.appendFileSync(activity.checkpoint,JSON.stringify({profile_url:activity.in_flight,status:'failed',error:'interrupted_unverified'})+'\n');
      activity.in_flight=null;
      activity.in_flight_pid=null;
      activity.in_flight_host=null;
      saveState(args.context,'activity',activity);
    }
    if(args['resume-revision']) clearPause(args.context,args['resume-revision']);
    return {pause:readState(args.context,'pause'),activity};
  },undefined,{recovery:true}),
});
