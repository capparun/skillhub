import {spawnSync} from 'node:child_process';
import {readFileSync,realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const commands=[
 ['hunter-linkedin','identity-check','--target-url'],
 ['linkedin','profile-read','--profile-url'],
 ['linkedin','profile-experience','--diagnostics'],
 ['hunter-linkedin','profile-education','--diagnostics']
];
function requireState(condition,code){
 if(!condition)throw Object.assign(Error(code),{code});
}
function invoke(args,timeout){
 const {entry}=JSON.parse(readFileSync(new URL('../../cskh-linkedin/scripts/opencli-entry.json',import.meta.url),'utf8'));
 const result=spawnSync(process.execPath,[entry,...args],{encoding:'utf8',timeout,shell:false,maxBuffer:4*1024*1024,windowsHide:true});
 if(result.error)throw result.error;
 if(args.includes('--help')){
  requireState(result.status===0 && result.stdout.includes(args.slice(0,2).join(' ')),'command_unavailable');
  return result.stdout;
 }
 let envelope;
 try{envelope=JSON.parse(result.stdout);}catch{requireState(false,'command_result_unknown');}
 requireState(result.status===0 && envelope?.ok===true,envelope?.error?.code||'command_failed');
 return envelope.data;
}
export function smoke(args,run=invoke){
 const start=performance.now(),steps=[];
 let stage='arguments',profile,reads=0;
 const live=args[0]==='--live';
 const report=(ok,reason)=>({ok,mode:live?'self_read':'local',profile,reason,steps,platform_commands_attempted:reads,elapsed_ms:Math.round(performance.now()-start)});
 function call(name,argv,check,platform=false){
  stage=name;
  const begin=performance.now(),remaining=Math.floor(240000-(begin-start));
  const step={name,status:'failed'};steps.push(step);
  try{
   requireState(remaining>0,'budget_exhausted');
   if(platform)reads++;
   const data=run(argv,Math.min(90000,remaining));
   Object.assign(step,check(data),{status:'passed'});
   return data;
  }finally{step.elapsed_ms=Math.round(performance.now()-begin);}
 }
 try{
  requireState(!args.length||(live&&(args.length===1||(args.length===3&&args[1]==='--profile'&&/^[\w-]+$/.test(args[2])))),'invalid_arguments');
  for(const [site,cmd,flag] of commands)call('contract:'+cmd,[site,cmd,'--help'],help=>requireState(help.includes(flag)&&/Access:\s*read\b/i.test(help),'read_contract_missing'));
  call('profile list',['profile','list'],data=>{
   requireState(data?.daemonRunning===true&&!data.daemonStale&&Array.isArray(data.profiles),'bridge_unavailable');
   const ids=data.profiles.filter(p=>p.connected===true&&p.contextId).map(p=>p.contextId);
   requireState(ids.length,'no_connected_profile');
   profile=args[2]??(ids.length===1?ids[0]:undefined);
   if(live&&!profile)steps.at(-1).choices=ids;
   if(live)requireState(profile&&ids.includes(profile),profile?'profile_not_connected':'choose_profile');
   return {connected:ids.length};
  });
  if(!live)return report(true);
  const read=(index,params,check)=>{
   const [site,cmd]=commands[index];
   return call(cmd,['--profile',profile,site,cmd,'--window','background','--site-session','ephemeral','--keep-tab','false',...params,'-f','json'],check,true);
  };
  const me=read(0,['--target-url','https://www.linkedin.com/in/me/'],d=>{
   requireState(d?.logged_in===true&&typeof d.public_id==='string'&&/^[\p{L}\p{N}_-]+$/u.test(d.public_id)&&d.name?.trim(),'identity_unverified');
  });
  const home='https://www.linkedin.com/in/'+encodeURIComponent(me.public_id)+'/';
  const same=(value,target)=>{
   const u=new URL(value);
   requireState(u.origin==='https://www.linkedin.com'&&decodeURI(u.pathname).replace(/\/$/,'')===decodeURI(new URL(target).pathname).replace(/\/$/,''),'profile_mismatch');
  };
  read(1,['--profile-url',home],data=>{
   const row=Array.isArray(data)?data[0]:data;
   requireState(row?.name?.trim()&&row.profile_url,'profile_not_observed');
   same(row.profile_url,home);
   steps.at(-1).content_status=row.content_status??'unknown';
   requireState(row.content_status==='content_observed','profile_content_unverified');
  });
  for(const [index,section,field] of [[2,'experience','title'],[3,'education','school']]){
   read(index,['--profile-url',home,'--diagnostics','true'],d=>{
    const diag=d?.diagnostics;
    requireState(Array.isArray(d?.items)&&diag,'invalid_section');
    Object.assign(steps.at(-1),{count:d.items.length,business_status:d.status,coverage:d.coverage});
    if(Array.isArray(diag.rejected_rows)){
     steps.at(-1).rejected_count=diag.rejected_rows.length;
     steps.at(-1).rejection_codes=[...new Set(diag.rejected_rows.map(r=>r?.reason).filter(code=>typeof code==='string'&&/^[a-z_]{1,64}$/.test(code)))];
    }
    requireState(!diag.checkpoint&&!diag.login&&!diag.network_error_observed&&!diag.wait_timed_out&&!diag.loading_observed&&!diag.rejected_rows?.length,'section_incomplete');
    requireState(diag.page_href||diag.url,'section_url_missing');
    same(diag.page_href||diag.url,home+'details/'+section+'/');
    if(d.status==='empty_section')requireState(!d.items.length&&diag.empty_observed===true,'empty_unverified');
    else requireState(['ok','complete','likely_complete'].includes(d.status)&&!['partial','incomplete'].includes(d.coverage)&&d.items.length&&d.items.every(item=>item?.[field]?.trim()),'section_incomplete');
   });
  }
  return report(true);
 }catch(error){
  return report(false,{stage,code:String(error.code??'invalid_response').slice(0,80)});
 }
}
if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=smoke(process.argv.slice(2));
 console.log(JSON.stringify(result));
 process.exitCode=result.ok?0:2;
}
