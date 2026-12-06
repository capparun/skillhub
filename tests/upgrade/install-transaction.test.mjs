import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {installationTransaction} from '../../distribution/linkedin-only/install-transaction.mjs';
for(const commit of [false,true])test(`runtime, three Skills and receipt stay consistent (commit=${commit})`,()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'install-transaction-'));
 try{
 const tx=installationTransaction(),dirs=['runtime','workbuddy','claude','agents'];
 for(const name of dirs){const dest=path.join(root,name),backup=dest+'.old';fs.mkdirSync(dest);fs.writeFileSync(path.join(dest,'version'),'old');fs.renameSync(dest,backup);fs.mkdirSync(dest);fs.writeFileSync(path.join(dest,'version'),'new');tx.directory(dest,backup);}
 const receipt=path.join(root,'receipt.json');fs.writeFileSync(receipt,'old');tx.file(receipt);fs.writeFileSync(receipt,'new');
 const fresh=path.join(root,'new-helper.mjs');tx.file(fresh);fs.writeFileSync(fresh,'new');
 if(commit)tx.commit();const r=tx.rollback();assert.equal(r.status,commit?'not_needed':'completed');
 for(const name of dirs)assert.equal(fs.readFileSync(path.join(root,name,'version'),'utf8'),commit?'new':'old');
 assert.equal(fs.readFileSync(receipt,'utf8'),commit?'new':'old');assert.equal(fs.existsSync(fresh),commit);
 assert.equal(tx.rollback().status,'not_needed');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
