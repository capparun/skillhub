import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {readExperienceCards,mergeExperienceCards} from '../lib/section-read.js';
import {experienceHeaderEvidence} from '../lib/profile-evidence.js';
function fixture({ambiguous=false,unlinked=false,school=false,scopeText='Student Veterans of America\n2 yrs\nAmeriCorps VISTA Member\nNov 2013 - Oct 2014 · 1 yr'}={}) {
 const root={};const group={parentElement:root,innerText:scopeText};
 const header={href:school?'https://www.linkedin.com/school/123/':'https://www.linkedin.com/company/sva/',innerText:'Student Veterans of America\n2 yrs',parentElement:group};
 const paragraphs=lines=>lines.map(innerText=>({innerText,closest:()=>null}));
 const hp=paragraphs(['Student Veterans of America','2 yrs']);hp.forEach(p=>p.parentElement=header);
 header.querySelectorAll=()=>hp;
 const role={href:school?header.href:undefined,innerText:'AmeriCorps VISTA Member\nNov 2013 - Oct 2014 · 1 yr',contains:()=>false};
 const ps=paragraphs(['AmeriCorps VISTA Member','Nov 2013 - Oct 2014 · 1 yr']);ps.forEach(p=>p.parentElement=role);
 role.querySelectorAll=()=>ps;
 const parent={parentElement:group,children:[role],innerText:role.innerText,querySelectorAll:()=>[],contains:n=>n===role};role.parentElement=parent;
 const second={...header,innerText:'Other Company\n3 yrs',querySelectorAll:()=>paragraphs(['Other Company','3 yrs'])};
 group.contains=n=>n===header||n===role||(ambiguous&&n===second);
 root.querySelectorAll=s=>s==='p'?(unlinked?[...hp,...ps]:ps):(unlinked?[]:school?(s.includes('/school/')?[header,role]:[]):(ambiguous?[header,second]:[header]));
 return runInNewContext('('+readExperienceCards.toString()+')()', {document:{querySelector:()=>root}});
}
test('unlinked role uses a unique employer header in its own ancestor group',()=>{
 const rows=fixture();assert.equal(rows.length,1);assert.equal(rows[0].company,'Student Veterans of America');assert.equal(rows[0].title,'AmeriCorps VISTA Member');
 assert.equal(rows[0].group_evidence.method,'shared_dom_ancestor');assert.equal(rows[0].group_evidence.scope_contains_headers,true);
 assert.match(rows[0].group_evidence.scope_excerpt,/Student Veterans of America.*AmeriCorps VISTA Member/);
});
test('ambiguous ancestor employers are never chosen arbitrarily',()=>assert.equal(fixture({ambiguous:true}).length,0));

test('unlinked employer heading can own an unlinked role',()=>{const rows=fixture({unlinked:true});assert.equal(rows.length,1);assert.equal(rows[0].company,'Student Veterans of America');});

test('school-linked employer and role use the same card boundaries as company links',()=>{
 const rows=fixture({school:true});
 assert.equal(rows.length,1);
 assert.deepEqual([rows[0].title,rows[0].company,rows[0].date_range],
   ['AmeriCorps VISTA Member','Student Veterans of America','Nov 2013 - Oct 2014']);
});

test('truncated group evidence cannot claim fields match',()=>{
 const scopeText='Student Veterans of America\n2 yrs\n'+'long description '.repeat(300)+'\nAmeriCorps VISTA Member\nNov 2013 - Oct 2014 · 1 yr';
 const [row]=fixture({scopeText});
 assert.equal(row.group_evidence.scope_excerpt.length,3000);
 assert.equal(row.group_evidence.scope_contains_headers,false);
 assert.equal(experienceHeaderEvidence(row,scopeText,true).verdict,'needs_comparison');
});
