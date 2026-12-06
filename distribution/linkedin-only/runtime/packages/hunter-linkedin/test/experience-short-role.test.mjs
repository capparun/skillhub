import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {readExperienceCards} from '../lib/section-read.js';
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
 assert.equal(rows.length,0);
});
