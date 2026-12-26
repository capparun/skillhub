// Offline only. Input: one single-person profiles.json and its run-logged directory.
import fs from 'node:fs';
import path from 'node:path';
const [file, log] = process.argv.slice(2);
const read = f => fs.readFileSync(f,'utf8').replace(/^\uFEFF/,'');
const rows = JSON.parse(read(file));
if (!Array.isArray(rows) || rows.length!==1) throw Error('Expected one profile');
const [row]=rows;
const result=JSON.parse(read(path.join(log,'result.json')));
const events=read(path.join(log,'stderr.txt')).split(/\r?\n/).flatMap(line=>{
  try {return [JSON.parse(line)]} catch {return []}
});
const starts=events.filter(e=>e?.event==='profile_started');
if(starts.length!==1 || starts[0].profile_url!==row.profile_url || !result.final) throw Error('Unmatched or unfinished run');
const ready=events.find(e=>e?.event==='bridge_lifecycle' && e.phase==='ready');
const delta=(end,start)=>Number.isFinite(end)&&Number.isFinite(start)&&end>=start?end-start:null;
function navigation(t,ack){
  return {request_to_first_byte:delta(t?.responseStart,t?.requestStart),
    response:delta(t?.responseEnd,t?.responseStart),response_end_to_load:delta(t?.loadEventEnd,t?.responseEnd),
    goto_ack_minus_document_load:delta(ack,t?.loadEventEnd)};
}
const h=row.homepage, e=row.experience_diagnostics?.navigation_timings, d=row.education_diagnostics, u=d?.timings;
const c=row.collection_timing_ms;
const afterNavigation=h?.visibility_timeline?.after_navigation?.ms;
const gap=delta(delta(c?.basics,h?.elapsed_ms),afterNavigation);
console.log(JSON.stringify({
 unit:'ms',wall:result.elapsed_ms,bridge_ready:ready?.elapsed_ms,bridge_action:ready?.action,
 stages:c,homepage:{window:h?.window_timing_ms,phases:h?.timing_ms,after_navigation:afterNavigation,between_navigation_snapshot_and_observation_approx:gap,
 observation:h?.elapsed_ms,basics_minus_observation:delta(c?.basics,h?.elapsed_ms),
 document:navigation(h?.document_navigation,h?.timing_ms?.goto)},
 experience:{goto:e?.goto_completed_ms,goto_ack:e?.goto_ack_ms,document_checks:e?.document_checks,
 acknowledgement_to_verified_url:delta(e?.goto_completed_ms,e?.goto_ack_ms),scroll:delta(e?.scroll_completed_ms,e?.identity_and_auth_confirmed_ms),
 document:navigation(e?.document_timing_scope==='current_navigation'?e.document_ms_from_navigation_start:null,e?.goto_ack_ms)},
 education:{goto:u?.navigation_completed_ms,after_identity:delta(u?.exited_ms,u?.identity_confirmed_ms),
 document:navigation(u?.document_timing_scope==='current_navigation'?d.document_navigation?.phases:null,u?.navigation_completed_ms)}
},null,2));
