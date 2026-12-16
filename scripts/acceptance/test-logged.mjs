import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
test('nested logs, start evidence, exit status, exclusive leaf and UTF-8',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'log-qa-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const script=path.join(root,'probe.mjs'),dir=path.join(root,'a','b','step');
 fs.writeFileSync(script,`import fs from 'node:fs';if(!fs.existsSync(process.argv[2]))process.exit(9);console.error('警告');process.exitCode=Number(process.argv[3]);`);
 const run=(folder,code)=>spawnSync(process.execPath,[fileURLToPath(new URL('linkedin-acceptance.mjs',import.meta.url)),'run-logged',folder,script,path.join(folder,'started.json'),code],{encoding:'utf8'});
 for(const code of [0,7]){
   const folder=dir+code;
   assert.equal(run(folder,code).status,code);
   assert.equal(JSON.parse(fs.readFileSync(path.join(folder,'result.json'))).exit_code,code);
   const duplicate=JSON.parse(run(folder,0).stdout);
   assert.equal(duplicate.error,'EEXIST');assert.equal(duplicate.log_dir,folder);
   assert.equal(fs.readFileSync(path.join(folder,'stderr.txt'),'utf8').trim(),'警告');
 }
});
test('aborted runner has start evidence but no terminal result',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'log-stop-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const script=path.join(root,'probe.mjs'),dir=path.join(root,'step');
 fs.writeFileSync(script,"process.kill(process.ppid,'SIGKILL')");
 const probe=spawnSync(process.execPath,[fileURLToPath(new URL('linkedin-acceptance.mjs',import.meta.url)),'run-logged',dir,script]);
 assert.notEqual(probe.status,0);
 assert.ok(fs.existsSync(path.join(dir,'started.json')));
 assert.ok(!fs.existsSync(path.join(dir,'result.json')));
});
