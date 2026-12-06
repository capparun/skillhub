import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
const decode=s=>s.replaceAll('&quot;','"').replaceAll('&apos;',"'").replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&');
export function taskXml({sid,node,daemon}) {
  if(!/^S-1-[\d-]+$/.test(sid)||[node,daemon].some(s=>!path.win32.isAbsolute(s)||/[\r\n\x00"]/.test(s)))throw Error('Invalid task identity or path');
  return `<?xml version="1.0" encoding="UTF-16"?><Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><Principals><Principal id="Author"><UserId>${escape(sid)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals><Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><ExecutionTimeLimit>PT0S</ExecutionTimeLimit></Settings><Actions Context="Author"><Exec><Command>${escape(node)}</Command><Arguments>${escape('"'+daemon+'"')}</Arguments></Exec></Actions></Task>`;
}
export function inspectTask(xml,{sid,node,daemon}) {
  if(/<!DOCTYPE|<!ENTITY/i.test(xml))return 'unrecognized';
  const values=tag=>[...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`,'g'))].map(m=>decode(m[1].trim()));
  const equal=(tag,value)=>{const v=values(tag);return v.length===1&&v[0]===value;};
  if(values('Actions').length!==1 || values('Actions')[0].replace(/<Exec(?:\s[^>]*)?>[\s\S]*?<\/Exec>/g,'').trim() || !equal('MultipleInstancesPolicy','IgnoreNew'))return 'unrecognized';
  if(!equal('UserId',sid)||!equal('LogonType','InteractiveToken')||!equal('RunLevel','LeastPrivilege')||values('Exec').length!==1||/<ComHandler\b/.test(xml))return 'unrecognized';
  if(!equal('Arguments','"'+daemon+'"'))return 'installation_path_mismatch';
  if(!equal('Command',node))return 'node_path_mismatch';
  return 'matched';
}
export function registerAndStartTask({runtime,node=process.execPath,systemRoot=process.env.SystemRoot,run=spawnSync,io=fs,tempRoot=os.tmpdir()}={}) {
  if(!systemRoot)return {status:'needs_user_action',reason:'windows_system_root_missing'};
  const tool=name=>path.win32.join(systemRoot,'System32',name+'.exe');
  const invoke=(name,args)=>{
    const r=run(tool(name),args,{windowsHide:true,timeout:10000,maxBuffer:2*1024*1024});
    const output=b=>Buffer.isBuffer(b)?b.toString((b[0]===255&&b[1]===254)||b[1]===0?'utf16le':'utf8').replace(/^\uFEFF/,''):String(b||'');
    return {...r,stdout:output(r.stdout),stderr:output(r.stderr)};
  };
  const evidence=r=>({exit_code:r.status??null,error_code:r.error?.code??null,stderr:String(r.stderr||r.error?.message||'').slice(0,1200)});
  const failure=(r,reason,taskName)=>{
    const text=String(r.stderr||'')+' '+String(r.error?.message||'');
    const blocked=/program\s+blacklist/i.test(text);
    const denied=r.error?.code==='EPERM'||r.error?.code==='EACCES'||(r.status>>>0)===0x80070005;
    return {status:'needs_user_action',reason:blocked?'host_policy_blocked':denied?'startup_permission_denied':reason,
      task_name:taskName,diagnostic:evidence(r),host_block_observed:blocked,
      next_action:blocked||denied?'contact_host_administrator_no_retry':'stop_and_report',retry_allowed:false};
  };
  const identity=invoke('whoami',['/user','/fo','csv','/nh']);
  const sid=identity.stdout.match(/\bS-1-\d+(?:-\d+)+\b/)?.[0];
  if(identity.error||identity.status!==0||!sid)return {status:'needs_user_action',reason:'windows_identity_unavailable'};
  const daemon=path.win32.join(runtime,'node_modules','@jackwener','opencli','dist','src','daemon.js');
  if(!io.existsSync(daemon))return {status:'failed',reason:'packaged_daemon_missing'};
  const name='Hunter-LinkedIn-Bridge-'+sid;
  const query=invoke('schtasks',['/Query','/TN',name,'/XML','/HRESULT']);
  if(query.error)return failure(query,'task_query_failed',name);
  if(query.status===0){
    const state=inspectTask(query.stdout,{sid,node,daemon});
    if(state==='node_path_mismatch') {
      // Same user, privilege and daemon path already verified. Only refresh Node.
      const changed=invoke('schtasks',['/Change','/TN',name,'/TR','"'+node+'" "'+daemon+'"','/HRESULT']);
      if(changed.error||changed.status!==0)return failure(changed,'task_node_update_failed',name);
      const verified=invoke('schtasks',['/Query','/TN',name,'/XML','/HRESULT']);
      if(verified.error||verified.status!==0||inspectTask(verified.stdout,{sid,node,daemon})!=='matched')return {status:'failed',reason:'task_update_unverified',task_name:name};
    } else if(state!=='matched')return {status:'needs_user_action',reason:state,task_name:name,next_action:'repair_registered_task_from_installer'};
  } else {
    // HRESULT ERROR_FILE_NOT_FOUND only. Access denied must never imply absence.
    if((query.status>>>0)!==0x80070002)return failure(query,'task_query_denied_or_failed',name);
    const folder=io.mkdtempSync(path.join(tempRoot,'hunter-bridge-'));
    const xmlFile=path.join(folder,'task.xml');
    try {
      io.writeFileSync(xmlFile,'\uFEFF'+taskXml({sid,node,daemon}),{encoding:'utf16le'});
      const created=invoke('schtasks',['/Create','/TN',name,'/XML',xmlFile,'/HRESULT']);
      if(created.error||created.status!==0)return failure(created,'task_registration_failed',name);
    } finally {io.rmSync(folder,{recursive:true,force:true});}
  }
  const started=invoke('schtasks',['/Run','/TN',name,'/HRESULT']);
  if(started.error||started.status!==0)return failure(started,'task_start_failed',name);
  return {status:'starting',task_name:name,next_action:'check_status_do_not_restart'};
}
