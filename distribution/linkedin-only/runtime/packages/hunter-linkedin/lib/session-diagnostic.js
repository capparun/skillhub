import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {unknownExecutionReason} from '../../linkedin-workflow/src/profile-lock.mjs';
import {riskReason} from '../../linkedin-workflow/src/review-state.mjs';

const entry = fileURLToPath(new URL('../../../opencli.mjs', import.meta.url));
const execute = promisify(execFile);
const observations = new WeakMap();

export function sessionListArgs(contextId, adapterOnly = true) {
  return [entry,'browser','session','list','--profile',contextId,...(adapterOnly ? ['--surface','adapter'] : [])];
}

// Read-only evidence, never authority to clear a lock, replay or close a tab.
export async function inspectFailedSession(page, error, run = execute) {
  if (!error || typeof error !== 'object') return;
  if (observations.has(error)) return observations.get(error);
  const {contextId, session} = page ?? {};
  if (!contextId || !session || riskReason(error)) return;
  if (!unknownExecutionReason(error) && !['page_operation_timeout','bind_identity_mismatch','profile_busy'].includes(error.code)
      && !/stale page identity|^Page not found:/i.test(error.message ?? '')) return;
  let result = {status:'unavailable'};
  try {
    const {stdout} = await run(process.execPath, sessionListArgs(contextId),
      {timeout:2500, maxBuffer:512*1024, windowsHide:true, encoding:'utf8'});
    const {ok,data} = JSON.parse(stdout);
    if (ok && data?.contextId === contextId && data.daemonRunning === true &&
        data.extensionConnected === true && data.extensionSessionsSupported !== false &&
        !data.profileRequired && !data.profileDisconnected && Array.isArray(data.sessions)) {
      const match = data.sessions.find(row => row.contextId === contextId && row.surface === 'adapter' && row.session === session);
      result = match ? {
        status:'observed', in_flight:typeof match.inFlight === 'boolean' ? match.inFlight : null,
        active_lease:match.activeLease === undefined ? null : Boolean(match.activeLease),
        tab_count:Array.isArray(match.tabs) ? match.tabs.length : null,
        ownership:match.ownership, idle_deadline:match.idleDeadlineAt ?? null,
      } : {status:'not_observed'};
    }
  } catch { /* Never replace the original error with a diagnostic failure. */ }
  observations.set(error,result);
  return result;
}
