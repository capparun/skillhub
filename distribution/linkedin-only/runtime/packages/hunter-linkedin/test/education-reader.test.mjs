import test from 'node:test';
import assert from 'node:assert/strict';
import {readEducation} from '../lib/education-reader.js';
const url='https://www.linkedin.com/in/sample/';
function fixture({readyAt=0,empty=false,parserMiss=false,wrong=false}={}){
 let time=0,navigations=0;
 const page={goto:async()=>navigations++,evaluate:async script=>{
   if(String(script).includes('education_rows'))return {education_rows:time>=readyAt&&!empty&&!parserMiss?[{school:'Example University',degree:'Bachelor of Education',raw_text:'Example University | Bachelor of Education'}]:[],heading_found:time>=readyAt,section_text:parserMiss?'Visible school':''};
   return {url:wrong?'https://www.linkedin.com/login/':url+'details/education/',login:wrong,heading_found:time>=readyAt,candidate_count:parserMiss?1:0,empty_observed:empty&&time>=readyAt};
 }};
 return {page,options:{maxWaitMs:20000,now:()=>time,pause:async ms=>{time+=ms;}},get navigations(){return navigations;}};
}
test('late education is observed after more than three observations without renavigation',async()=>{
 const f=fixture({readyAt:6000});const r=await readEducation(f.page,url,f.options);
 assert.equal(r.status,'ok');assert.ok(r.diagnostics.observations>3);assert.equal(f.navigations,1);assert.equal(r.items[0].education_evidence.same_page,true);
});
test('absent section remains unknown within a bounded time',async()=>{
 const f=fixture({readyAt:99999});const r=await readEducation(f.page,url,f.options);
 assert.equal(r.status,'not_rendered');assert.equal(r.coverage,'incomplete');assert.equal(r.diagnostics.elapsed_ms,20000);assert.equal(f.navigations,1);
});
test('only an explicit empty state is empty',async()=>{
 const f=fixture({empty:true});assert.equal((await readEducation(f.page,url,f.options)).status,'empty_section');
});
test('visible unparsed education remains parser_miss',async()=>{
 const f=fixture({parserMiss:true});assert.equal((await readEducation(f.page,url,f.options)).status,'parser_miss');
});
test('login redirects stop before further observations',async()=>{
 const f=fixture({wrong:true});await assert.rejects(readEducation(f.page,url,f.options),{code:'not_logged_in'});assert.equal(f.navigations,1);
});
