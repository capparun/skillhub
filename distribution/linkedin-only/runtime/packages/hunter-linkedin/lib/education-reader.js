import {stagePage, unwrapSection, sectionResult, observeSection, assertSectionPage} from './section-read.js';
import {anchorSectionUrl,buildEducationExtractionScript,normalizeEducationRows} from './anchor-sections.js';
const fail=(code,message)=>{throw Object.assign(new Error(message??code),{code});};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// One navigation, bounded same-page observations. No retry or secondary source.
export async function readEducation(page, profileUrlInput, {maxWaitMs=20000,now=Date.now,pause=sleep}={}) {
  if(!page)fail('browser_session_required');
  if(!Number.isFinite(maxWaitMs)||maxWaitMs<0||maxWaitMs>30000)fail('invalid_wait_budget');
  const profileUrl=String(profileUrlInput??'');
  const target=anchorSectionUrl(profileUrl,'education');
  page=stagePage(page);
  await page.goto(target);
  const started=now(),deadline=started+maxWaitMs;
  let result;
  for(let attempt=0;attempt<30;attempt++) {
    const before=unwrapSection(await page.evaluate(observeSection));
    assertSectionPage(before,target);
    const payload=unwrapSection(await page.evaluate(buildEducationExtractionScript()));
    if(!payload||!Array.isArray(payload.education_rows))fail('invalid_section_payload');
    const extracted=normalizeEducationRows(payload);
    const observed=unwrapSection(await page.evaluate(observeSection));
    assertSectionPage(observed,target);
    result=sectionResult(extracted.items.map(item=>({...item,profile_url:profileUrl})),
      {...extracted.diagnostics,...observed,observations:attempt+1,elapsed_ms:now()-started,wait_timed_out:false});
    if(['ok','empty_section'].includes(result.status))break;
    if(now()>=deadline||attempt===29){result.diagnostics.wait_timed_out=true;break;}
    if(observed.section_excerpt?.trim())await page.evaluate(()=>{
      const heading=document.querySelector('#education');
      if(heading)heading.scrollIntoView();
      else {const main=document.querySelector('main#workspace')||document.scrollingElement;if(main)main.scrollTop+=500;}
    });
    // OpenCLI page.wait(number) waits for DOM stability, not wall-clock delay.
    await pause(Math.min(750,Math.max(0,deadline-now())));
  }
  const observedAt=new Date().toISOString();
  return {...result,source_url:target,observed_at:observedAt,
    coverage:result.status==='empty_section'?'explicit_empty':result.status==='ok'?'observed_items_only':'incomplete',
    items:result.items.map(item=>({...item,education_evidence:{same_page:true,source_url:target,page_excerpt:item.raw_text,observed_at:observedAt}}))};
}
