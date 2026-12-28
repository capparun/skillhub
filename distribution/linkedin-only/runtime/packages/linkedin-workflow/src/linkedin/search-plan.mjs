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

// A missing name alone is not evidence that the platform hid it.
function matchesAnonymousTail(rows, pages, number, named) {
  const observation=pages?.[0];
  return pages?.length===1 && observation.page===number &&
    observation.cards_inspected===rows.length && observation.unresolved_cards===0 &&
    observation.named_people===named && rows.length>named &&
    rows.every((row,i)=>i<named ? row.identity_status==='named' && isNamed(row) :
      row.identity_status==='unresolved' && !row.name?.trim() &&
      /^(?:LinkedIn Member|领英会员|LinkedIn会员)$/i.test(row.card_evidence?.raw_lines?.[0]?.trim()??''));
}

// Only orchestrates existing task operations; browser parsing and identity checks
// stay in the gateway. A plan ID is single-use, including partial outcomes.
export async function searchPlan(input, options = {}) {
  const {directory, task_id, plan_id, account, queries, max_results, max_seconds} = input;
  if (input.confirmed !== true) fail('search_confirmation_required');
  if (typeof plan_id !== 'string' || !/^[a-zA-Z0-9_-]{1,60}$/.test(plan_id)) fail('invalid_plan_id');
  if (!Array.isArray(queries) || !queries.length || queries.length > 100 || !positive(max_results) || max_results > 2500 || !positive(max_seconds) || max_seconds > 3600) fail('invalid_search_plan');
  const target=input.target_valid;
  const priority=target!==undefined;
  if(priority && (!positive(target)||target>max_results||queries.some(q=>!['1st','2nd'].includes(q?.connection)))) fail('invalid_network_target');
  const ordered=priority?[...queries].sort((a,b)=>a.connection.localeCompare(b.connection)):queries;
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
      target:{count:target??max_results, meaning:'candidates'},
      budgets:{max_operations:priority?queries.reduce((n,q)=>n+q.max_pages,0):queries.length, max_pages:queries.reduce((n,q)=>n+q.max_pages,0), max_elapsed_seconds:max_seconds}}});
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
    const profiles=new Map();
    const funnel={cards:0,named:0,valid_profile_rows:0};
    let unkeyed = 0, observed = 0, stop = 'queries_completed';
    let executed=0;
    for (const original of ordered) {
      let threeThenAnonymous=false;
      let page=0, cursor, previous=0, stagnant=0;
      do {
        const remaining = max_seconds*1000-(now()-started);
        if (remaining <= 0) { stop='time_budget'; break; }
        if (observed >= max_results) { stop='result_limit'; break; }
        const query = {...original,limit:Math.min(original.limit,previous+max_results-observed)};
        if(priority) query.max_pages=1;
        if(cursor) query.cursor=cursor;
        else executed++;
        const index=groups.length, before=profiles.size;
        const operation_id = `${plan_id}-q${index+1}`;
        let receipt;
        try {
          // Bound the existing gateway by both the task budget and this plan budget.
          const executor = options.execute;
          const {execute:gatewayExecute} = await import('./gateway.mjs');
          receipt = await taskExecute({directory, task_id, operation_id, request:{provider:'linkedin', operation:cursor?'search.next':'person.search', account, input:query}}, {
            ...options,
            execute: (request, runOptions) => (executor ?? gatewayExecute)(request, {...runOptions, timeoutMs:Math.min(runOptions.timeoutMs ?? remaining, remaining)}),
            // Providing an executor must not disable production profile validation.
            ...(!executor && !options.listProfiles ? {listProfiles:async()=>{ const {createTransport}=await import('../opencli.mjs'); return createTransport().profiles(); }} : {}),
          });
        } catch(e) { receipt={status:'blocked', error:{code:e.code??'execution_outcome_unknown'}}; }
        let added=0, addedNamed=0;
        // The adapter includes the earlier pages in a continuation.
        const cumulative=receipt.data?.results??[];
        const received=cumulative.slice(previous);
        observed += received.length;
        const pages=receipt.data?.page_observations;
        funnel.cards+=pages?.length?pages.reduce((n,p)=>n+(p.cards_inspected??0),0):received.length;
        funnel.named+=pages?.length?pages.reduce((n,p)=>n+(p.named_people??0),0):received.filter(isNamed).length;
        for(const item of received){
          if(!isNamed(item))continue;
          const match=/^https:\/\/(?:www\.)?linkedin\.com\/in\/([a-z0-9_%.-]+)\/?(?:[?#].*)?$/i.exec(item.url??item.profile_url??item.profileUrl);
          if(!match||/^(?:ACo|\.{1,2}$)/.test(match[1]))continue;
          let slug;
          try { slug=decodeURIComponent(match[1]).normalize('NFC'); } catch { continue; }
          if (/^(?:ACo|\.{1,2}$)|[\s/\\?#]/.test(slug)) continue;
          funnel.valid_profile_rows++;
          const key=slug.toLowerCase();
          if(!profiles.has(key)) profiles.set(key,item);
        }
        for (const row of received) {
          const rawUrl = row.url ?? row.profile_url;
          let key;
          try { const url=new URL(rawUrl); if (/^(www\.)?linkedin\.com$/.test(url.hostname) && /^\/in\/[^/]+\/?$/.test(url.pathname)) key='https://www.linkedin.com'+url.pathname.replace(/\/$/,''); } catch {}
          key ??= row.profile_reference ? 'reference:'+row.profile_reference : row.id ? 'id:'+row.id : null;
          if (!key) { unkeyed++; continue; }
          if (!rows.has(key)) { rows.set(key,row); added++; if (isNamed(row)) addedNamed++; }
        }
        groups.push({operation_id, connection:query.connection, new_valid:profiles.size-before, observed_rows:received.length, stop_reason:receipt.data?.stop_reason??receipt.coverage?.stop_reason??null, keyword:query.keyword, status:receipt.status, replayed:receipt.replayed===true, returned:received.length, new_unique:added, new_named:addedNamed, error:receipt.error??null, resume:receipt.resume??null,
          filter_contract:receipt.data?.filter_contract??null,
          filter_observations:receipt.data?.filter_observations??null,
          observation_warnings:receipt.data?.observation_warnings??null});
        if (!['completed','partial'].includes(receipt.status) || receipt.error || receipt.data?.interruption || /interrupt|timeout|rate_limit|challenge/.test(receipt.coverage?.stop_reason??'')) { stop='operation_interrupted'; break; }
        if (cumulative.length < previous || cumulative.length > query.limit) { stop='result_contract_exceeded'; break; }
        if (!priority) {
          if(!addedNamed) stop='zero_new_named';
          break;
        }
        const reason=groups.at(-1).stop_reason;
        if(!Array.isArray(receipt.data?.results)||!['page_limit','result_limit','pagination_unavailable','results_exhausted','verified_empty','visibility_limited_pagination_end','no_new_people'].includes(reason)){
          stop='operation_interrupted';break;
        }
        if(profiles.size>=target){stop='target_reached';break;}
        if(query.connection==='2nd' && reason==='page_limit' && !receipt.data.observation_warnings?.length){
          if(page===0) threeThenAnonymous=matchesAnonymousTail(received,pages,1,3);
          if(page===1 && threeThenAnonymous && matchesAnonymousTail(received,pages,2,0)){
            groups.at(-1).strategy_stop='second_page_anonymous';
            break;
          }
        }
        stagnant=profiles.size===before?stagnant+1:0;
        if(query.connection==='2nd' && stagnant>=2){groups.at(-1).no_gain_stop=true;break;}
        previous=cumulative.length;
        cursor=receipt.resume?.input?.cursor;
        if(!cursor || previous>=query.limit || groups.at(-1).stop_reason!=='page_limit') break;
      } while(++page<original.max_pages);
      if(stop!=='queries_completed')break;
    }
    const results=[...rows.values()];
    const named=results.filter(isNamed);
    funnel.ready_for_dedup=profiles.size;
    funnel.unique_profiles=profiles.size;
    funnel.shortfall=Math.max(0,(target??max_results)-profiles.size);
    const result={funnel,status:stop==='queries_completed'&&!groups.some(g=>g.stop_reason==='background_dom_only')?'completed':'partial', plan_completed:stop==='queries_completed', search_coverage:'bounded_not_exhaustive', queries_requested:queries.length, queries_executed:executed, queries_not_executed:ordered.slice(executed).map(q=>q.keyword), stop_reason:stop, qualification:'not_evaluated', groups, results, counts:{observed_rows:observed,unique_references:results.length, named:named.length, anonymous_references:results.length-named.length, unkeyed_observations:unkeyed}, elapsed_ms:now()-started, replayed:false};
    if(priority){
      result.target_valid=target;
      result.effective_results=[...profiles.values()];
      result.plan_completed=stop==='target_reached'||stop==='queries_completed';
      result.status=stop==='target_reached'?'completed':'partial';
    }
    await save(base+'.result.json',result);
    return result;
  }
}
