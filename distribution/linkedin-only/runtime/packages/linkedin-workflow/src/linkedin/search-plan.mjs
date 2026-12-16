import {readFile, writeFile, mkdir, readdir} from 'node:fs/promises';
import {join, resolve, isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {compile} from './gateway.mjs';
import {createTask, taskExecute, taskStatus} from './task-store.mjs';

const fail = code => { throw Object.assign(new Error(code), {code}); };
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const save = (path, data) => writeFile(path, JSON.stringify(data, null, 2)+'\n', {flag:'wx', mode:0o600});
const isNamed = row => typeof row.name === 'string' && row.name.trim() && !/^(linked\s*in\s*member|领英会员|linkedin会员)$/i.test(row.name.trim()) && row.identity_status !== 'unresolved';
const positive = n => Number.isInteger(n) && n > 0;

// Only orchestrates existing task operations; browser parsing and identity checks
// stay in the gateway. A plan ID is single-use, including partial outcomes.
export async function searchPlan(input, options = {}) {
  const {directory, task_id, plan_id, account, queries, max_results, max_seconds} = input;
  if (input.confirmed !== true) fail('search_confirmation_required');
  if (typeof plan_id !== 'string' || !/^[a-zA-Z0-9_-]{1,60}$/.test(plan_id)) fail('invalid_plan_id');
  if (!Array.isArray(queries) || !queries.length || queries.length > 100 || !positive(max_results) || max_results > 2500 || !positive(max_seconds) || max_seconds > 3600) fail('invalid_search_plan');
  for (const query of queries) {
    if (!query || typeof query !== 'object' || !positive(query.limit) || !positive(query.max_pages) || query.cursor !== undefined) fail('invalid_search_query');
    compile({provider:'linkedin', operation:'person.search', account, input:query}, options);
  }
  if (typeof directory !== 'string' || !isAbsolute(directory)) fail('absolute_task_directory_required');
  if (typeof task_id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(task_id)) fail('invalid_id');
  // Bootstrap only an empty workspace. Never replace a lost ledger or reset budgets.
  let entries;
  try { entries = await readdir(directory); }
  catch (error) { if (error.code !== 'ENOENT') throw error; entries = []; }
  if (!entries.includes('task.json')) {
    if (entries.length) fail('task_ledger_missing_in_nonempty_directory');
    await createTask({directory, task:{task_id, intent:'people_discovery', criteria:[],
      target:{count:max_results, meaning:'candidates'},
      budgets:{max_operations:queries.length, max_pages:queries.reduce((n,q)=>n+q.max_pages,0), max_elapsed_seconds:max_seconds}}});
  }
  const task = await taskStatus({directory, task_id});
  if (task.task.intent !== 'people_discovery') fail('task_operation_mismatch');
  const planDirectory = join(resolve(directory), 'search-plans');
  await mkdir(planDirectory, {recursive:true,mode:0o700});
  const base = join(planDirectory, plan_id);
  const fingerprint = digest(input);
  {
    try {
      const prior = await read(base+'.planned.json');
      if (prior.fingerprint !== fingerprint) fail('search_plan_id_conflict');
      try { return {...await read(base+'.result.json'), replayed:true}; }
      catch(e) { if(e.code==='ENOENT') fail('search_plan_outcome_unknown'); throw e; }
    } catch(e) { if(e.code!=='ENOENT') throw e; }
    // Exclusive claim prevents concurrent dispatch without a second stale lock.
    await save(base+'.planned.json', {fingerprint, input, started_at:new Date().toISOString()}).catch(e => { if(e.code==='EEXIST') fail('search_plan_outcome_unknown'); throw e; });
    const now = options.now ?? Date.now;
    const started = now();
    const rows = new Map();
    const groups = [];
    let unkeyed = 0, observed = 0, stop = 'queries_completed';
    for (let index=0; index<queries.length; index++) {
      const remaining = max_seconds*1000-(now()-started);
      if (remaining <= 0) { stop='time_budget'; break; }
      if (observed >= max_results) { stop='result_limit'; break; }
      const query = {...queries[index], limit:Math.min(queries[index].limit, max_results-observed)};
      const operation_id = `${plan_id}-q${index+1}`;
      let receipt;
      try {
        // Bound the existing gateway by both the task budget and this plan budget.
        const executor = options.execute;
        const {execute:gatewayExecute} = await import('./gateway.mjs');
        receipt = await taskExecute({directory, task_id, operation_id, request:{provider:'linkedin', operation:'person.search', account, input:query}}, {
          ...options,
          execute: (request, runOptions) => (executor ?? gatewayExecute)(request, {...runOptions, timeoutMs:Math.min(runOptions.timeoutMs ?? remaining, remaining)}),
          // Providing an executor must not disable production profile validation.
          ...(!executor && !options.listProfiles ? {listProfiles:async()=>{ const {createTransport}=await import('../opencli.mjs'); return createTransport().profiles(); }} : {}),
        });
      } catch(e) { receipt={status:'blocked', error:{code:e.code??'execution_outcome_unknown'}}; }
      let added=0, addedNamed=0;
      const received = receipt.data?.results ?? [];
      observed += received.length;
      for (const row of received) {
        const rawUrl = row.url ?? row.profile_url;
        let key;
        try { const url=new URL(rawUrl); if (/^(www\.)?linkedin\.com$/.test(url.hostname) && /^\/in\/[^/]+\/?$/.test(url.pathname)) key='https://www.linkedin.com'+url.pathname.replace(/\/$/,''); } catch {}
        key ??= row.profile_reference ? 'reference:'+row.profile_reference : row.id ? 'id:'+row.id : null;
        if (!key) { unkeyed++; continue; }
        if (!rows.has(key)) { rows.set(key,row); added++; if (isNamed(row)) addedNamed++; }
      }
      groups.push({operation_id, keyword:query.keyword, status:receipt.status, replayed:receipt.replayed===true, returned:receipt.data?.results?.length??0, new_unique:added, new_named:addedNamed, error:receipt.error??null, resume:receipt.resume??null,
        filter_contract:receipt.data?.filter_contract??null,
        filter_observations:receipt.data?.filter_observations??null,
        observation_warnings:receipt.data?.observation_warnings??null});
      if (receipt.status==='blocked' || receipt.data?.interruption || /interrupt|timeout|rate_limit|challenge/.test(receipt.coverage?.stop_reason??'')) { stop='operation_interrupted'; break; }
      if (received.length > query.limit) { stop='result_contract_exceeded'; break; }
      if (addedNamed===0) { stop='zero_new_named'; break; }
    }
    const results=[...rows.values()];
    const named=results.filter(isNamed);
    const result={status:stop==='queries_completed'?'completed':'partial', plan_completed:stop==='queries_completed', search_coverage:'bounded_not_exhaustive', queries_requested:queries.length, queries_executed:groups.length, queries_not_executed:queries.slice(groups.length).map(q=>q.keyword), stop_reason:stop, qualification:'not_evaluated', groups, results, counts:{observed_rows:observed,unique_references:results.length, named:named.length, anonymous_references:results.length-named.length, unkeyed_observations:unkeyed}, elapsed_ms:now()-started, replayed:false};
    await save(base+'.result.json',result);
    return result;
  }
}
