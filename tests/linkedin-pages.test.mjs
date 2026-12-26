import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyLinkedinPages} from '../scripts/lib/linkedin-acceptance-guard.mjs';
const release={product:'soho-sourcing',version:'2.1.82'};
const serve=(change=s=>s)=>async url=>{
 const manual=url.endsWith('/manual');
 const body='<main><header>LinkedIn '+(manual?'使用手册':'人才寻访')+' v2.1.82</header><a href="/skills/linkedin/install">安装</a>'+
   (manual?'<a href="/skills/linkedin">介绍</a>复制示例 candidate-profile.v1':'<a href="/skills/linkedin/manual">手册</a>履历导出')+'</main>';
 return new Response(change(body,manual),{headers:{'content-type':'text/html'}});
};
test('both public pages must match the exact version and include user actions',async()=>{
 await verifyLinkedinPages(release,serve());
 for(const manual of [true,false]) for(const [from,to] of [['v2.1.82','v2.1.820'],['v2.1.82','v2.1.82-rc'],['v2.1.82','<script>v2.1.82</script>'],['/install','/missing'],[manual?'复制示例':'导出','']])
   await assert.rejects(verifyLinkedinPages(release,serve((html,m)=>manual===m?html.replace(from,to):html)),/Review and deploy/);
});
test('unavailable pages stop LinkedIn only',async()=>{
 const offline=async()=>{throw Error('offline')};
 await assert.rejects(verifyLinkedinPages(release,offline),/offline/);
 await verifyLinkedinPages({product:'other'},offline);
});
