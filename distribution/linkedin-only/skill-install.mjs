import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
export function skillName(dir){
 const text=fs.readFileSync(path.join(dir,'SKILL.md'),'utf8');
 return text.match(/^---\r?\n[\s\S]*?^name:\s*([^\r\n]+)[\s\S]*?\r?\n---/m)?.[1]?.trim()??null;
}
export function preflightSkills(sourceRoot,roots,ids,force=false){
 for(const id of ids){
  const source=path.join(sourceRoot,id);let name;
  try{name=skillName(source);}catch{throw Object.assign(Error(`Source Skill missing: ${id}`),{code:'skill_source_invalid'});}
  if(name!==id)throw Object.assign(Error(`Source Skill name mismatch: ${id}`),{code:'skill_source_invalid'});
  for(const root of roots){const dest=path.join(root,id);if(!fs.existsSync(dest)||force)continue;
   let existing;try{existing=skillName(dest);}catch{}
   if(existing!==name)throw Object.assign(Error(`Unrecognized Skill destination: ${dest}`),{code:'skill_destination_conflict'});
  }
 }
}
function pathState(value) {
 try {const stat=fs.lstatSync(value);return {exists:true,directory:stat.isDirectory(),symlink:stat.isSymbolicLink(),mode:stat.mode,device:stat.dev};}
 catch(error){return {exists:false,code:error.code};}
}
const pause=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
// Only retry a known Windows refusal when the filesystem still has its pre-move shape.
// Never overwrite, delete, copy around a lock, or infer success from an ambiguous move.
export function renameWithRetry(source,destination,{rename=fs.renameSync,platform=process.platform,sleep=pause,onEvent=()=>{},operation='directory_replace'}={}) {
 const started=Date.now(),delays=[200,600,1200,2000];
 const emit=event=>{try{onEvent(event);}catch{/* reporting cannot turn a completed rename into an untracked failure */}};
 for(let attempt=1;;attempt++) {
  try {
   if(fs.existsSync(destination))throw Object.assign(Error('Rename destination already exists'),{code:'EEXIST'});
   rename(source,destination);
   emit({event:'rename_completed',operation,source,destination,attempt,operation_elapsed_ms:Date.now()-started});return;
  } catch(error) {
   const diagnostic={operation,source,destination,attempt,operation_elapsed_ms:Date.now()-started,code:error.code??'rename_failed',errno:error.errno??null,syscall:error.syscall??'rename',sourceState:pathState(source),destinationState:pathState(destination)};
   const retry=platform==='win32'&&['EPERM','EACCES','EBUSY'].includes(error.code)&&attempt<=delays.length&&diagnostic.sourceState.exists&&!diagnostic.destinationState.exists&&diagnostic.destinationState.code==='ENOENT';
   emit({event:retry?'rename_retry':'rename_failed',...diagnostic,...(retry?{delay_ms:delays[attempt-1]}:{})});
   if(!retry){error.renameDiagnostic=diagnostic;throw error;}
   sleep(delays[attempt-1]);
  }
 }
}

// Probe only fresh empty directories, never move a live Skill during preflight.
// This verifies target permissions/volume, not whether an Agent holds a live directory open.
export function preflightSkillMoves(roots,options={}) {
 for(const root of roots){
  fs.mkdirSync(root,{recursive:true});
  const source=path.join(root,'.hunter-move-probe-'+randomUUID());
  const destination=retainedPath(path.join(root,'probe'),'preflight');
  fs.mkdirSync(source);
  try{renameWithRetry(source,destination,{...options,operation:'skill_move_preflight'});}
  finally{for(const value of [source,destination])try{fs.rmdirSync(value);}catch(error){if(error.code!=='ENOENT')try{options.onEvent?.({event:'probe_cleanup_warning',path:value,code:error.code});}catch{}}}
 }
}
// Keep recoverable copies outside the Agent's skills discovery root, on the same volume.
export function retainedPath(destination, kind) {
 const logicalRoot=path.dirname(destination);
 fs.mkdirSync(logicalRoot,{recursive:true});
 const realRoot=fs.realpathSync(logicalRoot);
 const dir=path.join(path.dirname(realRoot),'.hunter-skill-backups',path.basename(realRoot));
 fs.mkdirSync(dir,{recursive:true});
 return path.join(dir,path.basename(destination)+'.'+kind+'-'+randomUUID());
}
export function archiveLegacySkillBackups(roots,ids,options={}) {
 const moved=[],warnings=[];
 for(const root of roots) {
  let entries;try {entries=fs.readdirSync(root,{withFileTypes:true});} catch(error) {warnings.push({source:root,code:error.code??'backup_scan_failed'});continue;}
  for(const entry of entries) {
  const id=ids.find(id=>entry.name.startsWith(id+'.old-'));
  if(!id||!entry.isDirectory()||!/^[-a-f0-9]+$/i.test(entry.name.slice(id.length+5)))continue;
  const source=path.join(root,entry.name);
  try {
   if(skillName(source)!==id)continue;
   const target=retainedPath(path.join(root,id),'legacy');
   renameWithRetry(source,target,{...options,operation:'legacy_skill_archive'});moved.push({source,target});
  } catch(error) {warnings.push({source,code:error.code??'backup_archive_failed'});}
 }
 }
 return {moved,warnings};
}
// Copy and verify before rotating the destination. Keep backups; no recursive deletion.
export function replaceSkill(source,destination,{copy=fs.cpSync,prepare=()=>{},...options}={}){
 return replaceSkillSet([{source,destination,prepare}],{...options,copy})[0];
}

// Prepare every target before replacing any; roll back all committed targets on failure.
export function replaceSkillSet(items,options={}){
 const rename=(a,b)=>renameWithRetry(a,b,{...options,operation:'skill_replace'});
 const staged=items.map(item=>({...item,stage:retainedPath(item.destination,'staging'),backup:null,committed:false}));
 for(const item of staged){
  fs.mkdirSync(path.dirname(item.destination),{recursive:true});
  (options.copy??fs.cpSync)(item.source,item.stage,{recursive:true});
  if(skillName(item.stage)!==skillName(item.source))throw Object.assign(Error('Staged Skill invalid'),{code:'skill_stage_invalid'});
  item.prepare?.(item.stage);
 }
 try{
  for(const item of staged){
   if(fs.existsSync(item.destination))item.backup=retainedPath(item.destination,'old');
   options.record?.(item.destination,item.backup,item.stage);
   if(item.backup)rename(item.destination,item.backup);
   rename(item.stage,item.destination);item.committed=true;
  }
 }catch(error){
  const failures=[];
  for(const item of [...staged].reverse()){
   try{
    if(item.committed)rename(item.destination,retainedPath(item.destination,'failed'));
    if(item.backup&&fs.existsSync(item.backup))rename(item.backup,item.destination);
   }catch(rollback){failures.push({destination:item.destination,code:rollback.code??'rollback_failed',diagnostic:rollback.renameDiagnostic??null});}
  }
  error.rollback={status:failures.length?'failed':'completed',failures};throw error;
 }
 return staged.map(({destination,backup})=>({destination,backup}));
}
