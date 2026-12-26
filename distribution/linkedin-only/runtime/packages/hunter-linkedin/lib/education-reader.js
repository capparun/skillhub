import {stagePage, unwrapSection, sectionResult, observeSection, assertSectionPage} from './section-read.js';
import {anchorSectionUrl,buildEducationExtractionScript,normalizeEducationRows} from './anchor-sections.js';
const fail=(code,message)=>{throw Object.assign(new Error(message??code),{code});};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// One navigation, bounded same-page observations. No retry or secondary source.
export async function readEducation(page, profileUrlInput, {maxWaitMs=45000,settleMs=1500,stopOnHiddenStall=false,now=Date.now,pause=sleep}={}) {
  if(!page)fail('browser_session_required');
  if(!Number.isFinite(maxWaitMs)||maxWaitMs<=0||maxWaitMs>60000)fail('invalid_wait_budget');
  if(!Number.isFinite(settleMs)||settleMs<0||settleMs>60000)fail('invalid_settle_budget');
  settleMs=Math.min(settleMs,maxWaitMs);
  const profileUrl=String(profileUrlInput??'');
  const target=anchorSectionUrl(profileUrl,'education');
  const started=now(),deadline=started+maxWaitMs;
  page=stagePage(page,{sectionNavigation:true,timeoutMs:maxWaitMs,deadlineMs:deadline,now});
  const timings={navigation_started_ms:0,navigation_completed_ms:null,identity_confirmed_ms:null,first_body_ms:null,content_stable_ms:null,exited_ms:null};
  const startedAt=new Date().toISOString();
  let stage = "navigation";
  let lastVerified = null;
  let lastVerifiedItems = [];
  let pendingNavigationChecks = 0;
  let pageIdentityState = null;
  const cleanUrl = url => String(url ?? '').split(/[?#]/)[0].replace(/\/$/, '');
  const previousPages = new Map([
    ['about:blank', 'blank'],
    [cleanUrl(profileUrl), 'same_profile_home'],
    [cleanUrl(anchorSectionUrl(profileUrl, 'experience')), 'same_profile_experience'],
  ]);
  function assertIdentity(observation) {
    pageIdentityState = cleanUrl(observation?.url) === cleanUrl(target)
      ? 'target' : previousPages.get(cleanUrl(observation?.url)) ?? 'unexpected_page';
    assertSectionPage(observation, target);
  }
  const observationHistory = [];
  function recordExit() {
    timings.exited_ms = now() - started;
    const confirmed = timings.identity_confirmed_ms;
    timings.remaining_budget_at_identity_ms = confirmed === null ? null : Math.max(0, maxWaitMs - confirmed);
    // Wall time after the first verified target, including extraction, polling and settling.
    timings.body_observation_window_ms = confirmed === null ? 0 : timings.exited_ms - confirmed;
  }
  timings.controls_ready_ms = null;
  timings.extraction_roundtrip_ms = 0;
  timings.normalization_ms = 0;
  try {
  // The same-page loop below applies its own education-specific stability check.
  await page.goto(target, {waitUntil:'none'});
  timings.navigation_completed_ms=now()-started;
  const commitDeadline = Math.min(deadline, now() + 3000);
  let result,signature='',stableSince=null;
  // Only shorten a batch read that has shown no sign of content since navigation.
  // A spinner, a visible frame or missing telemetry retains the normal deadline.
  let blankSince=null;
  let stallEligible=stopOnHiddenStall && page.windowMode!=='foreground';
  const isBlankShell=frame=>{
    const region=frame.education_region;
    return frame.main_observed===true && frame.heading_found===false && frame.loading_observed===false &&
      frame.empty_observed===false && frame.network_error_observed===false && frame.candidate_count===0 &&
      !frame.section_excerpt?.trim() && region?.visibility==='hidden' && region.document_ready_state==='complete' &&
      region.body_has_heading===false && region.selected_has_heading===false && region.selected_text_length===0;
  };
  const maxObservations=Math.ceil(maxWaitMs/750)+2;
  for(let attempt=0;attempt<maxObservations;attempt++) {
    if(result && now()>=deadline){
      result.diagnostics.wait_timed_out=true;
      result.diagnostics.elapsed_ms=now()-started;
      if(['ok','empty_section'].includes(result.status))result.status='not_rendered';
      break;
    }
    stage = 'page_identity';
    const before=unwrapSection(await page.evaluate(observeSection));
    if (timings.identity_confirmed_ms === null && !before?.checkpoint && !before?.login
        && previousPages.has(cleanUrl(before?.url)) && now() < commitDeadline) {
      pageIdentityState = previousPages.get(cleanUrl(before.url));

      pendingNavigationChecks++;
      attempt--;
      await pause(Math.min(400, commitDeadline - now()));
      continue;
    }
    assertIdentity(before);
    timings.identity_confirmed_ms ??= now()-started;
    if (timings.document_timing_scope === undefined) {
      const documentNavigation = before.document_navigation;
      timings.document_timing_scope = !documentNavigation ? 'unavailable'
        : documentNavigation.time_origin_ms >= started ? 'current_navigation' : 'preexisting_document';
    }
    if (before.main_observed && before.heading_found) timings.controls_ready_ms ??= now()-started;
    stage = 'extract';
    const extractionStarted = now();
    let payload;
    try {
      payload = unwrapSection(await page.evaluate(buildEducationExtractionScript()));
    } finally {
      timings.extraction_roundtrip_ms += now()-extractionStarted;
    }
    if(!payload||!Array.isArray(payload.education_rows))fail('invalid_section_payload');
    const normalizationStarted = now();
    const extracted=normalizeEducationRows(payload);
    timings.normalization_ms += now()-normalizationStarted;
    if(extracted.items.length || extracted.diagnostics.section_text?.trim())timings.first_body_ms ??= now()-started;
    stage = 'verify_observation';
    const after=unwrapSection(await page.evaluate(observeSection));
    assertIdentity(after);
    const observed={...after,
      loading_observed:before.loading_observed===true || after.loading_observed,
      network_error_observed:before.network_error_observed===true || after.network_error_observed};
    result=sectionResult(extracted.items.map(item=>({...item,profile_url:profileUrl})),
      {...extracted.diagnostics,...observed,observations:attempt+1,elapsed_ms:now()-started,wait_timed_out:false});
    if (observed.main_observed && observed.heading_found) timings.controls_ready_ms ??= now()-started;
    observationHistory.push({
      elapsed_ms: now() - started,
      education_region: observed.education_region,
      extraction_region: extracted.diagnostics.region_source,
      main: observed.main_observed ?? null,
      heading: observed.heading_found ?? null,
      loading: observed.loading_observed ?? null,
      explicit_empty: observed.empty_observed ?? null,
      network_error: observed.network_error_observed ?? null,
      section_text_length: payload.section_text_length ?? null,
      item_count: extracted.items.length,
      rejected_count: extracted.diagnostics.rejected_rows.length,
    });
    lastVerified = result;
    if (result.items.length && !observed.network_error_observed) lastVerifiedItems=result.items;
    stage = 'await_stability';
    if(observed.network_error_observed){result.status='network_error';result.diagnostics.stop_reason='explicit_network_error';break;}
    const nextSignature=JSON.stringify({items:result.items,rejected:result.diagnostics.rejected_rows,text:observed.section_excerpt,status:result.status});
    if(nextSignature!==signature||observed.loading_observed){signature=nextSignature;stableSince=now();}
    if(stableSince===null)stableSince=now();
    // An unchanged blank shell still has no education content to call stable.
    // A single initial card may precede the rest without a visible spinner.
    const quietMs = result.status === 'ok' && result.items.length === 1
      && deadline - stableSince > 3000 + settleMs ? Math.max(settleMs, 3000) : settleMs;
    const stable = ['ok','empty_section','parser_miss'].includes(result.status)
      && !observed.loading_observed && now() - stableSince >= quietMs;
    result.diagnostics.content_stable = stable;
    result.diagnostics.wait_budget_ms=maxWaitMs;
    // Stable parsing failures do not benefit from waiting or a second navigation.
    if(stable){timings.content_stable_ms=now()-started;result.diagnostics.stop_reason='stable_'+result.status;break;}
    if(now()>=deadline||attempt===maxObservations-1){
      result.diagnostics.wait_timed_out=true;
      if(['ok','empty_section'].includes(result.status))result.status='not_rendered';
      break;
    }
    stallEligible = stallEligible && result.status==='not_rendered' && isBlankShell(before) &&
      isBlankShell(observed) && !extracted.diagnostics.heading_found && !extracted.diagnostics.candidate_count &&
      !extracted.diagnostics.section_text_length && timings.first_body_ms===null;
    if(stallEligible){
      blankSince ??= now();
      if(now()-blankSince>=30000 && observationHistory.length>=4){
        result.diagnostics.stop_reason='hidden_no_progress';
        break;
      }
    }
    if(observed.section_excerpt?.trim())await page.evaluate(()=>{
      const heading=document.querySelector('#education');
      if(heading)heading.scrollIntoView();
      else {const main=document.querySelector('main#workspace')||document.scrollingElement;if(main)main.scrollTop+=500;}
    });
    // OpenCLI page.wait(number) waits for DOM stability, not wall-clock delay.
    await pause(Math.min(750,Math.max(0,deadline-now())));
  }
  if (result.status!=='ok' && lastVerifiedItems.length) {
    result.diagnostics.last_verified_items=lastVerifiedItems;
    if (result.status==='empty_section') {
      result.status='not_rendered';
      result.diagnostics.stop_reason='conflicting_empty_state';
    }
  }
  const observedAt=new Date().toISOString();
  recordExit();
  Object.assign(result.diagnostics,{observation_history:observationHistory,pending_navigation_checks:pendingNavigationChecks,page_identity_stage:stage,page_identity_state:pageIdentityState,timings,adapter_started_at:startedAt,elapsed_ms:timings.exited_ms,stop_reason:result.diagnostics.stop_reason??'budget_exhausted'});
  return {...result,source_url:target,observed_at:observedAt,
    coverage:result.status==='empty_section'?'explicit_empty':result.status==='ok'?'observed_items_only':'incomplete',
    items:result.items.map(item=>({...item,education_evidence:{same_page:true,source_url:target,page_excerpt:item.raw_text,observed_at:observedAt}}))};
  } catch(error) {
    recordExit();
    if (error.code === 'page_operation_timeout') {
      error.details = {...error.details, timeout_stage:stage, wait_budget_ms:maxWaitMs, coverage:'incomplete', observations:lastVerified?.diagnostics.observations ?? 0, last_verified_items:lastVerifiedItems};
    }
    error.details={...error.details,observation_history:observationHistory,pending_navigation_checks:pendingNavigationChecks,page_identity_stage:stage,page_identity_state:pageIdentityState,timings,adapter_started_at:startedAt,elapsed_ms:timings.exited_ms};
    throw error;
  }
}
