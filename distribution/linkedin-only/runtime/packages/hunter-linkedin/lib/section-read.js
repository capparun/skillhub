// Shared read-only contract. A missing heading is not evidence of an empty section.
export const unwrapSection = value => value && typeof value === 'object' && 'data' in value && 'session' in value ? value.data : value;
export function sectionResult(items, observation = {}) {
  if (!Array.isArray(items) || items.some(item => !item || typeof item !== 'object' || Array.isArray(item))
      || !observation || typeof observation !== 'object' || Array.isArray(observation)
      || (observation.section_text != null && typeof observation.section_text !== 'string')) {
    throw Object.assign(new Error('Invalid section extraction payload'), {code:'invalid_section_payload',exitCode:75});
  }
  const status = observation.network_error_observed === true ? 'network_error' : observation.rejected_rows?.length ? 'parser_miss' : items.length ? 'ok' : observation.empty_observed === true && observation.loading_observed !== true && !(observation.candidate_count > 0) ? 'empty_section'
    : observation.heading_found && (observation.candidate_count > 0 || Boolean(observation.section_text?.trim())) ? 'parser_miss' : 'not_rendered';
  return {items, status, diagnostics: {...observation, items_count:items.length}};
}
export function sectionOutput(result, structured = false) {
  if (structured === true || structured === 'true') return result;
  if (['ok','empty_section'].includes(result.status)) return result.items;
  throw Object.assign(new Error(`${result.status}: section extraction; request --diagnostics true for observation details`),
    {code: result.status, exitCode:75, details:result.diagnostics});
}
// Nested readers share one transport timer and one terminal state per operation.
const scopes = new WeakMap();
const notSent = new WeakSet();
export const expiredBeforeDispatch = error => notSent.has(error);

export function stagePage(page, {sectionNavigation=false,timeoutMs=20000,navigationTimeoutMs=timeoutMs,deadlineMs=Infinity,now=Date.now} = {}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('timeoutMs must be a positive finite number');
  if (!Number.isFinite(navigationTimeoutMs) || navigationTimeoutMs <= 0) throw new RangeError('navigationTimeoutMs must be a positive finite number');
  const parent = scopes.get(page);
  const targetPage = parent?.targetPage ?? page;
  const state = parent?.state ?? {navigation:0,timedOut:false,active:0};
  const remainingMs = () => Math.min(deadlineMs-now(),parent?.remainingMs() ?? Infinity);
  timeoutMs = Math.min(timeoutMs,parent?.timeoutMs ?? Infinity);
  if (!sectionNavigation) navigationTimeoutMs = Math.min(navigationTimeoutMs,parent?.navigationTimeoutMs ?? Infinity);
  const proxy = new Proxy(targetPage, {get(target,key) {
    const original=target[key];
    if (!['goto','wait','evaluate','selectTab','newTab'].includes(key) || typeof original !== 'function') return typeof original === 'function' ? original.bind(target) : original;
    return async (...args) => {
      if(state.timedOut) throw Object.assign(new Error('Page session stopped after operation timeout'),{code:'page_operation_timeout',exitCode:75});
      const remaining=Math.min(key === 'goto' ? navigationTimeoutMs : timeoutMs,remainingMs());
      if(remaining<=0){
        state.timedOut=true;
        const error=Object.assign(new Error('page_operation_timeout: total budget exhausted'),{
          code:'page_operation_timeout',exitCode:75,details:{stage:key,navigation:state.navigation,dispatched:false,budget_ms:0}
        });
        if (!state.active) notSent.add(error);
        throw error;
      }
      state.active++;
      if(key==='goto') state.navigation++;
      const {navigation}=state;
      const stage=`${key}; navigation=${navigation}`;
      let timer;
      try {
        return await Promise.race([Promise.resolve().then(()=>original.apply(target,args)),new Promise((_,reject)=>{
          timer=setTimeout(()=>{state.timedOut=true;reject(Object.assign(new Error(`page_operation_timeout: ${stage}`),{code:'page_operation_timeout',exitCode:75}));},remaining);
        })]);
      } catch(thrown) {
        // Do not mutate errors supplied by the transport (they may be frozen).
        const error = new Error(`${thrown?.message ?? String(thrown)} [stage=${stage}]`,{cause:thrown});
        if (typeof thrown?.code === 'string') error.code=thrown.code;
        if (Number.isInteger(thrown?.exitCode)) error.exitCode=thrown.exitCode;
        error.details={...(thrown?.details && typeof thrown.details === 'object' ? thrown.details : {}),stage:key,navigation};
        // A transport deadline is terminal too; the local timer is not the only source.
        // A short heading wait timeout remains recoverable for same-page observation.
        if (error.code === 'page_operation_timeout' || (key !== 'wait' && /timeout|timed out/i.test(error.message))) {
          state.timedOut = true;
          Object.assign(error.details,{dispatched:true,budget_ms:remaining});
          if (!error.code) error.code = 'page_operation_timeout';
          if (!Number.isInteger(error.exitCode)) error.exitCode = 75;
        }
        throw error;
      } finally {state.active--;clearTimeout(timer);}
    };
  }});
  scopes.set(proxy,{targetPage,state,remainingMs,timeoutMs,navigationTimeoutMs});
  return proxy;
}
export function observeSection() {
  const main=document.querySelector('[aria-label="Primary content"]') || document.querySelector('main');
  const text=main?.innerText || '';
  const anyHeading=text.split(/\n+/).some(line=>/^(Experience|Education|工作经历|教育经历)$/i.test(line.trim()));
  const cards=main?.querySelectorAll('[componentkey^="entity-collection-item--"]');
  const bodyText = document.body?.innerText || '';
  const hasEducationHeading = value => value.split(/\n+/).some(line => /^(Education|教育经历)$/i.test(line.trim()));
  const educationRegion = /\/details\/education\/?$/.test(location.pathname) ? {
    body_has_heading: hasEducationHeading(bodyText),
    selected_has_heading: hasEducationHeading(text),
    selected_text_length: text.length,
    document_ready_state: document.readyState,
    visibility: document.visibilityState ?? null,
    focused: document.hasFocus?.() ?? null,
  } : undefined;
  // SPA navigation can expose the previous section while the URL is already correct.
  const headingFound = educationRegion ? educationRegion.selected_has_heading : anyHeading;
  const lines = educationRegion && text.split(/\n+/).map(line => line.trim());
  const emptyEducation = educationRegion && (lines.some(line => /^(?:no education(?: entries| added| to show| yet)|(?:.+ )?hasn['’]t added (?:any )?education|暂无教育经历)[.。!！]?$/i.test(line))
    || (/Nothing to see for now/i.test(text) && lines.some(line => /^Education that .+ adds will appear here\.$/i.test(line))));
  const navigation = educationRegion && globalThis.performance?.getEntriesByType('navigation')[0];
  const cleanUrl = url => url.split(/[?#]/)[0].replace(/\/$/, '');
  const documentNavigation = navigation?.name && cleanUrl(navigation.name) === cleanUrl(location.href)
    ? {time_origin_ms: performance.timeOrigin, phases: Object.fromEntries(
      ['requestStart','responseStart','responseEnd','domInteractive','domContentLoadedEventEnd','loadEventEnd']
        .map(key => [key, navigation[key] > 0 ? Math.round(navigation[key]) : null]),
    )}
    : null;
  return {education_region:educationRegion,...(educationRegion ? {document_navigation:documentNavigation} : {}),url:location.href, body_excerpt:bodyText.slice(0,6000), section_excerpt:text.slice(0,6000), main_observed:Boolean(main),loading_observed:Boolean(main?.querySelector('[aria-busy="true"], [role="progressbar"]')),heading_found:headingFound,candidate_count:cards?.length || 0,
    empty_observed:educationRegion ? emptyEducation : (/Nothing to see for now/i.test(text) && /(?:Education|Experience) that .+ adds will appear here\./i.test(text)) || /no (?:experience|education)(?: entries| added| to show| yet)|hasn['’]t added (?:any )?(?:experience|education)|暂无(?:工作|教育)经历/i.test(text),
    network_error_observed:Boolean(main?.querySelector('[role="alert"]') && /(?:something went wrong|unable to load|try again later|出了点问题|无法加载)/i.test(main.querySelector('[role="alert"]').innerText||'')),
    checkpoint:/\/checkpoint/.test(location.pathname), login:/\/(login|authwall)/.test(location.pathname)};
}
export function assertSectionPage(observation, target) {
  const fail=code=>{throw Object.assign(new Error(code),{code,exitCode:75});};
  if(!observation || typeof observation !== 'object' || Array.isArray(observation))fail('invalid_section_payload');
  if(observation.checkpoint)fail('verification_required');
  if(observation.login)fail('not_logged_in');
  if(String(observation.url).split(/[?#]/)[0].replace(/\/$/,'')!==target.replace(/\/$/,''))fail('profile_identity_mismatch');
}

// SDUI details cards without dates are omitted by the upstream date-based fallback.
// Only use primary Experience cards with explicit linked or leaf paragraph headers.
export function readUndatedExperience() {
  const root=document.querySelector('[aria-label="Primary content"] [componentkey$="ExperienceDetailsSection"]');
  if(!root)return [];
  const clean=value=>String(value || '').replace(/\s+/g,' ').trim();
  const rows=[];
  for(const card of root.querySelectorAll('[componentkey^="entity-collection-item--"]')) {
    const raw=card.innerText || '';
    if(/\b(?:19|20)\d{2}\s*[-–]|\b(?:19|20)\d{2}\b.*\b(?:Present|至今)\b/i.test(raw))continue;
    const links=[...card.querySelectorAll('a[href*="/company/"]')];
    let labels=links.map(link=>({link,lines:[...link.querySelectorAll('p')].map(p=>clean(p.innerText)).filter(Boolean)}))
      .filter(({lines})=>lines.length===2);
    if(!labels.length && !links.length) {
      labels=[...card.querySelectorAll('div')].filter(n=>n.children.length===2 && [...n.children].every(c=>c.tagName==='P'))
        .map(link=>({link,lines:[...link.children].map(p=>clean(p.innerText))}))
        .filter(x=>x.lines[0]&&x.lines[1]&&!x.link.querySelector('a'));
    }
    // Grouped/ambiguous cards need the regular parser; never guess their employer.
    if(labels.length!==1)continue;
    const {link,lines}=labels[0];
    const [company,...parts]=lines[1].split(/\s*[·•]\s*/);
    const employment=parts.length===1 && /^(permanent|full-time|part-time|contract|freelance|self-employed|internship|apprenticeship|seasonal|全职|兼职|正式|合同|自由职业|全職|兼職|自由職業)$/i.test(parts[0]) ? parts[0] : '';
    if(parts.length && !employment)continue;
    if(!company || !lines[0])continue;
    rows.push({title:lines[0],company,employment_type:employment,date_range:'',start_date:'',end_date:'',
      profile_url:location.href.replace(/details\/experience\/?$/,''),raw_text:clean(raw),urls:link.href||'',source_card_id:card.getAttribute('componentkey'),evidence_header:lines.join(' | '),
      date_status:'not_listed',source:'undated_company_card'});
  }
  return rows;
}

// SDUI role headers link to employers. Keep text within each header's parent,
// rather than slicing the entire page at the next date (which crosses groups).
export function readExperienceCards(expectedUrl) {
  if(expectedUrl && location.href.split(/[?#]/)[0].replace(/\/$/,'')!==expectedUrl.replace(/\/$/,'')) {
    throw new Error('Experience page identity mismatch');
  }
  const root=document.querySelector('[aria-label="Primary content"]')
    || document.querySelector('[aria-label="主要内容"],[aria-label="主要內容"]');
  if(!root)return [];
  const clean=v=>String(v||'').replace(/\s+/g,' ').trim();
  const date=/^(?:(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+)?(?:19|20)\d{2}(?:\s*[-–]\s*(?:Present|至今|(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+)?(?:19|20)\d{2}))?|(?:19|20)\d{2}\s*年(?:\s*\d{1,2}\s*月)?(?:\s*[-–]\s*(?:现在|現在|至今|(?:19|20)\d{2}\s*年(?:\s*\d{1,2}\s*月)?))?)(?=\s*·|$)/i;
  const tenure=/^(?:\d+\s*(?:yrs?|years?|mos?|months?|年|个月|個月)\s*)+$/i;
  const employment=/^(permanent|full-time|part-time|contract|freelance|self-employed|internship|apprenticeship|seasonal|全职|兼职|正式|合同|自由职业|全職|兼職|自由職業)$/i;
  const isTenure = line => {
    const parts=line.split(/\s*·\s*/);
    return tenure.test(parts.at(-1)) && (parts.length===1 || (parts.length===2 && employment.test(parts[0])));
  };
  const employerLinks = 'a[href*="/company/"], a[href*="/school/"]';
  const links=[...root.querySelectorAll(employerLinks)].map(node=>({node,href:node.href,lines:[...node.querySelectorAll('p')].map(p=>clean(p.innerText)).filter(Boolean)})).filter(x=>x.lines.length);
  // Unlinked employers use the same header structure, but have no <a> wrapper.
  for(const p of root.querySelectorAll('p')) {
    const text=clean(p.innerText);
    const groupTenure=isTenure(text);
    if((!date.test(text)&&!groupTenure)||p.closest('a'))continue;
    const node=p.parentElement;
    const lines=[...node.querySelectorAll('p')].map(n=>clean(n.innerText)).filter(Boolean);
    if(groupTenure){
      if(lines.length!==2||lines[1]!==text)continue;
    }else if(lines.length>4||lines.filter(line=>date.test(line)).length!==1)continue;
    if(!links.some(x=>x.node===node))links.push({node,href:null,lines});
  }
  const groups=new Map(), groupHeaders=[];
  for(const x of links)if(x.lines.length>=2&&isTenure(x.lines[1])){
    const names=groups.get(x.href)||new Set();names.add(x.lines[0]);groups.set(x.href,names);groupHeaders.push(x);
  }
  const rows=[];
  for(const x of links){
    const index=x.lines.findIndex(s=>date.test(s));
    if(index!==1&&index!==2)continue;
    const range=x.lines[index].match(date)[0];
    let company='',type='',groupEvidence=null;
    const independent=index===2 && /^(?:self[- ]employed|自雇|自僱|个体经营|個體經營)$/i.test(x.lines[1]);
    if(independent){
      type=x.lines[1];
    }else if(index===1||(index===2&&employment.test(x.lines[1]))){
      let names;
      // Prefer the nearest enclosing group; unlinked role headers have no href.
      const boundary=x.node.closest?.('[componentkey^="entity-collection-item"]');
      for(let ancestor=x.node.parentElement;ancestor&&ancestor!==root;ancestor=ancestor.parentElement){
        if(boundary && !boundary.contains(ancestor))break;
        if(ancestor.matches?.('[data-testid="lazy-column"]') ||
            ancestor.querySelectorAll?.('[componentkey^="entity-collection-item"]')?.length>1)break;
        const contained=groupHeaders.filter(header=>ancestor.contains?.(header.node));
        if(contained.length){
          names=new Set(contained.map(header=>header.lines[0]));
          if(names.size===1 && contained.length===1){
            const scopeText=clean(ancestor.innerText).slice(0,3000);
            groupEvidence={method:'shared_dom_ancestor',group_header:contained[0].lines.join(' | '),
              role_header:x.lines.join(' | '),scope_excerpt:scopeText,
              scope_contains_headers:Boolean(scopeText && contained[0].lines.every(line=>scopeText.includes(line)) && x.lines.every(line=>scopeText.includes(line)))};
          }
          break;
        }
      }
      if(!names && !boundary && x.href)names=groups.get(x.href);
      if(names?.size!==1)continue;
      company=[...names][0];type=index===2?x.lines[1]:'';
    }else{
      const parts=x.lines[1].split(/\s*·\s*/);company=parts[0];type=parts.slice(1).join(' · ');
    }
    if(!company&&!independent)continue;
    // The observed parent contains this one role and its own description only.
    const parent=x.node.parentElement;
    const otherHeaders=[...parent.querySelectorAll(employerLinks)].filter(a=>a!==x.node&&!x.node.contains(a)&&clean(a.innerText));
    if(otherHeaders.length)continue;
    const readDescription = (container, header) => [...container.children].filter(n=>n!==header&&!n.contains(header)).map(n=>{
      const copy=n.cloneNode(true);
      // Remove only the observed LinkedIn badge, not similar user-authored prose.
      for(const badge of copy.querySelectorAll('p')) {
        if(badge.querySelector('svg[id="inbug-fill-small"]') && /^LinkedIn helped me get this job(?: helped me get this job)?$/i.test(clean(badge.textContent)))badge.remove();
      }
      const walker=document.createTreeWalker(copy,NodeFilter.SHOW_TEXT),parts=[];
      while(walker.nextNode())parts.push(walker.currentNode.textContent);
      return parts.join(' ');
    }).join('\n');
    let description = readDescription(parent, x.node);
    // Some localized single-role cards put the description outside the immediate header wrapper.
    const card = x.node.closest?.('[componentkey^="entity-collection-item"]');
    if (!clean(description) && card && card !== parent
      && links.filter(candidate => card.contains(candidate.node)
        && candidate.lines.some(line => date.test(line))).length === 1) {
      const descriptionNode = card.querySelector?.('[data-testid="expandable-text-box"]');
      if (descriptionNode) description = clean(descriptionNode.innerText);
    }
    const [start_date,end_date='']=range.split(/\s*[-–]\s*/);
    const evidenceLines=independent?x.lines:[company,...x.lines];
    rows.push({title:x.lines[0],company,employment_type:type,date_range:range,start_date,end_date,
      location:x.lines[index+1]||'',description:clean(description),raw_text:clean(parent.innerText),
      evidence_lines:evidenceLines,evidence_header:evidenceLines.join(' | '),...(groupEvidence?{group_evidence:groupEvidence}:{}),source:independent?'self_employment_card':'company_link_card'});
  }
  if (!expectedUrl) return rows;
  const dates = [...root.querySelectorAll('p')].map(p=>clean(p.innerText))
    .filter(line=>date.test(line)).map(line=>line.match(date)[0]);
  return {rows, dates};
}

function independentCard(row) {
  const lines=row.evidence_lines;
  return row.company==='' && row.source==='self_employment_card' &&
    Array.isArray(lines) && lines[0]===row.title && lines[1]===row.employment_type &&
    /^(?:self[- ]employed|自雇|自僱|个体经营|個體經營)$/i.test(lines[1]) &&
    lines[2]?.split(/\s*·\s*/)[0]===row.date_range && row.evidence_header===lines.join(' | ');
}

// A virtualized list can unmount the head while rendering its tail. Preserve
// only independently parsed cards, never fill a missing role from history.
export function reconcileExperienceFrames(first, last, finalRows, profileUrl) {
  const clean = text => String(text || '').replace(/[–—]/g,'-').replace(/\s+/g,' ').trim();
  const key = row => JSON.stringify([row.title,row.date_range].map(clean));
  const items = [...finalRows];
  const initial = Array.isArray(first) ? first : first.rows;
  let restored = 0, conflicts = 0;
  let before = items.length;
  for (const row of [...initial].reverse()) {
    const matches = items.filter(item=>key(item)===key(row));
    if (matches.length) {
      const exact = matches.find(item=>clean(item.company)===clean(row.company));
      if (!exact) conflicts++;
      else before=items.indexOf(exact);
      continue;
    }
    if (!row.title || (!row.company && !independentCard(row)) || !row.date_range || !row.evidence_header) {
      conflicts++;
      continue;
    }
    if (before===items.length && items.length===finalRows.length && finalRows.length) {
      before=0;
      conflicts++; // No common card proves the order of the two frames.
    }
    items.splice(before,0,{...row,profile_url:profileUrl,observed_before_scroll:true});
    restored++;
  }
  // Dates shared across employers cannot establish that a final card survived.
  const sameRole=(a,b)=>key(a)===key(b) && clean(a.company)===clean(b.company);
  for (const card of (Array.isArray(last) ? last : last.rows ?? [])) {
    if (!items.some(item=>sameRole(item,card))) conflicts++;
  }
  const repeatedHeaders=new Set();
  const unmatched = frame => {
    const available=items.map(row=>clean(row.date_range));
    // Reconcile counts per frame. A shared date alone never proves duplication.
    const cards=frame.rows || [];
    for (const [i,row] of cards.entries()) {
      const prev=cards[i-1], group=row.group_evidence, raw=clean(row.raw_text);
      if (!prev || !raw || !row.date_range || !row.evidence_header ||
          !sameRole(prev,row) || clean(prev.raw_text)!==raw ||
          group?.method!=='shared_dom_ancestor' || !group.scope_contains_headers ||
          JSON.stringify(prev.group_evidence)!==JSON.stringify(group) ||
          !clean(group.scope_excerpt).includes(raw+' '+raw) ||
          cards.filter(x=>sameRole(x,row)).length!==2 ||
          items.filter(x=>sameRole(x,row)).length!==1) continue;
      available.push(clean(row.date_range));
      repeatedHeaders.add(row.evidence_header);
    }
    return (frame.dates || []).filter(value=>{
      const pos=available.indexOf(clean(value));
      if (pos<0) return true;
      available.splice(pos,1);
      return false;
    });
  };
  const missing=[...new Set([...unmatched(first),...unmatched(last)])];
  return {items, diagnostic:{initial_rows:initial.length,restored,conflicts,unmatched_dates:missing,repeated_headers:[...repeatedHeaders]}};
}

export function mergeExperienceCards(existing, cards, profileUrl) {
  if(!Array.isArray(existing)||!Array.isArray(cards))throw Object.assign(new Error('Invalid experience rows'),{code:'invalid_section_payload',exitCode:75});
  const combined=existing.map(row=>({...row}));
  const comparable=value=>String(value||'').replace(/[–—]/g,'-').replace(/\s+/g,' ').trim();
  for(const card of cards){
    if(!card?.title||(!card.company&&!independentCard(card))||!card.date_range)throw Object.assign(new Error('Invalid experience card'),{code:'invalid_section_payload',exitCode:75});
    const matches=combined.map((row,index)=>({row,index})).filter(({row})=>comparable(row.title)===comparable(card.title)&&comparable(row.date_range)===comparable(card.date_range));
    const exact=matches.filter(({row})=>comparable(row.company)===comparable(card.company));
    const employmentType = /^(?:full[- ]time|part[- ]time|contract|freelance|internship|apprenticeship|permanent|self[- ]employed|全职|兼职|正式|合同|自由职业|全職|兼職|自由職業)$/i;
    const invalidCompany = matches.filter(({row}) => !comparable(row.company) || employmentType.test(comparable(row.company)));
    // Upstream may strip a month when only one endpoint has a month.
    // Replace the fallback only when its own raw text contains the full card date.
    const expandedDate = card.evidence_header ? combined.map((row,index)=>({row,index})).filter(({row})=>{
      const shortDate = comparable(row.date_range);
      const fullDate = comparable(card.date_range);
      const raw = comparable(row.raw_text);
      return !row.evidence_header && shortDate && shortDate !== fullDate
        && /^\d{4} - \d{4}$/.test(shortDate)
        && fullDate.replace(/\b[A-Za-z]{3,9} (?=\d{4}\b)/g,'') === shortDate
        && comparable(row.title) === comparable(card.title)
        && comparable(row.company) === comparable(card.company)
        && raw.includes(fullDate);
    }) : [];
    const match=exact.length===1?exact[0]:matches.length===1 && invalidCompany.length===1?invalidCompany[0]:matches.length===0 && expandedDate.length===1 ? expandedDate[0] : null;
    const entry={...card,profile_url:profileUrl};
    if(match)combined[match.index]={...match.row,...entry};
    else if(matches.length===0){
      // A date fallback may shift the actual role into company and prepend prose.
      // Replace only one uniquely aligned row, backed by the bounded card text.
      const shifted=card.evidence_header&&card.raw_text ? combined.map((row,index)=>({row,index})).filter(({row})=>
        !row.evidence_header && comparable(row.date_range)===comparable(card.date_range) &&
        comparable(row.company)===comparable(card.title) && comparable(row.title) &&
        // Adjacent roles can share a location. Require an exact duplicate of
        // the bounded card with only that location prepended by the fallback.
        (!comparable(card.raw_text).includes(comparable(row.title)) ||
          (comparable(row.title)===comparable(card.location) &&
           comparable(row.location)===comparable(card.location) &&
           comparable(row.raw_text)===comparable(row.title)+' '+comparable(card.raw_text))) &&
        comparable(card.raw_text).includes(comparable(card.title)) &&
        comparable(card.raw_text).includes(comparable(card.date_range))) : [];
      if(shifted.length===1)combined[shifted[0].index]={...entry,recovered_from:shifted[0].row};
      else combined.push(entry);
    }
    else if (!match && matches.length === 1) combined.push(entry);
    // Multiple indistinguishable roles: preserve original evidence instead of guessing.
    for (let index = combined.length - 1; index >= 0; index--) {
      const row = combined[index];
      if (!row.evidence_header && (/^Skills:| · (?:On-site|Hybrid|Remote)$/i.test(row.title || '') ||
          (/,/.test(row.title || '') && comparable(card.raw_text).includes(comparable(row.title)))) &&
          comparable(row.company) === comparable(card.title) &&
          comparable(row.date_range) === comparable(card.date_range)) combined.splice(index, 1);
    }
  }
  return combined;
}

// Date-based upstream fallbacks can mistake years inside a description for a job.
// Preserve rejected rows in diagnostics so partial extraction is never silent.
export function partitionExperienceRows(rows, pageText) {
  const canonical = value => String(value || '').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  const lines = String(pageText || '').split(/\n+/).map(canonical);
  const items = [], rejected = [], ignoredInlineDates = [];
  const body = canonical(pageText);
  // Upstream may truncate "Nov 2018 - 2019" to a year pair. Only restore
  // a month when both the source row and a unique page header agree.
  const visible = lines.filter(Boolean);
  function restoreMonth(row) {
    const years = canonical(row.date_range).match(/^(\d{4})\s*-\s*(\d{4})$/);
    if (!years || !row.title || !row.company || row.evidence_header) return row;
    const raw = canonical(row.raw_text);
    const hits = [];
    for (let i=2; i<visible.length; i++) {
      if (visible[i-2] !== canonical(row.title) || visible[i-1] !== canonical(row.company)) continue;
      const range = visible[i].split(' ·')[0];
      const match = range.match(/^((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?) (\d{4}))\s*-\s*(\d{4})$/i);
      if (!match || match[2] !== years[1] || match[3] !== years[2]) continue;
      const header = visible.slice(i-2,i+1);
      if (raw.startsWith(header.join(' '))) hits.push({...row,date_range:range,start_date:match[1],
        end_date:match[3],evidence_header:header.join(' | '),evidence_lines:header});
    }
    return hits.length===1 ? hits[0] : row;
  }
  for (const original of rows) {
    const row = restoreMonth(original);
    const date = canonical(row.date_range);
    const headerObserved = !date || Boolean(row.evidence_header) || lines.some(line => line === date || line.startsWith(date + ' ·'));
    if (headerObserved) items.push(row);
    else {
      const raw = canonical(row.raw_text);
      const occurrences = lines.filter(line => line.includes(date));
      // The fallback scanner can join two neighbouring cards. Require the
      // entire fragment, a unique inline year and independently dated headers.
      if (/^\d{4} *- *\d{4}$/.test(date) && raw.includes(date)
          && occurrences.length === 1 && body.split(date).length === 2
          && body.includes(raw) && occurrences[0].indexOf(date) > 0) {
        const cards = rows.filter(card => card !== row && card.evidence_header
          && card.title && card.date_range && canonical(card.date_range) !== date
          && canonical(card.evidence_header).includes(canonical(card.title))
          && canonical(card.evidence_header).includes(canonical(card.date_range)));
        const owners = cards.filter(card => canonical(card.description).includes(raw)
          && raw.indexOf(date) > 0 && /[a-z]/i.test(raw.split(date)[0]));
        const titles = cards.filter(card => {
          const title = canonical(card.title);
          if (!title.includes('(' + date + ')') || !raw.endsWith(' ' + title)
              || !lines.includes(title)) return false;
          const prefix = raw.slice(0, -title.length).trim();
          return cards.filter(prev => prev !== card && prev.description
            && prefix.endsWith(canonical(prev.description))
            && canonical(prev.raw_text).endsWith(' ' + prefix)).length === 1;
        });
        if (owners.length + titles.length === 1) {
          ignoredInlineDates.push({date_range:date, reason:titles.length ? 'date_in_card_title' : 'date_in_prose', restored:false});
          continue;
        }
      }
      // Only exclude a fallback when the unique source line proves prose ownership.
      const inline = occurrences.length === 1 && raw.includes(occurrences[0])
        && occurrences[0].indexOf(date) > 0 && /[a-z]/i.test(occurrences[0].split(date)[0])
        && (occurrences[0].includes('(' + date + ')') || /[.!?]$/.test(occurrences[0]))
        && body.includes(raw);
      const owners = inline ? rows.filter(other => other !== row && canonical(other.description).includes(raw)
        && other.evidence_header && lines.some(s => s === canonical(other.title))) : [];
      const previous = items.at(-1);
      const tail = canonical(previous?.description).slice(-80);
      const adjacent = inline && previous?.raw_text && tail.length >= 32 && tail.endsWith(':')
        && body.split(tail + ' ' + raw).length === 2;
      if (owners.length === 1 || adjacent) {
        if (!owners.length) items[items.length-1] = {...previous,
          description:previous.description.trim()+' '+row.raw_text,
          raw_text:previous.raw_text.trim()+' '+row.raw_text};
        ignoredInlineDates.push({date_range:date,reason:'date_in_prose',restored:!owners.length});
      } else rejected.push({reason:'date_not_in_role_header',row});
    }
  }
  // Recovered cards may have been appended after all upstream rows. Restore
  // page order only when each role has a unique adjacent title/date header.
  const positions = items.map(row => {
    const title = canonical(row.title), date = canonical(row.date_range);
    if (!title || !date) return -1;
    const hits = [];
    lines.forEach((line, i) => {
      if (line !== title) return;
      if (lines.slice(i+1, i+3).some(s => s === date || s.startsWith(date + ' ·'))) hits.push(i);
    });
    return hits.length === 1 ? hits[0] : -1;
  });
  const verified = !positions.includes(-1) && new Set(positions).size === items.length;
  const ordered = verified ? items.map((row,i)=>({row,index:positions[i]}))
    .sort((a,b)=>a.index-b.index).map(entry=>entry.row) : items;
  return {items:ordered, rejected, ignoredInlineDates};
}

// Recover only an isolated, country-qualified place line immediately after a
// uniquely matched role/date header. Ambiguous single words remain untouched.
export function recoverExperienceLocations(rows, pageText) {
  const clean=v=>String(v||'').replace(/\s+/g,' ').trim();
  const lines=String(pageText||'').split(/\n+/).map(clean).filter(Boolean);
  return rows.map(row=>{
    if(row.location || !row.description || !row.date_range)return row;
    const matches=[];
    for(let i=0;i<lines.length;i++) {
      if(!(lines[i]===row.date_range || lines[i].startsWith(row.date_range+' ·')))continue;
      const before=lines.slice(Math.max(0,i-4),i);
      if(!before.includes(clean(row.title)) || !before.some(s=>s===clean(row.company)||s.startsWith(clean(row.company)+' ·')))continue;
      const place=lines[i+1]||'';
      if(place.length>100 || !/^[\p{L} .'-]+(?:, [\p{L} .'-]+){1,3}, (?:United Kingdom|China|United States|South Africa|New Zealand|Australia|Canada)$/u.test(place) && !/^[\p{L} .'-]+, (?:United Kingdom|China|United States|South Africa|New Zealand|Australia|Canada)$/u.test(place))continue;
      if(!clean(row.description).startsWith(place+' ') && clean(row.description)!==place)continue;
      matches.push(place);
    }
    if(matches.length!==1)return row;
    const place=matches[0];
    return {...row,location:place,description:clean(row.description).slice(place.length).trim()};
  });
}

// A bridge navigate acknowledgement can precede the new document commit.
export async function navigateExperience(page, target, profile, {timeoutMs=30000,now=Date.now,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}) {
  const start = now();
  const bounded = stagePage(page,{timeoutMs,deadlineMs:start+timeoutMs,now});
  let gotoMs = null;
  let observations = 0;
  try {
    // The caller checks the committed URL and observes the live list through its scroll budget.
    await bounded.goto(target, {waitUntil:'none'});
    gotoMs = now()-start;
    const clean = url => url.split(/[?#]/)[0].replace(/\/$/,'');
    while (true) {
      const obs = unwrapSection(await bounded.evaluate(observeSection));
      const url = obs?.url;
      observations++;
      if (typeof url !== 'string') throw Object.assign(Error('invalid_section_payload'),{code:'invalid_section_payload',exitCode:75});
      if (clean(url) === clean(target) || obs.login || obs.checkpoint ||
          (url !== 'about:blank' && clean(url) !== clean(profile))) {
        assertSectionPage(obs,target);
        return {goto_ack_ms:gotoMs,document_checks:observations,readiness:obs};
      }
      await pause(Math.min(400,Math.max(0,start+timeoutMs-now())));
    }
  } catch (error) {
    error.details = {...error.details, navigation_timings: {goto_ack_ms: gotoMs, document_checks: observations}};
    throw error;
  }
}
