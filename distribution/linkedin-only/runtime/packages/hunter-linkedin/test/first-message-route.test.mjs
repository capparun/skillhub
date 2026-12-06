import test from 'node:test';
import assert from 'node:assert/strict';
import {executeFirstMessageSafe} from '../first-message-safe.js';
const args={profileUrl:'https://www.linkedin.com/in/test/',expectedName:'Test Person',message:'hello',send:false};
for(const mode of ['thread','history']) test(`existing ${mode} never fills or sends`,async()=>{
 const values= mode==='thread' ? [{status:'entry_observed',route:'existing_thread',url:'https://www.linkedin.com/messaging/thread/abc/'}] : [{status:'entry_observed',route:'compose',url:'https://www.linkedin.com/messaging/compose/?recipient=abc'},'https://www.linkedin.com/messaging/compose/?recipient=abc',{recipientName:'Test Person',connectionDegree:'1st degree connection',editorVisible:true,sendButtonVisible:true,historyObserved:true}];
 const page={goto:async()=>{},evaluate:async()=>values.shift(),fillText:async()=>{throw Error('must not fill')}};
 const result=await executeFirstMessageSafe(page,args);
 assert.equal(result[0].status,'existing_thread_requires_safe_send');assert.equal(result[0].sent,false);
});
