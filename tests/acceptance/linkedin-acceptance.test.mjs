import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import {spawnSync} from 'node:child_process';
import {inspect,childEnvironment,downloadBytes} from '../../scripts/acceptance/linkedin-acceptance.mjs';
const helper=path.resolve('scripts/acceptance/linkedin-acceptance.mjs');
function temp(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'acceptance-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
test('three-key pointer resolves actual receipt without altering either',t=>{
 const dir=temp(t);fs.mkdirSync(path.join(dir,'installations'));
 const p=path.join(dir,'pointer.json');fs.writeFileSync(p,JSON.stringify({schemaVersion:1,product:'soho-sourcing',stateRoot:dir}));
 const r=path.join(dir,'installations/soho-sourcing.json');const body=JSON.stringify({product:'soho-sourcing',version:'2.1.49',skillTargets:[path.join(dir,'skills')]});fs.writeFileSync(r,body);
 assert.equal(inspect(p).version,'2.1.49');assert.equal(inspect(p).receiptPath,r);assert.equal(fs.readFileSync(r,'utf8'),body);
});
test('child gets strict TLS while parent remains untouched',t=>{
 const env={...process.env,NODE_TLS_REJECT_UNAUTHORIZED:'0'};
 assert.equal(childEnvironment(env).NODE_TLS_REJECT_UNAUTHORIZED,'1');assert.equal(env.NODE_TLS_REJECT_UNAUTHORIZED,'0');
 const dir=temp(t),script=path.join(dir,'probe.mjs');fs.writeFileSync(script,"console.log(process.env.NODE_TLS_REJECT_UNAUTHORIZED);process.exitCode=7;");
 const p=spawnSync(process.execPath,[helper,'run',script],{env,encoding:'utf8'});assert.equal(p.stdout.trim(),'1');assert.equal(p.status,7);
});
test('strict downloader rejects self-signed TLS even when inherited env disables it',async t=>{
 const dir=temp(t),key=path.join(dir,'key.pem'),cert=path.join(dir,'cert.pem');
 const p=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=localhost'],{encoding:'utf8'});assert.equal(p.status,0,p.stderr);
 const server=https.createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},(_,res)=>res.end('untrusted'));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
 const previous=process.env.NODE_TLS_REJECT_UNAUTHORIZED;process.env.NODE_TLS_REJECT_UNAUTHORIZED='0';
 try{await assert.rejects(downloadBytes('https://127.0.0.1:'+server.address().port),e=>/SELF_SIGNED|CERT/.test(e.code));}
 finally{if(previous===undefined)delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;else process.env.NODE_TLS_REJECT_UNAUTHORIZED=previous;}
});
test('logged runner isolates stderr, preserves UTF-8 bytes and exit code',t=>{
 const dir=temp(t),script=path.join(dir,'warning.mjs');
 fs.writeFileSync(script,"process.stdout.write('中文正文\\n');process.stderr.write('Browser runtime is not ready…\\n');process.exitCode=Number(process.argv[2]);");
 for(const code of [0,7]){
  const logs=path.join(dir,'logs-'+code);
  const p=spawnSync(process.execPath,[helper,'run-logged',logs,script,String(code)],{encoding:'utf8',env:{...process.env,NODE_TLS_REJECT_UNAUTHORIZED:'0'}});
  assert.equal(p.status,code);assert.equal(p.stderr,'');const result=JSON.parse(p.stdout);assert.equal(result.ok,code===0);
  assert.deepEqual(fs.readFileSync(path.join(logs,'stdout.txt')),Buffer.from('中文正文\n'));
  assert.deepEqual(fs.readFileSync(path.join(logs,'stderr.txt')),Buffer.from('Browser runtime is not ready…\n'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(logs,'result.json'))).exit_code,code);
 }
});
test('logged runner refuses existing log directory without dispatch',t=>{
 const dir=temp(t),script=path.join(dir,'write.mjs'),marker=path.join(dir,'marker');
 fs.writeFileSync(script,`import fs from 'node:fs';fs.writeFileSync(${JSON.stringify(marker)},'ran');`);
 const p=spawnSync(process.execPath,[helper,'run-logged',dir,script],{encoding:'utf8'});
 assert.notEqual(p.status,0);assert.equal(fs.existsSync(marker),false);
});

test('logged runner persists a non-retryable unknown receipt before dispatch',t=>{
 const dir=temp(t),script=path.join(dir,'check.mjs'),logs=path.join(dir,'logs');
 fs.writeFileSync(script,"import fs from 'node:fs';console.log(fs.readFileSync(process.argv[2],'utf8'));");
 const file=path.join(logs,'result.json');
 const p=spawnSync(process.execPath,[helper,'run-logged',logs,script,file],{encoding:'utf8'});
 assert.equal(p.status,0,p.stderr);
 const pending=JSON.parse(fs.readFileSync(path.join(logs,'stdout.txt'),'utf8'));
 assert.equal(pending.final,false);assert.equal(pending.exit_code,null);
 assert.equal(pending.state,'outcome_unknown');assert.equal(pending.retry_allowed,false);
 const completed=JSON.parse(fs.readFileSync(file,'utf8'));
 assert.equal(completed.final,true);assert.equal(completed.exit_code,0);
 assert.equal(completed.state,'exited');
});
