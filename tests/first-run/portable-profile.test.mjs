import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {mergeCandidates} from '../../distribution/linkedin-only/runtime/packages/core/utils/merge-candidates.js';

const root=fileURLToPath(new URL('../../distribution/linkedin-only/',import.meta.url));
test('distributed instructions and runtime have no customer-specific destination',()=>{
  function scan(dir) {
    for(const entry of readdirSync(dir,{withFileTypes:true})) {
      if(entry.name==='node_modules'||entry.isSymbolicLink()) continue;
      const path=join(dir,entry.name);
      if(entry.isDirectory()) scan(path);
      else if(/\.(md|txt|json|[cm]?js)$/i.test(path))
        assert.doesNotMatch(readFileSync(path,'utf8').match(/gllue|谷露|laowaihere|\/crm\/candidate\/detail/i)?.[0]??'',/./,path);
    }
  }
  scan(root);
});
const person={name:'A',company:'B',title:'C'};
const count=(a,b)=>mergeCandidates([[a],[b]]).candidates.length;
for(const channel of ['gllue','another-store']){
  test(channel+' only merges identical scoped record links',()=>{
    const row={...person,channel,profileUrl:'https://one.example/crm/candidate/detail?id=42'};
    assert.equal(count(row,{...row}),1);
    for(const other of [
      {profileUrl:row.profileUrl+'3'}, {profileUrl:row.profileUrl.replace('one','two')},
      {channel:'linkedin'}, {sources:['linkedin',channel]}, {profileUrl:null}
    ]) assert.equal(count(row,{...row,...other}),2);
    for(const profileUrl of [null,'bad','https://one.example/list','https://one.example/list?id=1&id=2']){
      const invalid={...row,profileUrl};
      assert.equal(count(invalid,invalid),2);
    }
  });
}
test('LinkedIn tracking parameters do not split a profile',()=>{
  const a={name:'A',channel:'linkedin',profileUrl:'https://www.linkedin.com/in/a/'};
  assert.equal(count(a,{...a,profileUrl:a.profileUrl+'?trk=x'}),1);
});
