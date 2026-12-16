import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {readProfilePage} from '../../../linkedin-compat.js';

function readIntro(lines) {
 const main={querySelectorAll:()=>[heading]};
 const intro={innerText:lines.join('\n'),parentElement:main,querySelectorAll:()=>[heading],querySelector:()=>null};
 const heading={innerText:lines[0],parentElement:intro};
 const document={querySelector:selector=>selector==='main [aria-label="Primary content"]'?main:null};
 return runInNewContext(`(${readProfilePage.toString()})()`,{document,window:{location:{href:'https://www.linkedin.com/in/sample/',origin:'https://www.linkedin.com',pathname:'/in/sample/'}}});
}

test('profile headline skips pronouns and connection degree, retaining the next visible line',()=>{
 for(const pronouns of ['She/Her','He / Him','They/Them']) {
  const row=readIntro(['Example Person',pronouns,'· 3rd','Senior Education Leader']);
  assert.equal(row.name,'Example Person');
  assert.equal(row.headline,'Senior Education Leader');
 }
});
test('counted and localized headings keep only visible section content',()=>{
 const main={querySelectorAll:()=>headings};
 const headings=['Example','Experience (3)','教育背景（2）','Experience Design'].map((innerText,i)=>{
  const h={innerText};
  h.parentElement={parentElement:main,innerText:innerText+'\nbody '+i,querySelectorAll:s=>s==='h1,h2'?[h]:[],querySelector:()=>null};
  return h;
 });
 const document={querySelector:()=>main};
 const row=runInNewContext(`(${readProfilePage.toString()})()`,{document,window:{location:{href:'https://www.linkedin.com/in/example/'}}});
 assert.equal(row.experience,'body 1');
 assert.equal(row.education,'body 2');
});
