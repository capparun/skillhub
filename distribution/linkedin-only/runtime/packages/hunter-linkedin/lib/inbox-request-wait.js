// OpenCLI 2.0.3 numeric waits settle on DOM stability, not elapsed seconds.
// Poll the *original upstream locator expression*, including its mailboxUrn
// fallback. Never replace request selection, navigate again, or retry a fetch.
export function withInboxRequestWait(upstream, {timeoutMs=35000, now=Date.now}={}) {
  if(!Number.isFinite(timeoutMs)||timeoutMs<=0)throw new RangeError('Invalid inbox wait budget');
  return async (page,args)=>{
    const wrapped=new Proxy(page,{get(target,key){
      const value=target[key];
      if(key!=='evaluate')return typeof value==='function'?value.bind(target):value;
      return async (expression,...params)=>{
        if(typeof expression!=='string'||!/^\(function findMessagingApiUrl\(/.test(expression))return value.call(target,expression,...params);
        const start=now();let observations=0;
        while(observations<Math.ceil(timeoutMs/1000)+1){
          const raw=await value.call(target,expression,...params);
          const result=raw&&typeof raw==='object'&&'session' in raw&&'data' in raw?raw.data:raw;
          observations++;
          if(result?.url||result?.loginRequired)return raw;
          if(!result||typeof result!=='object'||!Object.hasOwn(result,'url'))throw Object.assign(new Error('Invalid upstream inbox locator observation'),{code:'invalid_inbox_observation',exitCode:75});
          const remaining=timeoutMs-(now()-start);
          if(remaining<=0)break;
          // Object time explicitly sleeps; numeric wait may return immediately.
          await target.wait({time:Math.min(1,remaining/1000)});
        }
        throw Object.assign(new Error('LinkedIn inbox request not observed within budget; not an empty inbox'),{code:'inbox_not_ready',exitCode:75,details:{observations,elapsed_ms:now()-start}});
      };
    }});
    return upstream(wrapped,args);
  };
}
