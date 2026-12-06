import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {buildEducationExtractionScript} from '../lib/anchor-sections.js';

// Exercise the text fallback with saved visible lines, not a live platform request.
function extract(lines) {
 const section={innerText:['Education',...lines].join('\n'),querySelectorAll:()=>[]};
 const heading={textContent:'Education',closest:()=>section};
 const main={querySelectorAll:()=>[heading]};
 return runInNewContext(buildEducationExtractionScript(),{
  document:{querySelector:()=>main},location:{href:'https://www.linkedin.com/in/test/details/education/'}
 }).education_rows;
}
test('attachment captions cannot become an undated education record',()=>{
 const rows=extract(['Mindanao State University','Bachelor of Science (B.Sc.), Physics','2012',
 'Office of the Vice Chancellor Certification - Andy Jun Bautista.pdf','BS Physics Degree Diploma - Andy Jun Bautista.pdf']);
 assert.equal(rows.length,0,'single-year card needs structural parser; attachments must not add a fake row');
});
test('undated degrees remain supported while file-like captions are excluded',()=>{
 const rows=extract(['Technical University of Novi Sad','Bachelor’s Degree','Diploma Technical University']);
 assert.equal(rows.length,1);assert.equal(rows[0].school,'Technical University of Novi Sad');
});
test('attachment suffix check is case insensitive across document and image formats',()=>{
 for(const suffix of ['PDF','docx','jpg','png']) {
  assert.equal(extract(['Transcript.'+suffix,'Bachelor Degree Diploma.'+suffix]).length,0);
 }
});
