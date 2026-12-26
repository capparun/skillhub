import {canonicalLinkedInProfileUrl} from './profile-url.js';

// Pure receipt rules shared by collection and offline export. No browser or I/O.
function detailFor(row,key) {
  return key==='certifications' ? row.certification_detail : key==='skills' ? row.skills_detail : null;
}

export function hasIncompleteEvidence(row,key) {
  const detail=detailFor(row,key);
  if (detail) {
    const cards=detail.cards ?? [];
    return (detail.reason==='stable' && !cards.length) ||
      detail.busy===true || detail.scope_busy===true || detail.bottom===false ||
      detail.placeholders>0 || (Number.isInteger(detail.count) && detail.count!==cards.length) ||
      (detail.expected>0 && detail.expected!==cards.length) ||
      new Set(cards).size!==cards.length;
  }
  const scroll = row.experience_diagnostics?.scroll;
  const tail = scroll?.last_sample;
  if (key==='experience') return Boolean(['not_rendered','parser_miss','not_observed','network_error','timeout','hidden_timeout'].includes(row.experience_status)
      || row.experience_coverage === 'incomplete' || row.experience_diagnostics?.rejected_rows?.length
      || scroll?.frame_check?.conflicts || scroll?.frame_check?.unmatched_dates?.length
      || scroll?.reason === 'scroll_state_unavailable' || tail?.busy || tail?.list_tail === 'placeholder'
      || tail?.at_bottom === false || row.experience_status === 'partial' || row.experience_coverage === 'partial' || scroll?.pagination_trace?.responses?.at(-1)?.experience_continuation_observed===true);
  if (key==='education') return Boolean(['not_rendered','parser_miss','not_observed','network_error','timeout','hidden_timeout'].includes(row.education_status)
      || ['incomplete','partial'].includes(row.education_coverage) || row.education_status === 'partial' || row.education_diagnostics?.wait_timed_out
      || row.education_diagnostics?.rejected_rows?.length || row.education_diagnostics?.loading_observed===true);
  return false;
}

// Resolve one outstanding preview, never certify the homepage or promote historical partials.
function educationCoversSummary(row) {
  const h=row.homepage;
  if (!['detail_routes_ready_homepage_partial','education_deferred_homepage_partial'].includes(h.reason)
      || h.hidden!==false || h.bottom!==true || h.scope_busy!==false || h.placeholders!==0
      || h.slots?.length!==0 || h.unparsed?.length!==0 || h.pending?.length!==1
      || h.pending[0]!=='education' || h.states?.education!=='loading'
      || h.states.experience!=='visible_summary_only' || h.empty?.includes('education')
      || (row.collection_status==='partial' && row.homepage_resolution!=='education_detail_verified')) return false;

  const items=row.education_items, d=row.education_diagnostics, counts=d?.candidate_accounting;
  if (row.education_status!=='ok' || row.education_text_source!=='detail'
      || hasIncompleteEvidence(row,'education') || d?.content_stable!==true || d.wait_timed_out!==false
      || d.loading_observed!==false || d.network_error_observed || d.login || d.checkpoint
      || d.rejected_rows?.length!==0 || !Array.isArray(items) || !items.length
      || counts?.accepted!==items.length || counts.total!==items.length || counts.rejected!==0
      || (d.items_count!=null && d.items_count!==items.length)
      || new Set(items.map(item=>item?.education_evidence?.page_excerpt)).size!==items.length
      || h.counts?.education>items.length) return false;

  const person=canonicalLinkedInProfileUrl(row.profile_url);
  if (!person || canonicalLinkedInProfileUrl(h.url)!==person) return false;
  const source=row.profile_url.replace(/\/?$/, '/')+'details/education/';
  if (row.education_source_url!==source || d.url!==source || (d.page_href && d.page_href!==source)
      || (row.education_text_url && row.education_text_url!==source)) return false;
  return items.every(item=>{
    const evidence=item?.education_evidence;
    return canonicalLinkedInProfileUrl(item?.profile_url)===person && evidence?.same_page===true
      && evidence.source_url===source && typeof evidence.page_excerpt==='string' && Boolean(evidence.page_excerpt.trim());
  });
}

export function collectionState(row) {
  const missing = [];
  const resolved=row.homepage && educationCoversSummary(row);
  if (row.homepage && row.homepage.reason !== 'stable' && !resolved) missing.push('homepage');
  if (row.homepage?.unparsed?.some(k=>row.homepage.states[k]==='parser_miss')) missing.push('homepage_parse');
  for (const key of ['skills','certifications','experience','education']) {
    const detail=detailFor(row,key);
    if (hasIncompleteEvidence(row,key) || (detail && !['stable','explicit_empty'].includes(detail.reason))) missing.push(key);
  }
  // Replaying an older partial receipt cannot upgrade it without fresh evidence.
  if (!missing.length && row.collection_status==='partial') missing.push('unverified');
  return {collection_status: missing.length ? 'partial' : 'ok', incomplete_sections:missing,
    ...(resolved ? {homepage_resolution:'education_detail_verified'} : {})};
}

export function sectionCoverage({row, home, key, detail, observed, reason, status, items, total}) {
  const scroll=key==='experience'?row.experience_diagnostics?.scroll:null;
  const diagnostics=key==='experience'?row.experience_diagnostics:key==='education'?row.education_diagnostics:null;
  const responses=scroll?.pagination_trace?.responses ?? [];
  const latest=responses.at(-1);
  const rejectedCount=Array.isArray(diagnostics?.rejected_rows)?diagnostics.rejected_rows.length:null;
  const structured=Boolean(detail?.cards?.length || (key==='experience' && row.experience_items?.length) ||
    (key==='education' && row.education_items?.length));
  // Bundled homepage text is one excerpt, not one observed item.
  const observedCount=structured || !items.length?items.length:null;
  const expectedCount=Number.isInteger(total) && total>=0?total:null;
  const expectedCountSource=expectedCount===null?null:Number.isInteger(detail?.expected) &&
    detail.expected===expectedCount?'detail_expected':'homepage_count';
  const termination=scroll?.reason ?? detail?.reason ?? diagnostics?.stop_reason ??
    (diagnostics?.timeout_stage || diagnostics?.wait_timed_out ? 'timeout' : home.reason) ?? null;
  const continuationEvidence=latest?.experience_continuation_observed===true?'observed':
    scroll?'not_observed':null;
  let classification='indeterminate';
  if(status==='read') classification='confirmed_complete';
  else if(status==='empty' || (detail?.reason==='explicit_empty' && !items.length)) classification='explicit_empty';
  else if(status==='absent') classification='confirmed_absent';
  else if(reason==='parser_miss' || row[key+'_status']==='parser_miss' || detail?.ambiguous_cards ||
      rejectedCount>0 || scroll?.frame_check?.conflicts || scroll?.frame_check?.unmatched_dates?.length) classification='parse_failed';
  else if(continuationEvidence==='observed' || (structured && observedCount!==null &&
      expectedCount!==null && observedCount<expectedCount)) classification='known_incomplete';
  else if(key==='experience' && reason==='likely_complete' && structured && !hasIncompleteEvidence(row,key)) classification='visible_exhausted';
  else if(detail?.reason==='observed_unverified_total' && expectedCount===null &&
      structured && detail.count===items.length && detail.bottom===true && detail.busy===false &&
      detail.hidden===false && !hasIncompleteEvidence(row,key)) classification='visible_exhausted';
  else if(!structured && (observed==='not_rendered' || observed==='loading' || detail?.reason==='homepage_incomplete' ||
      reason==='not_rendered' || row[key+'_status']==='not_rendered' || detail?.reason==='hidden_timeout' || detail?.reason==='timeout')) classification='not_rendered';
  // Accounting covers rendered cards only. It cannot supply a missing platform count.
  const accounting=diagnostics?.candidate_accounting;
  const verifiedCards=key==='education' && structured && row.education_status==='ok' &&
    diagnostics?.content_stable===true && diagnostics.stop_reason==='stable_ok' &&
    diagnostics.wait_timed_out===false && rejectedCount===0 && !hasIncompleteEvidence(row,key) &&
    accounting?.scope==='visible_detail_cards' && accounting.accepted===items.length &&
    accounting.total===items.length && accounting.rejected===0;
  return {...(diagnostics?.timeout_stage ? {timeoutStage:diagnostics.timeout_stage} : {}),...(verifiedCards ? {visibleCardsVerified:true} : {}),classification,observedCount,expectedCount,expectedCountSource,termination,
    continuationEvidence,paginationCapture:scroll?(responses.length?'responses_observed':'no_responses'):null,rejectedCount};
}
