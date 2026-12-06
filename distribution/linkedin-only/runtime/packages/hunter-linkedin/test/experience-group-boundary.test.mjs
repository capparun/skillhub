import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {readExperienceCards,mergeExperienceCards} from '../lib/section-read.js';
function fixture({ambiguous=false,unlinked=false}={}) {
 const root={};const group={parentElement:root};
 const header={href:'https://www.linkedin.com/company/sva/',innerText:'Student Veterans of America\n2 yrs',parentElement:group};
 const paragraphs=lines=>lines.map(innerText=>({innerText,closest:()=>null}));
 const hp=paragraphs(['Student Veterans of America','2 yrs']);hp.forEach(p=>p.parentElement=header);
 header.querySelectorAll=()=>hp;
 const role={innerText:'AmeriCorps VISTA Member\nNov 2013 - Oct 2014 · 1 yr',contains:()=>false};
 const ps=paragraphs(['AmeriCorps VISTA Member','Nov 2013 - Oct 2014 · 1 yr']);ps.forEach(p=>p.parentElement=role);
 role.querySelectorAll=()=>ps;
 const parent={parentElement:group,children:[role],innerText:role.innerText,querySelectorAll:()=>[],contains:n=>n===role};role.parentElement=parent;
 const second={...header,innerText:'Other Company\n3 yrs',querySelectorAll:()=>paragraphs(['Other Company','3 yrs'])};
 group.contains=n=>n===header||n===role||(ambiguous&&n===second);
 root.querySelectorAll=s=>s==='p'?(unlinked?[...hp,...ps]:ps):(unlinked?[]:(ambiguous?[header,second]:[header]));
 return runInNewContext('('+readExperienceCards.toString()+')()', {document:{querySelector:()=>root}});
}
test('unlinked role uses a unique employer header in its own ancestor group',()=>{
 const rows=fixture();assert.equal(rows.length,1);assert.equal(rows[0].company,'Student Veterans of America');assert.equal(rows[0].title,'AmeriCorps VISTA Member');
});
test('ambiguous ancestor employers are never chosen arbitrarily',()=>assert.equal(fixture({ambiguous:true}).length,0));

test('unlinked employer heading can own an unlinked role',()=>{const rows=fixture({unlinked:true});assert.equal(rows.length,1);assert.equal(rows[0].company,'Student Veterans of America');});
