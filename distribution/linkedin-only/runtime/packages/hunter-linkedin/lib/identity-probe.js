const fail=code=>{throw Object.assign(Error(code),{code});};
export function validateIdentityTarget(value){
 let url;try{url=new URL(value);}catch{fail('invalid_identity_target');}
 // Profile slugs may be non-ASCII (e.g. /in/妍-王-a52634337/) or percent-encoded.
 if(url.origin!=='https://www.linkedin.com'||url.username||url.password||url.search||url.hash||!/^\/(?:in\/[^/?#]+\/|company\/[^/?#]+\/|search\/results\/people\/|messaging\/)$/.test(url.pathname))fail('invalid_identity_target');
 return url.href;
}
export async function probeIdentity(page,target){
 const enabled=process.env.HUNTER_IDENTITY_TIMING==='1';
 const timings={};
 const started=performance.now();
 const measure=async(stage,run)=>{
  if(!enabled)return run();
  const before=performance.now();
  try{return await run();}
  finally{timings[stage]=Math.round(performance.now()-before);}
 };
 try{
  return await readIdentity(page,target,measure,enabled ? timings : null);
 }finally{
  if(enabled)console.error(JSON.stringify({event:'identity_timing',...timings,elapsed_ms:Math.round(performance.now()-started)}));
 }
}
async function readIdentity(page,target,measure,timings){
 target=validateIdentityTarget(target);
 const cookies=await measure('cookies_ms',()=>page.getCookies({url:'https://www.linkedin.com'}));
 if(!cookies.some(c=>c.name==='li_at'&&c.value))fail('not_logged_in');
 const current=await measure('context_ms',()=>page.evaluate('({origin:location.origin,path:location.pathname})'));
 if(current?.origin!=='https://www.linkedin.com')await measure('navigation_and_settle_ms',()=>page.goto(target,{waitUntil:'domcontentloaded',timeout:60000}));
 else if(/^\/(login|checkpoint|authwall)(\/|$)/.test(current.path))fail('login_required');
 const result=await measure('identity_request_ms',()=>page.evaluate(`(async()=>{
  if(location.origin!=='https://www.linkedin.com'||/^\\/(login|checkpoint|authwall)(\\/|$)/.test(location.pathname))return {error:'login_required'};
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
  for(const key of ['headers_ms','body_ms','parse_ms']){
   const ms=result.phases[key];
   if(Number.isSafeInteger(ms)&&ms>=0)timings[key]=ms;
  }
 }
 return {logged_in:true,public_id:result.public_id,name:result.name};
}
