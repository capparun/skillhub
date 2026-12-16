import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {buildProfileExtractionScript,normalizeRow} from '../profile-read-batch.js';

function extract(lines) {
 const intro={innerText:lines.join('\n'),querySelectorAll:()=>[]};
 const heading={innerText:lines[0],textContent:lines[0],closest:()=>intro};
 const document={querySelector:s=>s==='main h1, main h2'?heading:null,querySelectorAll:()=>[],body:intro};
 return runInNewContext(buildProfileExtractionScript(),{document,window:{location:{href:'https://www.linkedin.com/in/sample/'}}});
}
test('batch extracts a single-word location before Contact info, not mutual connections',()=>{
 const row=extract(['Example Person','He/Him','· 1st','Experienced Educator','Singapore','·','Contact info','University','Sophia, Yuhan and 19 other mutual connections']);
 assert.equal(row.headline,'Experienced Educator');assert.equal(row.location,'Singapore');
});
test('short headlines are retained; unknown location stays empty',()=>{
 const short=extract(['Example Person','She/Her','· 2nd','Teacher','Reading, England','·','Contact info']);
 assert.equal(short.headline,'Teacher');assert.equal(short.location,'Reading, England');
 const missing=extract(['Example Person','They/Them','Teacher','Contact info','Sophia, Yuhan and 19 other mutual connections']);
 assert.equal(missing.headline,'');assert.equal(missing.location,'');assert.equal(missing.identity_unclassified,'Teacher');
 assert.equal(normalizeRow(missing,'https://www.linkedin.com/in/sample/').identity_unclassified,'Teacher');
 const locationOnly=extract(['Example Person','Singapore','Contact info']);
 assert.equal(locationOnly.headline,'');assert.equal(locationOnly.location,'');assert.equal(locationOnly.identity_unclassified,'Singapore');
 const noContact=extract(['Example Person','Teacher','Sophia, Yuhan and 19 other mutual connections']);
 assert.equal(noContact.location,'');
});

test('localized headings, standalone degree, contact and footer controls stay out of batch fields',()=>{
 for(const [a,x,e,c] of [['简介','工作经历','教育背景','联系方式'],['簡介','工作經歷','學歷','聯絡資料'],['About','Experience','Education','Contact info'],['About','Experience (3)','Education（2）','Contact info']]){
  const intro={innerText:['Example Person','3 度 +','Teacher','London',c,'Example Corp'].join('\n'),querySelectorAll:()=>[]};
  const headings=[a,x,e].map((innerText,i)=>({innerText,closest:()=>({innerText:[innerText,'body '+i,'显示全部 3 项'].join('\n')})}));
  const document={querySelector:()=>({innerText:'Example Person',closest:()=>intro}),querySelectorAll:s=>s.includes('h2')?headings:[],body:intro};
  const row=runInNewContext(buildProfileExtractionScript(),{document,window:{location:{href:'https://www.linkedin.com/in/example/'}}});
  assert.deepEqual([row.headline,row.location,row.about,row.experience,row.education],['Teacher','London','body 0','body 1','body 2']);
 }
});
