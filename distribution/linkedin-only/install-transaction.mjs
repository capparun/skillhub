import {renameWithRetry,retainedPath} from './skill-install.mjs';
import path from 'node:path';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
// Roll back only this install's changes; retain failed/new artifacts for diagnosis.
export function installationTransaction(options={}){
 const move=(a,b)=>renameWithRetry(a,b,{...options,operation:'transaction_rollback'});
 const undo=[];let done=false;
 return {
  directory(destination,backup,failedDestination){undo.push(()=>{
   if(fs.existsSync(destination))move(destination,failedDestination??destination+'.failed-'+randomUUID());
   if(backup)move(backup,destination);
  });},
  file(destination,stage){
   const existed=fs.existsSync(destination),backup=existed?destination+'.install-backup-'+randomUUID():null;
   if(existed)fs.copyFileSync(destination,backup);
   options.record?.(destination,backup,stage);
   undo.push(()=>{
    if(fs.existsSync(destination))move(destination,destination+'.failed-'+randomUUID());
    if(backup)move(backup,destination);
   });
  },
  commit(){options.finish?.('committed');done=true;},
  rollback(){
   if(done)return {status:'not_needed'};done=true;const failures=[];
   for(const action of undo.reverse())try{action();}catch(e){failures.push({code:e.code??'rollback_failed',message:e.message,diagnostic:e.renameDiagnostic??null});}
   if(!failures.length&&!options.preserveJournal)options.finish?.('rolled-back');
   return {status:failures.length?'failed':'completed',failures};
  }
 };
}

// Record each replacement before the first destructive rename. A recovery must
// use the same explicit installation roots and may only restore owned backups.


export function installJournal(plan, files, recover=false) {
 const home=path.join(plan.stateTarget,'packages',plan.product);
 const log=path.join(plan.stateTarget,'installation-logs');
 const lock=path.join(log,plan.product+'.pending.json');
 const targets=new Map([
  [plan.runtimeTarget,'runtime'],
  [path.join(plan.stateTarget,'installations',plan.product+'.json'),'file'],
  ...files.map(f=>[path.join(home,f),'file']),
  ...plan.skillTargets.flatMap(root=>plan.skills.map(id=>[path.join(root,id),'skill']))
 ]);
 const persist=data=>{
  const tmp=lock+'.'+randomUUID();
  fs.writeFileSync(tmp,JSON.stringify(data),{flag:'wx',mode:0o600});
  fs.renameSync(tmp,lock);
 };
 const move=(a,b)=>renameWithRetry(a,b,{operation:'interrupted_install_recovery'});
 const inspect=p=>{
  try{
   const s=fs.lstatSync(p,{bigint:true});
   if(s.isSymbolicLink()) throw Error('installation_link_conflict');
   return String(s.dev)+'/'+String(s.ino);
  }catch(e){if(e.code==='ENOENT')return null;throw e;}
 };
 const close=(j,state)=>{
  j.state=state;persist(j);
  try {fs.renameSync(lock,path.join(log,j.product+'-'+randomUUID()+'.'+state+'.json'));} catch(e){console.error('journal_archive_pending',e.code);}
 };
 if(recover){
  if(!fs.existsSync(lock))return {status:'nothing_pending'};
  const j=JSON.parse(fs.readFileSync(lock,'utf8'));
  if(j.product!==plan.product||!Number.isSafeInteger(j.pid)||j.pid<=0||
     JSON.stringify(j.roots)!==JSON.stringify(plan.skillTargets))throw Error('recovery_scope_conflict');
  try{process.kill(j.pid,0);throw Error('installation_running');}
  catch(e){if(e.code!=='ESRCH')throw e;}
  if(j.state==='committed'||j.state==='rolled-back'){
   close(j,j.state);return {status:j.state};
  }
  if(j.state!=='pending')throw Error('invalid_journal_state');
  for(const op of j.ops){
   const kind=targets.get(op.dest);
   if(!kind)throw Error('recovery_target_conflict');
   if(Boolean(op.original)!==Boolean(op.backup))throw Error('recovery_invalid_backup');
   if(op.backup){
    const prefix=kind==='skill'?retainedPath(op.dest,'old').slice(0,-36):
      op.dest+(kind==='runtime'?'.old-':'.install-backup-');
    if(!op.backup.startsWith(prefix)||!/^[-0-9a-f]+$/.test(op.backup.slice(prefix.length)))
      throw Error('recovery_backup_conflict');
    const backupId=inspect(op.backup);
    if(backupId!==op.backupId && !(backupId===null&&[op.original,op.backupId].includes(inspect(op.dest))))
      throw Error('recovery_backup_changed');
   }
   const current=inspect(op.dest);
   if(current&&!(kind==='file'&&!op.original)&&![op.original,op.next,op.backupId].includes(current))throw Error('recovery_target_changed');
  }
  // Exclusive claim prevents two recoveries from racing.
  const claim=lock+'.recovering';
  fs.writeFileSync(claim,String(process.pid),{flag:'wx',mode:0o600});
  try{
   if(JSON.stringify(JSON.parse(fs.readFileSync(lock,'utf8')))!==JSON.stringify(j))throw Error('recovery_changed');
   for(const op of [...j.ops].reverse()){
    if(op.backup&&!fs.existsSync(op.backup))continue;
    if(fs.existsSync(op.dest))move(op.dest,targets.get(op.dest)==='skill'?
      retainedPath(op.dest,'failed'):op.dest+'.failed-'+randomUUID());
    if(op.backup)move(op.backup,op.dest);
   }
   close(j,'rolled-back');
   return {status:'rolled-back',operations:j.ops.length};
  }finally{fs.unlinkSync(claim);}
 }
 const j={pid:process.pid,product:plan.product,roots:plan.skillTargets,state:'pending',ops:[]};
 fs.writeFileSync(lock,JSON.stringify(j),{flag:'wx',mode:0o600});
 return {
  record(dest,backup,stage){
   const kind=targets.get(dest);
   if(!kind)throw Error('unregistered_install_target');
   const original=inspect(dest);
   j.ops.push({dest,backup,original,backupId:kind==='file'&&backup?inspect(backup):original,next:stage?inspect(stage):null});
   persist(j);
  },
  finish(state){close(j,state);}
 };
}
