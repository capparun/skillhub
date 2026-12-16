import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {buildEducationExtractionScript,normalizeEducationRows} from '../lib/anchor-sections.js';
import {sectionResult} from '../lib/section-read.js';
function extract(extra,linked=true,schoolNodes=[],headingText='Education'){
 const lines=['Example University','Bachelor of Arts','2017 – 2019',...extra];
 const anchor={querySelectorAll:()=>lines.slice(0,3).map(innerText=>({innerText})),parentElement:{children:[]}};
 const section={innerText:[headingText,...lines].join('\n'),querySelectorAll:s=>s==='a[href*="/school/"]'&&linked?[anchor]:s==='p'?schoolNodes:[]};
 const heading={textContent:headingText,closest:()=>section};
 const main={querySelectorAll:()=>[heading]};
 return runInNewContext(buildEducationExtractionScript(),{document:{querySelector:()=>main},location:{href:'https://www.linkedin.com/in/sample/details/education/'}});
}
for(const degree of ['End of preparatory cycle diploma in Anglo-American literature, language, and civilization','Higher Diploma','Licence','DEUG','Habilitation','Aggregation (PGCE)','Advanced Diploma','Postgraduate Diploma','未知原文资格']){
 test('mixed linked/unlinked education preserves dated degree: '+degree,()=>{
  const p=extract(['IPELSHT',degree,'Sep 2014 – Jun 2016']);
  const r=normalizeEducationRows(p);assert.equal(r.items.length,2);assert.equal(r.items[1].school,'IPELSHT');assert.equal(r.items[1].degree,degree);
  assert.equal(r.items[1].date_range,'Sep 2014 – Jun 2016');assert.equal(r.diagnostics.rejected_rows.length,0);
 });
}
test('linked header is not duplicated by text fallback',()=>{assert.equal(extract([]).education_rows.length,1);});
for(const school of ['Transcript.pdf','Skills: Editing','I studied literature and worked on multiple projects.']){
 test('unparsed dated candidate is accounted for: '+school,()=>{
  const p=extract([school,'Higher Diploma','2014 – 2016']);const r=normalizeEducationRows(p);
  assert.equal(r.items.length,1);assert.ok(r.diagnostics.rejected_rows.length>0);assert.equal(sectionResult(r.items,r.diagnostics).status,'parser_miss');
 });
}

test('list-item layout retains non-English degree text without a duplicate fallback',()=>{
 const lines=['IPELSHT','Licence en lettres','2014 – 2016'];
 const card={innerText:lines.join('\n'),querySelector:()=>null};
 const section={innerText:'Education\n'+lines.join('\n'),querySelectorAll:s=>s==='li, [role="listitem"]'?[card]:[]};
 const heading={textContent:'Education',closest:()=>section};
 const payload=runInNewContext(buildEducationExtractionScript(),{document:{querySelector:()=>({querySelectorAll:()=>[heading]})},location:{href:'https://www.linkedin.com/in/sample/details/education/'}});
 assert.equal(payload.education_rows.length,1);assert.equal(payload.education_rows[0].degree,lines[1]);
 assert.equal(payload.candidate_accounting.total,1);
});

test('a separate school/date container recovers a degree-less row after another card',()=>{
 const school='Pedmore Technology College and Community School', date='2003 – 2008';
 const extra=['King Edwards VI Sixth Form College','A levels','2008 – 2010',school,date];
 const parentElement={tagName:'DIV',innerText:school+'\n'+date};
 const result=extract(extra,true,[{innerText:school,parentElement}]);
 assert.equal(result.education_rows.length,3);
 assert.equal(result.education_rows[2].school,school);
 assert.equal(result.education_rows[2].degree,'');
 assert.equal(result.education_rows[2].date_range,date);
 assert.equal(result.rejected_rows.length,0);
 const ambiguous=extract(extra,true,[{innerText:school,parentElement:{innerText:'2008 – 2010\n'+parentElement.innerText}}]);
 assert.equal(ambiguous.education_rows.length,2);
 assert.equal(ambiguous.rejected_rows[0].reason,'ambiguous_date_ownership');
});

test('detail cards preserve order and keep metadata attached across dated and undated rows', () => {
 const node = (innerText,children=[]) => ({innerText,children});
 const cards = [
   node('First School\nBachelor of Arts\n2017 – 2019\nGrade: Merit'),
   node('Second School\n2010 – 2015\nActivities and societies: Choir'),
   node('Third School\nDiploma, Education\nGrade: Distinction'),
   node('Fourth School\nMaster of Arts'),
 ];
 const column = node(['Education',...cards.map(card=>card.innerText)].join('\n'),[node('Education'),...cards]);
 column.getAttribute=()=> 'lazy-column';
 const heading={textContent:'Education',closest:()=>column};
 column.querySelectorAll=()=>[];
 const main={querySelectorAll:s=>s.startsWith('[data-testid')?[column]:[heading]};
 const payload=runInNewContext(buildEducationExtractionScript(),{document:{querySelector:()=>main}});
 const {items}=normalizeEducationRows(payload);
 assert.equal(payload.candidate_accounting.scope,'visible_detail_cards');
 assert.deepEqual(Array.from(items,row=>[row.school,row.degree,row.description]),[
   ['First School','Bachelor of Arts','Grade: Merit'],
   ['Second School','','Activities and societies: Choir'],
   ['Third School','Diploma, Education','Grade: Distinction'],
   ['Fourth School','Master of Arts',''],
 ]);
});

function detailCards(texts) {
 const children=texts.map(innerText=>({innerText,matches:()=>true}));
 const column={children,innerText:texts.join('\n'),getAttribute:()=> 'profile_EducationDetailsSection_test',querySelectorAll:()=>[]};
 const heading={textContent:'Education',closest:()=>column};
 const main={querySelectorAll:s=>s.startsWith('[data-testid')?[column]:[heading]};
 return runInNewContext(buildEducationExtractionScript(),{document:{querySelector:()=>main}});
}

for(const description of ['Activities and societies: Choir 2019 – 2020','Grade: Merit 2019 – 2020','Description: Project 2019 – 2020']){
 test('metadata dates stay in description: '+description,()=>{
  const result=detailCards(['College A\nDiploma\n'+description,'College B\n2011 – 2013']);
  assert.equal(result.education_rows[0].date_range,'');
  assert.equal(result.education_rows[0].description,description);
 });
}
test('two standalone years in one header are not silently assigned',()=>{
 const result=detailCards(['College A\n2011\n2013','College B\nDiploma']);
 assert.equal(result.rejected_rows.length,1);
 assert.equal(result.education_rows[0].school,'College B');
});
test('ordered mixed education including repeated schools, school-only and undated records',()=>{
 for(const count of [2,3,10,13,25]){
  const cards=Array.from({length:count},(_,i)=>['College A','College A\nDiploma\nGrade: Merit','College B\n2000 – 2002','College C\nBA\n2004 – 2008\nActivities: Art'][i%4]);
  const result=detailCards(cards);
  assert.deepEqual(Array.from(result.education_rows,x=>x.raw_text),cards.map(x=>x.replaceAll('\n',' | ')));
 }
});

test('legacy list retains unlinked undated diploma and metadata in DOM order',()=>{
 const nodes=['Example University\nBA\n2017 – 2019','Other Institute\nAdvanced Diploma\nGrade: Merit']
  .map(innerText=>({innerText,querySelector:()=>null,querySelectorAll:()=>[]}));
 const section={innerText:nodes.map(n=>n.innerText).join('\n'),querySelectorAll:s=>s.startsWith('li,')?nodes:[]};
 const main={querySelectorAll:s=>s.startsWith('h1')?[{textContent:'Education',closest:()=>section}]:[]};
 const result=runInNewContext(buildEducationExtractionScript(),{document:{querySelector:()=>main},location:{href:'https://www.linkedin.com/in/sample/details/education/'}});
 assert.equal(result.education_rows.length,2);
 assert.equal(result.education_rows[1].description,'Grade: Merit');
 assert.equal(result.candidate_accounting.total,2);
});

test('localized year and month dates keep unlinked education in order',()=>{
 const r=normalizeEducationRows(extract([
  'Example College','Honorary Doctorate','2024 年 5 月 – 2024 年 5 月',
  'Example High School','Diploma，Highschool','1982 年 – 1985 年',
 ],true,[],'教育经历'));
 assert.deepEqual(Array.from(r.items,x=>[x.school,x.date_range]),[
  ['Example University','2017 – 2019'],
  ['Example College','2024 年 5 月 – 2024 年 5 月'],
  ['Example High School','1982 年 – 1985 年'],
 ]);
 assert.equal(r.diagnostics.rejected_rows.length,0);
});

test('Chinese school dates remain structured without consuming activity dates',()=>{
 const p=detailCards(['College A\nDiploma\n2022 年 2 月 – 现在\n成绩: 优','College B\n2016 年','College C\n课程\n活动与社团: 2021 年 – 2022 年']);
 assert.deepEqual(Array.from(p.education_rows,x=>x.date_range),['2022 年 2 月 – 现在','2016 年','']);
 assert.equal(p.education_rows[0].end_date,'现在');
 assert.equal(p.education_rows[1].degree,'');
});

function flatEducation(lines){
 const section={innerText:['Education',...lines].join('\n'),querySelectorAll:()=>[]};
 const heading={textContent:'Education',closest:()=>section};
 const main={querySelectorAll:s=>s.startsWith('[data-testid')?[]:[heading]};
 return runInNewContext(buildEducationExtractionScript(),{document:{querySelector:()=>main},location:{href:"https://www.linkedin.com/in/example/details/education/"}});
}
test('unlinked school/date and school-only lines retain order with absent degrees',()=>{
 const r=flatEducation(['Example College Arts Commerce','Mar 1999 – Jul 2001','example high school']);
 assert.deepEqual(Array.from(r.education_rows,x=>[x.school,x.date_range,x.degree]),[
  ['Example College Arts Commerce','Mar 1999 – Jul 2001',''],['example high school','','']]);
 assert.equal(r.candidate_accounting.total,2);
 assert.equal(r.rejected_rows.length,0);
});
test('flat school/date runs leave ambiguous tails unresolved',()=>{
 for(const tail of ['Grade: Distinction','Volunteered at a high school','2010 – 2013','Transcript.pdf','MBA']){
  const r=flatEducation(['Example College','1999 – 2001',tail]);
  assert.equal(r.education_rows.length,0,tail);
  assert.equal(sectionResult([],normalizeEducationRows(r).diagnostics).status,'parser_miss');
 }
});
test('multiple sparse dated schools are not read as each other’s degrees',()=>{
 const r=flatEducation(['Test University','2000 – 2002','Sample Academy','2003 – 2004']);
 assert.deepEqual(Array.from(r.education_rows,x=>x.start_date),['2000','2003']);
});
