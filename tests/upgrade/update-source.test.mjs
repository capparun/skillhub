import test from 'node:test';
import assert from 'node:assert/strict';
import {updateSource,compareProductVersions,assertUpdatePackage} from '../../distribution/linkedin-only/update-source.mjs';
const manifest={updateServerUrl:'https://hunterskill.zeabur.app'};
test('candidate installation preserves existing server and credential',()=>{
 assert.deepEqual(updateSource({previous:{serverUrl:'https://private.example/',updateCredential:'fixture'},manifest}),{serverUrl:'https://private.example',updateCredential:'fixture'});
});
test('missing receipt server uses shipped manifest without inventing pointer fields',()=>{
 assert.deepEqual(updateSource({previous:{serverUrl:null,updateCredential:'unbound'},manifest}),{serverUrl:manifest.updateServerUrl,updateCredential:null});
});
test('explicit server change never forwards old credential',()=>{
 assert.equal(updateSource({explicit:'https://new.example',previous:{serverUrl:'https://old.example',updateCredential:'fixture'},manifest}).updateCredential,null);
 assert.throws(()=>updateSource({explicit:'http://unsafe.example',manifest}));
 assert.throws(()=>updateSource({}));
});
test('candidate ahead of formal is local_newer, never a downgrade',()=>{
 assert.equal(compareProductVersions('2.1.23','2.1.21'),'local_newer');
 assert.equal(compareProductVersions('2.1.21','2.1.21'),'current');
 assert.equal(compareProductVersions('2.1.21','2.1.26'),'update_available');
 assert.throws(()=>compareProductVersions('unknown','2.1.21'));
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
test('actual updater --check recovers source without writing receipt or downgrading',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'updater-check-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const pkg=path.join(root,'packages','soho-sourcing');fs.mkdirSync(pkg,{recursive:true});fs.mkdirSync(path.join(root,'installations'));
 for(const file of ['update.mjs','update-source.mjs','package-root.mjs','process-distribution.mjs','target-distribution.mjs']) fs.copyFileSync(new URL('../../distribution/linkedin-only/'+file,import.meta.url),path.join(pkg,file));
 fs.writeFileSync(path.join(pkg,'distribution.json'),JSON.stringify({product:'soho-sourcing',...manifest}));
 const receipt=path.join(root,'installations','soho-sourcing.json');
 const original=JSON.stringify({product:'soho-sourcing',version:'2.1.23',serverUrl:null,skillTargets:[path.join(root,'skills')],stateTarget:root});fs.writeFileSync(receipt,original);
 const shim=path.join(root,'fetch-fixture.mjs');fs.writeFileSync(shim,`globalThis.fetch=async url=>{if(url!=='https://hunterskill.zeabur.app/api/releases/latest?product=soho-sourcing')throw Error('unexpected URL');return {ok:true,json:async()=>({version:'2.1.21'})}};`);
 const result=spawnSync(process.execPath,['--import',shim,path.join(pkg,'update.mjs'),'--check'],{encoding:'utf8',env:{...process.env,HUNTER_STATE_DIR:root}});
 assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/高于正式渠道/);assert.match(result.stdout,/不降级/);assert.doesNotMatch(result.stdout,/已是最新/);assert.equal(fs.readFileSync(receipt,'utf8'),original);
});

test('downloaded package must match checked product and version before installation',()=>{
 assert.doesNotThrow(()=>assertUpdatePackage({product:'soho-sourcing',version:'2.1.26'},'soho-sourcing','2.1.26'));
 assert.throws(()=>assertUpdatePackage({product:'soho-sourcing',version:'2.1.21'},'soho-sourcing','2.1.26'));
 assert.throws(()=>assertUpdatePackage({product:'other',version:'2.1.26'},'soho-sourcing','2.1.26'));
});
