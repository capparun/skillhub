import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,copyFileSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const source=new URL('../../distribution/linkedin-only/',import.meta.url);
for(const [status,ready] of [['needs_start',false],['needs_user_action',false],['ready',true],['failed',false]]) {
 test(`Doctor executable separates installation from runtime: ${status}`,()=>{
  const dir=mkdtempSync(join(tmpdir(),'hunter-doctor-test-'));
  try {
   for(const file of ['doctor.mjs','process-distribution.mjs','target-distribution.mjs'])copyFileSync(new URL(file,source),join(dir,file));
   mkdirSync(join(dir,'runtime'));mkdirSync(join(dir,'skills'));
   writeFileSync(join(dir,'runtime/opencli.mjs'),"console.log('2.0.3');");
   writeFileSync(join(dir,'distribution.json'),JSON.stringify({product:'soho-sourcing',skills:[],requirements:{opencli:"2.0.3"}}));
   writeFileSync(join(dir,'runtime/windows-environment.mjs'),`export async function inspectWindowsEnvironment(){return ${JSON.stringify({status,runtime_ready:ready,account_status:'not_checked'})}}`);
   const args=[join(dir,'doctor.mjs'),'--json','--state-dir',dir,'--skills-dir',join(dir,'skills')];
   const local=spawnSync(process.execPath,args,{encoding:'utf8'});
   assert.equal(local.status,0,local.stderr);const a=JSON.parse(local.stdout);
   assert.equal(a.installation_ok,true);assert.equal(a.check_scope,'installation');
   const live=spawnSync(process.execPath,[...args,'--linkedin-runtime'],{encoding:'utf8'});
   assert.equal(live.status,ready?0:1,live.stderr);const b=JSON.parse(live.stdout);
   assert.equal(b.ok,ready);assert.equal(b.installation_ok,true);assert.equal(b.runtime_ready,ready);
   assert.equal(b.account_status,'not_checked');assert.equal(b.check_scope,'installation_and_runtime');
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
}
