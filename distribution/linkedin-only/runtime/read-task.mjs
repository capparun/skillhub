// One approved operation per task. Only the daemon is shared, never browser pages or authorization.
import {spawn} from 'node:child_process';
import {readFileSync,mkdtempSync,writeFileSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {withCommandBridge,startCommandBridge} from './command-bridge.mjs';
import {requireActive} from './packages/linkedin-workflow/src/review-state.mjs';
import {validateIdentityTarget} from './packages/hunter-linkedin/lib/identity-probe.js';

const entry=fileURLToPath(new URL('./opencli.mjs',import.meta.url));
const daemon=fileURLToPath(new URL('./node_modules/@jackwener/opencli/dist/src/daemon.js',import.meta.url));
const fail=code=>{throw Object.assign(Error(code),{code})};
const log=e=>process.stderr.write(JSON.stringify(e)+'\n');
const background=['--window','background','--site-session','ephemeral'];
const profileId=/^[a-zA-Z0-9_][\w-]{0,79}$/;
const people='https://www.linkedin.com/search/results/people/';

export function validateTask(task){
 const {profile,expected_public_id,operation,input}=task??{};
 if(typeof profile!=='string'||!profileId.test(profile))fail('invalid_profile');
 if(typeof expected_public_id!=='string'||!expected_public_id.trim()||/[\s/?#]/u.test(expected_public_id))fail('expected_public_id_required');
 if(operation==='search-plan'){
  if(input?.confirmed!==true||input.account?.profile!==profile||
    input.account.expected_profile_url!=='https://www.linkedin.com/in/'+expected_public_id+'/'||
    !input.account.expected_identity?.trim()||!input.queries?.length||!isAbsolute(input.directory??''))fail('invalid_confirmed_search');
 }else if(operation==='profile-read-batch'){
  if(!Array.isArray(input?.profile_urls)||!input.profile_urls.length||!isAbsolute(input.output??'')||
     !Number.isSafeInteger(input.limit)||input.limit<1||input.limit>input.profile_urls.length||
     input.profile_urls.some(url=>typeof url!=='string'||!url.startsWith('https://www.linkedin.com/in/')||validateIdentityTarget(url)!==url))fail('invalid_profile_batch');
 }else fail('unsupported_read_task');
 if(task.confirmed!==true||task.identity_target!==people)fail('confirmation_required');
}

async function invoke(args,pid,forward){
 const child=spawn(process.execPath,[entry,...args],{shell:false,windowsHide:true,
  env:{...process.env,HUNTER_LINKEDIN_TASK_PID:String(pid)},stdio:['ignore',forward?'inherit':'pipe','inherit']});
 let body='';
 if(!forward)child.stdout.setEncoding('utf8').on('data',chunk=>{body+=chunk});
 const status=await new Promise((resolve,reject)=>{
  child.once('error',reject);
  child.once('close',code=>resolve(code));
 });
 if(status===null)fail('command_result_unknown');
 if(forward)return status;
 let result;
 try{result=JSON.parse(body)}catch{fail('command_result_unknown')}
 if(status!==0||!result?.ok)fail(result?.error?.code||'identity_check_failed');
 return result.data;
}

export async function dispatchRead(task,state,run=invoke,active=requireActive){
 validateTask(task);
 const {profile,operation,input}=task;
 if(!state.profiles?.some(p=>p.contextId===profile&&(p.connected||p.extensionConnected)))fail('profile_not_connected');
 active(profile);
 const identity=await run(['--profile',profile,'hunter-linkedin','identity-check','--target-url',people,...background,'-f','json'],state.pid,false);
 if(identity?.logged_in!==true||identity.public_id!==task.expected_public_id||
    (operation==='search-plan'&&identity.name!==input.account.expected_identity))fail('identity_mismatch');
 active(profile);
 const dir=mkdtempSync(join(tmpdir(),'hunter-read-'));
 const file=join(dir,'input.json');
 try{
  writeFileSync(file,JSON.stringify(input),{flag:'wx',mode:0o600});
  const args=operation==='search-plan'?['hunter-linkedin','search-plan','--input',file]:
    ['--profile',profile,'hunter-linkedin','profile-read-batch','--input',file,...background,'--pacing','steady'];
  return await run([...args,'-f','json'],state.pid,true);
 }finally{
  try{unlinkSync(file)}catch(e){if(e.code!=='ENOENT')throw e}
  rmdirSync(dir);
 }
}

export async function readTask(args){
 if(args.length===1&&args[0]==='--help'){
  console.log('read-task --input task.json (identity-check + search-plan or profile-read-batch) | --check PROFILE (local profile list only)');
  return;
 }
 let forwarded=false;
 try{
  if(args.length!==2||!['--check','--input'].includes(args[0]))fail('invalid_arguments');
  const check=args[0]==='--check';
  const task=check?{profile:args[1]}:JSON.parse(readFileSync(args[1],'utf8'));
  if(!check)validateTask(task);
  if(!profileId.test(task.profile))fail('invalid_profile');
  const {resolveProfileContextId}=await import('./node_modules/@jackwener/opencli/dist/src/browser/profile.js');
  if(resolveProfileContextId(task.profile)!==task.profile)fail('explicit_context_required');
  requireActive(task.profile);
  const result=await withCommandBridge({expectedVersion:'2.1.0',start:()=>startCommandBridge({daemon}),
   onLifecycle:e=>log({...e,event:'task_bridge_lifecycle'}),run:async state=>{
    if(check){
     const data=await invoke(['profile','list'],state.pid,false);
     if(!data?.profiles?.some(p=>p.contextId===task.profile&&p.connected))fail('profile_not_connected');
     return 0;
    }
    return dispatchRead(task,state,(args,pid,forward)=>{
     if(forward)forwarded=true;
     return invoke(args,pid,forward);
    });
   }});
  process.exitCode=result.value;
  if(check)console.log(JSON.stringify({ok:true,profile:task.profile,platform_reads:0}));
 }catch(e){
  const error={ok:false,error:{code:e.code||'read_task_failed'},retry_allowed:false};
  if(forwarded)log(error);else console.log(JSON.stringify(error));
  process.exitCode=2;
 }
}
