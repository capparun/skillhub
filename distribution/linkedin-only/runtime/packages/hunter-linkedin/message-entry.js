import {cli,Strategy} from '@jackwener/opencli/registry';
import {inspectMessageEntry} from './lib/message-entry.js';
cli({site:'hunter-linkedin',name:'message-entry',access:'read',description:'Inspect only the target profile header Message link; never fill or send.',domain:'www.linkedin.com',browser:true,strategy:Strategy.UI,siteSession:'ephemeral',args:[{name:'profileUrl',type:'string',required:true,positional:true},{name:'expectedName',type:'string',required:true}],columns:['status','route','url'],func:async(page,args)=>{
  const target=new URL(args.profileUrl);
  if(target.protocol!=='https:' || target.hostname!=='www.linkedin.com' || !/^\/in\/[^/]+\/?$/.test(target.pathname)) throw new Error('需要精确 LinkedIn 主页 URL');
  await page.goto(args.profileUrl,{waitUntil:'domcontentloaded',timeout:60000});
  let result;
  for(let attempt=0;attempt<8;attempt++){
    result=await page.evaluate(inspectMessageEntry,args);
    if(!['recipient_not_verified','profile_header_not_found','message_entry_not_found'].includes(result.status)) break;
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  return [result];
}});
