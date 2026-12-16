// Numeric page waits may settle on DOM stability before the messaging request appears.
// Poll the *original upstream locator expression*, including its mailboxUrn
// fallback. Never replace request selection, navigate again, or retry a fetch.
export function withInboxRequestWait(upstream, {timeoutMs=35000, now=Date.now,onTiming}={}) {
  if(!Number.isFinite(timeoutMs)||timeoutMs<=0)throw new RangeError('Invalid inbox wait budget');
  const hasInitialWait = /await page\.goto\(MESSAGING_URL\);\s*await page\.wait\(10\);/.test(String(upstream));
  return async (page,args)=>{
    let locatorStarted = false;
    const started=now();
    const timing={navigation_ms:0,locator_ms:0,locator_observations:0,read_ms:0};
    const measure=async (field, operation)=>{
      const phaseStarted=now();
      try{return await operation();}
      finally{timing[field]+=now()-phaseStarted;}
    };
    const wrapped=new Proxy(page,{get(target,key){
      const value=target[key];
      // The locator already waits for the actual request; skip the pinned
      // upstream initial delay so ready inboxes can return immediately.
      if (key === 'wait' && hasInitialWait && !locatorStarted) {
        return (condition, ...args) => condition === 10 ? Promise.resolve() : value.call(target, condition, ...args);
      }
      if(key==='goto'&&onTiming)return (...args)=>measure('navigation_ms',()=>value.apply(target,args));
      if(key!=='evaluate')return typeof value==='function'?value.bind(target):value;
      return async (expression,...params)=>{
        const evaluate=()=>value.call(target,expression,...params);
        if(typeof expression!=='string'||!/^\(function findMessagingApiUrl\(/.test(expression)){
          return onTiming&&typeof expression==='string'&&/^\(async function fetchMessagingApi\(/.test(expression)
            ?measure('read_ms',evaluate):evaluate();
        }
        locatorStarted = true;
        const start=now();let observations=0;
        try {
          while(observations<Math.ceil(timeoutMs/1000)+1){
            const raw=await evaluate();
            const result=raw&&typeof raw==='object'&&'session' in raw&&'data' in raw?raw.data:raw;
            observations++;
            timing.locator_observations++;
            if(result?.url||result?.loginRequired)return raw;
            if(!result||typeof result!=='object'||!Object.hasOwn(result,'url'))throw Object.assign(new Error('Invalid upstream inbox locator observation'),{code:'invalid_inbox_observation',exitCode:75});
            const remaining=timeoutMs-(now()-start);
            if(remaining<=0)break;
            // Object time explicitly sleeps; numeric wait may return immediately.
            await target.wait({time:Math.min(1,remaining/1000)});
          }
          throw Object.assign(new Error('LinkedIn inbox request not observed within budget; not an empty inbox'),{code:'inbox_not_ready',exitCode:75,details:{observations,elapsed_ms:now()-start}});
        } finally { timing.locator_ms+=now()-start; }
      };
    }});
    if(!onTiming)return upstream(wrapped,args);
    try{return await upstream(wrapped,args);}
    finally{onTiming({...timing,elapsed_ms:now()-started});}
  };
}
