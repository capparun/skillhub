// Read-only inspection must not invoke administrative tools. A missing service
// is a runtime state, not proof that task scheduling is allowed or forbidden.
export async function inspectWindowsEnvironment({probe=probeBridge}={}) {
  const evidence={endpoint:'http://127.0.0.1:19825/status',observed_at:new Date().toISOString(),
    launcher_checked:false,host_permission:'not_checked',account_status:'not_checked',scope:'bridge_state'};
  try {
    const live=await probe();
    if(!live)return {...evidence,status:'needs_start',running:false,bridge_ready:false,runtime_ready:false,
      next_action:'use_approved_installation_recovery'};
    const connectedProfiles=Array.isArray(live.profiles)?live.profiles.filter(p=>p.connected===true||p.extensionConnected===true):[];
    const connected=live.extensionConnected===true||connectedProfiles.length>0;
    return {...live,...evidence,status:connected?'ready':'needs_user_action',running:true,bridge_ready:true,
      runtime_ready:connected,ready:connected,action:'reuse',
      ...(connected?{}:{reason:'extension_not_connected',next_action:'connect_selected_chrome_profile'})};
  } catch(error) {
    return {...evidence,status:'failed',reason:'bridge_probe_failed',running:null,bridge_ready:false,
      runtime_ready:false,detail:error.message};
  }
}

export async function probeBridge() {
  const {get}=await import('node:http');
  return new Promise((resolve,reject)=>{
    const request=get('http://127.0.0.1:19825/status',{headers:{'X-OpenCLI':'1'}},response=>{
      let text='';
      response.on('data',chunk=>{text+=chunk;if(text.length>1024*1024)response.destroy(Error('Bridge status too large'));});
      response.on('error',reject);
      response.on('end',()=>{
        try {
          const data=JSON.parse(text);
          if(response.statusCode!==200||!data.ok||!Number.isSafeInteger(data.pid)||data.pid<1||!data.daemonVersion)throw Error('Unexpected service on bridge port');
          resolve({...data,status:'ready',ready:true});
        } catch(error){reject(error);}
      });
    });
    request.setTimeout(2000,()=>request.destroy(Error('Bridge probe timed out')));
    request.on('error',error=>error.code==='ECONNREFUSED'?resolve(null):reject(error));
  });
}

