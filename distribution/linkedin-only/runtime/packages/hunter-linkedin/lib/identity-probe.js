const fail=code=>{throw Object.assign(Error(code),{code});};
export function validateIdentityTarget(value){
 let url;try{url=new URL(value);}catch{fail('invalid_identity_target');}
 // Profile slugs may be non-ASCII (e.g. /in/妍-王-a52634337/) or percent-encoded.
 if(url.origin!=='https://www.linkedin.com'||url.username||url.password||url.search||url.hash||!/^\/(?:in\/[^/?#]+\/|company\/[^/?#]+\/|search\/results\/people\/|messaging\/)$/.test(url.pathname))fail('invalid_identity_target');
 return url.href;
}
export async function probeIdentity(page,target,{budgetMs=90000,progress=false,now=()=>performance.now()}={}){
 const enabled=process.env.HUNTER_IDENTITY_TIMING==='1';
 const timings={};
 const started=now();
 const elapsed=()=>Math.round(now()-started);
 let stageName, completed=false;
 const measure=async(stage,run)=>{
  const remaining=Math.min(budgetMs-elapsed(),stage==="navigation_ms"?60000:Infinity);
  if(remaining<=0)fail('identity_budget_exhausted');
  stageName=stage;
  // Persist the stage before dispatch: OpenCLI may exit before finally runs.
  if(progress)console.error(JSON.stringify({event:'identity_stage',stage,elapsed_ms:elapsed(),remaining_ms:remaining}));
  const before=now();
  // OpenCLI goto does not enforce a timeout option. Stop dispatching on
  // expiry; a local timer cannot establish that the browser stopped.
  let timer;
  const expired=()=>Object.assign(Error('command_result_unknown: identity deadline '+stage),
    {code:'command_result_unknown',exitCode:75,recovery:{execution_state:'unknown',retry_allowed:false}});
  try{
   const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(expired()),remaining);});
   const value=await Promise.race([run(),deadline]);
   if(now()-before>=remaining)throw expired();
   return value;
  }finally{
   clearTimeout(timer);
   timings[stage]=Math.round(now()-before);
   if(stage==='navigation_ms')timings.navigation_and_settle_ms=timings[stage];

  }
 };
 try{
  const identity=await readIdentity(page,target,measure,enabled ? timings : null);
  if(elapsed()>=budgetMs)fail('identity_budget_exhausted');
  completed=true;
  return identity;
 }finally{
  if(enabled||progress)console.error(JSON.stringify({event:'identity_timing',...timings,elapsed_ms:elapsed(),last_stage:stageName,completed}));
 }
}
async function readIdentity(page,target,measure,timings){
 target=validateIdentityTarget(target);
 const cookies=await measure('cookies_ms',()=>page.getCookies({url:'https://www.linkedin.com'}));
 if(!cookies.some(c=>c.name==='li_at'&&c.value))fail('not_logged_in');
 const current=await measure('context_ms',()=>page.evaluate('({origin:location.origin,path:location.pathname})'));
 if(current?.origin!=='https://www.linkedin.com'){
  await measure('navigation_ms',()=>page.goto(target,{waitUntil:'none'}));
 }else if(/^\/(login|checkpoint|authwall)(\/|$)/.test(current.path))fail('login_required');
 const result=await measure('identity_request_ms',()=>page.evaluate(`(async()=>{
  if(location.origin!=='https://www.linkedin.com')return {error:'identity_document_unconfirmed'};
  if(/^\\/(login|checkpoint|authwall)(\\/|$)/.test(location.pathname))return {error:'login_required'};
  const cookie=(document.cookie.split('; ').find(c=>c.startsWith('JSESSIONID='))||'').slice('JSESSIONID='.length);
  const csrf=cookie.replace(/^"|"$/g,'');if(!csrf)return {error:'not_logged_in'};
  const timed=${Boolean(timings)};
  const start=timed?performance.now():0;
  const response=await fetch('/voyager/api/me',{credentials:'include',headers:{'csrf-token':csrf,Accept:'application/json'}});
  const headers=timed?performance.now():0;
  if(response.status===401||response.status===403)return {error:'not_logged_in'};
  if(!response.ok)return {error:'identity_probe_failed'};
  const body=timed?await response.text():null;
  const received=timed?performance.now():0;
  const data=timed?JSON.parse(body):await response.json(),mini=data?.miniProfile;
  const parsed=timed?performance.now():0;
  if(!mini?.publicIdentifier)return {error:'identity_unconfirmed'};
  const first=mini.firstName?.text??mini.firstName??'',last=mini.lastName?.text??mini.lastName??'';
  const phases=timed?{headers_ms:Math.round(headers-start),body_ms:Math.round(received-headers),parse_ms:Math.round(parsed-received)}:undefined;
  return {phases,logged_in:true,public_id:String(mini.publicIdentifier),name:String(first+' '+last).trim()};
 })()`));
 if(result?.error)fail(result.error);
 if(result?.logged_in!==true||!result.public_id||!result.name)fail('identity_unconfirmed');
 if(timings && result.phases){
  // Residual includes scheduling and serialization, not just transport.
  for(const key of ['headers_ms','body_ms','parse_ms']){
   const ms=result.phases[key];
   if(Number.isSafeInteger(ms)&&ms>=0)timings[key]=ms;
  }
  const inside=timings.headers_ms+timings.body_ms+timings.parse_ms;
  if(Number.isSafeInteger(inside)){
   timings.browser_fetch_parse_ms=inside;
   timings.identity_other_ms=Math.max(0,timings.identity_request_ms-inside);
  }
 }
 return {logged_in:true,public_id:result.public_id,name:result.name};
}
