import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {mergeExperienceCards,reconcileExperienceFrames,readExperienceCards} from '../lib/section-read.js';
function extract(headers) {
 const links=headers.map(lines=>{
  const node={href:'https://www.linkedin.com/company/sample/',innerText:lines.join('\n'),contains:()=>false};
  node.querySelectorAll=()=>lines.map(innerText=>({innerText,closest:()=>node}));
  node.parentElement={children:[node],innerText:node.innerText,querySelectorAll:()=>[node]};
  return node;
 });
 const root={querySelectorAll:s=>s==='p'?links.flatMap(n=>n.querySelectorAll()):links};
 return runInNewContext('('+readExperienceCards.toString()+')()', {document:{querySelector:()=>root}});
}
test('single-month role retains explicit month without inventing an end date',()=>{
 const rows=extract([['Macfarlanes','4 yrs 9 mos'],['Vacation Scheme','Apr 2022 · 1 mo']]);
 assert.equal(rows.length,1);assert.equal(rows[0].title,'Vacation Scheme');assert.equal(rows[0].company,'Macfarlanes');
 assert.equal(rows[0].date_range,'Apr 2022');assert.equal(rows[0].start_date,'Apr 2022');assert.equal(rows[0].end_date,'');
});
test('employment label in group tenure does not hide grouped employer',()=>{
 const rows=extract([['Osage Food Products','Full-time · 2 yrs 9 mos'],['Document Compliance Manager','Apr 2024 - Apr 2025 · 1 yr 1 mo']]);
 assert.equal(rows.length,1);assert.equal(rows[0].company,'Osage Food Products');
});
test('normal grouped date ranges still retain both endpoints',()=>{
 const row=extract([['Company','2 yrs'],['Teacher','Jan 2020 - Jan 2022 · 2 yrs']])[0];
 assert.equal(row.start_date,'Jan 2020');assert.equal(row.end_date,'Jan 2022');
});

test('self-employed role never inherits a nearby grouped employer',()=>{
 const rows=extract([['Macfarlanes','4 yrs 9 mos'],['Pianist','Self-employed','Jan 2010 - Oct 2021 · 11 yrs 10 mos']]);
 assert.equal(rows.length,1);
 assert.equal(rows[0].company,'');
 assert.equal(rows[0].employment_type,'Self-employed');
 assert.equal(rows[0].title,'Pianist');
});

test('localized independent role survives merge and virtualized first frame without guessed company',()=>{
 const [row]=extract([['Designer','自雇','2019 年 1 月 - 2023 年 10 月']]);
 assert.equal(row.company,'');
 assert.equal(row.employment_type,'自雇');
 assert.equal(mergeExperienceCards([row],[row],'url').length,1);
 const frame=reconcileExperienceFrames({rows:[row],dates:[row.date_range]},[],[],'url');
 assert.equal(frame.items.length,1);
 assert.deepEqual(frame.diagnostic.unmatched_dates,[]);
 assert.throws(()=>mergeExperienceCards([],[{...row,employment_type:'合同'}],'url'));
 assert.throws(()=>mergeExperienceCards([],[{...row,evidence_lines:[]}],'url'));
});

test('localized dates and tenure keep grouped experience with its employer',()=>{
 const [row]=extract([['Company','2 年 3 个月'],['Teacher','2023 年 4 月 - 现在 · 2 年 3 个月']]);
 assert.equal(row.company,'Company');
 assert.equal(row.start_date,'2023 年 4 月');
 assert.equal(row.end_date,'现在');
});

test('localized single-role card retains description outside its header wrapper',()=>{
 const header={href:'https://www.linkedin.com/company/sample/',innerText:'Teacher\nSchool\n2020 年 – 2022 年'};
 const lines=header.innerText.split('\n').map(innerText=>({innerText,closest:()=>header}));
 header.querySelectorAll=()=>lines;
 const wrapper={children:[header],innerText:header.innerText,querySelectorAll:()=>[header],contains:n=>n===header};
 header.parentElement=wrapper;
 const prose={contains:()=>false,cloneNode:()=>({querySelectorAll:()=>[]})};
 const card={children:[wrapper,prose],contains:n=>n===header,
  querySelector:s=>s==='[data-testid="expandable-text-box"]' ? {innerText:'Taught science.'} : null};
 wrapper.parentElement=card;
 header.closest=()=>card;
 const root={querySelectorAll:s=>s==='p'?lines:[header]};
 const doc={querySelector:s=>s.includes('主要内容')?root:null,createTreeWalker(){
  let seen=false;
  return {nextNode(){if(seen)return false;seen=true;return true;},currentNode:{textContent:'Taught science.'}};
 }};
 const [row]=runInNewContext('('+readExperienceCards.toString()+')()', {document:doc,NodeFilter:{SHOW_TEXT:4}});
 assert.equal(row.description,'Taught science.');
 assert.equal(row.company,'School');
});

test('Chinese contract tenure and employment type belong to separate fields',()=>{
 const [item]=extract([['Employer A','合同 · 4 年 11 个月'],['Teacher','正式','2023 年 1 月 - 现在 · 3 年']]);
 assert.equal(item?.company,'Employer A');
 assert.equal(item.employment_type,'正式');
});

test('account for repeated grouped cards only with consecutive identical source text',()=>{
 const date='2020 - 2022', raw='Analyst '+date+' Skills: Excel';
 const a={title:'Analyst',company:'Org',date_range:date,raw_text:raw,evidence_header:'Org | Analyst | '+date,
  group_evidence:{method:'shared_dom_ancestor',scope_contains_headers:true,group_header:'Org | 2 yrs',role_header:'Analyst | '+date,scope_excerpt:'Org 2 yrs '+raw+' '+raw}};
 const b={...a,title:'Manager',raw_text:'Manager '+date};
 const check=(rows,n=3)=>reconcileExperienceFrames([],{rows,dates:Array(n).fill(date)},[a,b],'url').diagnostic;
 assert.deepEqual(check([a,a,b]).unmatched_dates,[]);
 assert.deepEqual(check([a,b]).unmatched_dates,[date]);
 assert.deepEqual(check([a,a,b],4).unmatched_dates,[date]);
 for(const change of [{raw_text:raw+' extra'},{company:'Other'},{title:'Other'},{group_evidence:null}]){
  assert.deepEqual(check([a,{...a,...change},b]).unmatched_dates,[date]);
 }
});

test('repeat evidence across two frames cannot suppress a third, unaccounted role',()=>{
 const date='Sep 2021 - Mar 2024';
 const role=title=>({company:'Example',title,date_range:date,raw_text:title+' '+date,evidence_header:'Example | '+title+' | '+date});
 const first=role('Senior Recruiter'), second=role('Recruiter');
 second.group_evidence={method:'shared_dom_ancestor',scope_contains_headers:true,group_header:'Example | 2 yrs 7 mos',
  role_header:'Recruiter | '+date,scope_excerpt:['Example',first.raw_text,second.raw_text,second.raw_text].join(' ')};
 const frame={rows:[first,second,second],dates:[date,date,date]};
 const rows=[first,second];
 const result=reconcileExperienceFrames(frame,frame,rows,'url');
 assert.deepEqual(result.items,rows);
 assert.deepEqual(result.diagnostic.repeated_headers,[second.evidence_header]);
 assert.deepEqual(result.diagnostic.unmatched_dates,[]);
 const changed={rows:[first,second,role('Partner')],dates:frame.dates};
 assert.deepEqual(reconcileExperienceFrames(frame,changed,rows,'url').diagnostic.unmatched_dates,[date]);
});

test('a role from an earlier frame cannot cover a different employer with equal dates',()=>{
 const job=company=>({company,title:'Teacher',date_range:'2020 - 2022',evidence_header:company+' | Teacher | 2020 - 2022'});
 const x=job('X'),y=job('Y'),z=job('Z');
 const last={rows:[y,z],dates:[y.date_range,z.date_range]};
 assert.ok(reconcileExperienceFrames([x],last,[x,y],'url').diagnostic.conflicts>0);
 assert.equal(reconcileExperienceFrames([x],last,[x,y,z],'url').diagnostic.conflicts,0);
});
