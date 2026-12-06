import {renameWithRetry} from './skill-install.mjs';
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
  file(destination){
   const existed=fs.existsSync(destination),backup=existed?destination+'.install-backup-'+randomUUID():null;
   if(existed)fs.copyFileSync(destination,backup);
   undo.push(()=>{
    if(fs.existsSync(destination))move(destination,destination+'.failed-'+randomUUID());
    if(backup)move(backup,destination);
   });
  },
  commit(){done=true;},
  rollback(){
   if(done)return {status:'not_needed'};done=true;const failures=[];
   for(const action of undo.reverse())try{action();}catch(e){failures.push({code:e.code??'rollback_failed',message:e.message,diagnostic:e.renameDiagnostic??null});}
   return {status:failures.length?'failed':'completed',failures};
  }
 };
}
