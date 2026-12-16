// Local acceptance helper. Never edits host configuration or installation files.
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
export function inspect(pointerPath) {
 const pointer=JSON.parse(fs.readFileSync(pointerPath,'utf8').replace(/^\uFEFF/,''));
 if(pointer.product!=='soho-sourcing'||!path.isAbsolute(pointer.stateRoot??''))throw Error('invalid_installation_pointer');
 const receiptPath=path.join(pointer.stateRoot,'installations','soho-sourcing.json');
 const bytes=fs.readFileSync(receiptPath);
 const receipt=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
 if(receipt.product!=='soho-sourcing'||!/^\d+\.\d+\.\d+$/.test(receipt.version??'')||!Array.isArray(receipt.skillTargets)||!receipt.skillTargets.length||!receipt.skillTargets.every(p=>typeof p==='string'&&path.isAbsolute(p)))throw Error('invalid_installation_receipt');
 return {pointerPath:path.resolve(pointerPath),receiptPath,product:receipt.product,version:receipt.version,stateRoot:pointer.stateRoot,skillTargets:receipt.skillTargets,sha256:createHash('sha256').update(bytes).digest('hex'),parent_tls_override_observed:process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0'};
}
export const childEnvironment = (env=process.env) => ({...env,NODE_TLS_REJECT_UNAUTHORIZED:'1'});
export function downloadBytes(url,remaining=3) {
 return new Promise((resolve,reject)=>{
  const target=new URL(url);
  if(target.protocol!=='https:'||target.username||target.password)throw Error('https_required');
  const req=https.get(target,{rejectUnauthorized:true},res=>{
   if([301,302,303,307,308].includes(res.statusCode)){
    res.resume();if(!remaining||!res.headers.location)return reject(Error('redirect_limit'));
    return resolve(downloadBytes(new URL(res.headers.location,target).href,remaining-1));
   }
   if(res.statusCode!==200){res.resume();return reject(Error('http_'+res.statusCode));}
   const chunks=[];let size=0;
   res.on('data',chunk=>{size+=chunk.length;if(size>20*1024*1024){res.destroy(Error('download_too_large'));return;}chunks.push(chunk);});
   res.on('error',reject);res.on('end',()=>resolve(Buffer.concat(chunks)));
  });
  req.setTimeout(30000,()=>req.destroy(Error('download_idle_timeout')));
  const timer=setTimeout(()=>req.destroy(Error('download_timeout')),120000);timer.unref();req.on('close',()=>clearTimeout(timer));req.on('error',reject);
 });
}
export async function main(args) {
 const [mode,...rest]=args;
 if(mode==='inspect'&&rest.length===1)return inspect(rest[0]);
 if(mode==='download'&&rest.length===4){
  const [url,out,sha,size]=rest;
  if(!/^[a-f0-9]{64}$/i.test(sha)||!/^\d+$/.test(size)||fs.existsSync(out))throw Error('invalid_download_arguments');
  const data=await downloadBytes(url);
  if(data.length!==Number(size)||createHash('sha256').update(data).digest('hex')!==sha.toLowerCase())throw Error('download_integrity_mismatch');
  fs.writeFileSync(out,data,{flag:'wx',mode:0o600});
  return {ok:true,bytes:data.length,sha256:sha.toLowerCase(),tls_verification:true};
 }
 if(mode==='run-logged'&&rest.length>=2){
  const directory=path.resolve(rest[0]),script=path.resolve(rest[1]);
  if(!fs.statSync(script).isFile()||! /\.(mjs|cjs|js)$/.test(script))throw Error('node_script_required');
  // Exclusive directory claim: never overwrite logs or silently repeat a command.
  fs.mkdirSync(path.dirname(directory),{recursive:true,mode:0o700});
  fs.mkdirSync(directory,{mode:0o700});
  fs.writeFileSync(path.join(directory,'started.json'),JSON.stringify({
    wrapper_pid:process.pid,started_at:new Date().toISOString(),script,
    recommended_timeout_seconds:600,retry_allowed:false
  }),{flag:'wx',mode:0o600});
  const stdout=path.join(directory,'stdout.txt'),stderr=path.join(directory,'stderr.txt');
  const out=fs.openSync(stdout,'wx',0o600);let err;
  // The host can terminate the wrapper while spawnSync is waiting. Never infer an exit code.
  const started=Date.now();let child;
  const pending={state:'outcome_unknown',final:false,ok:false,exit_code:null,elapsed_ms:null,
    started_at:new Date(started).toISOString(),wrapper_pid:process.pid,stdout,stderr,retry_allowed:false};
  fs.writeFileSync(path.join(directory,'result.json'),JSON.stringify(pending,null,2)+'\n',{flag:'wx',mode:0o600});
  try{
   err=fs.openSync(stderr,'wx',0o600);
   child=spawnSync(process.execPath,[script,...rest.slice(2)],{env:childEnvironment(),stdio:['ignore',out,err]});
  }finally{fs.closeSync(out);if(err!==undefined)fs.closeSync(err);}
  const result={...pending,state:child.status===null?'outcome_unknown':'exited',final:true,finished_at:new Date().toISOString(),ok:!child.error&&child.status===0,exit_code:child.status,signal:child.signal??null,error:child.error?.code??null,elapsed_ms:Date.now()-started,stdout,stderr,log_format:'raw_child_bytes',tls_verification:true,retry_allowed:false};
  fs.writeFileSync(path.join(directory,'result.tmp'),JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});
  fs.renameSync(path.join(directory,'result.tmp'),path.join(directory,'result.json'));
  process.exitCode=child.status??2;
  return result;
 }
 if(mode==='run'&&rest.length>=1){
  const script=path.resolve(rest[0]);
  if(!fs.statSync(script).isFile()||! /\.(mjs|cjs|js)$/.test(script))throw Error('node_script_required');
  const p=spawnSync(process.execPath,[script,...rest.slice(1)],{env:childEnvironment(),stdio:'inherit'});
  if(p.error)throw p.error;
  process.exitCode=p.status??1;return;
 }
 throw Error('Usage: inspect POINTER | download HTTPS_URL OUTPUT SHA256 BYTES | run NODE_SCRIPT [ARGS...] | run-logged NEW_LOG_DIR NODE_SCRIPT [ARGS...]');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{const result=await main(process.argv.slice(2));if(result)console.log(JSON.stringify(result).replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')));}
 catch(error){console.log(JSON.stringify({ok:false,error:error.code??error.message,stage:error.syscall??process.argv[2],path:error.path,log_dir:process.argv[2]==="run-logged"?process.argv[3]:undefined,retry_allowed:false}));process.exitCode=2;}
}
