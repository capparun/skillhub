// Shared read-only contract. A missing heading is not evidence of an empty section.
export const unwrapSection = value => value && typeof value === 'object' && 'data' in value && 'session' in value ? value.data : value;
export function sectionResult(items, observation = {}) {
  if (!Array.isArray(items) || items.some(item => !item || typeof item !== 'object' || Array.isArray(item))
      || !observation || typeof observation !== 'object' || Array.isArray(observation)
      || (observation.section_text != null && typeof observation.section_text !== 'string')) {
    throw Object.assign(new Error('Invalid section extraction payload'), {code:'invalid_section_payload',exitCode:75});
  }
  const status = observation.rejected_rows?.length ? 'parser_miss' : items.length ? 'ok' : observation.empty_observed === true && !(observation.candidate_count > 0) ? 'empty_section'
    : observation.heading_found && (observation.candidate_count > 0 || Boolean(observation.section_text?.trim())) ? 'parser_miss' : 'not_rendered';
  return {items, status, diagnostics: {...observation, items_count:items.length}};
}
export function sectionOutput(result, structured = false) {
  if (structured === true || structured === 'true') return result;
  if (['ok','empty_section'].includes(result.status)) return result.items;
  throw Object.assign(new Error(`${result.status}: section extraction; request --diagnostics true for observation details`),
    {code: result.status, exitCode:75, details:result.diagnostics});
}
export function stagePage(page, {timeoutMs=20000} = {}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('timeoutMs must be a positive finite number');
  let navigation = 0;
  let timedOut = false;
  return new Proxy(page, {get(target,key) {
    const original=target[key];
    if (!['goto','wait','evaluate'].includes(key) || typeof original !== 'function') return typeof original === 'function' ? original.bind(target) : original;
    return async (...args) => {
      if(timedOut) throw Object.assign(new Error('Page session stopped after operation timeout'),{code:'page_operation_timeout',exitCode:75});
      if(key==='goto') navigation++;
      const stage=`${key}; navigation=${navigation}`;
      let timer;
      try {
        return await Promise.race([Promise.resolve().then(()=>original.apply(target,args)),new Promise((_,reject)=>{
          timer=setTimeout(()=>{timedOut=true;reject(Object.assign(new Error(`page_operation_timeout: ${stage}`),{code:'page_operation_timeout',exitCode:75}));},timeoutMs);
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
          timedOut = true;
          if (!error.code) error.code = 'page_operation_timeout';
          if (!Number.isInteger(error.exitCode)) error.exitCode = 75;
        }
        throw error;
      } finally {clearTimeout(timer);}
    };
  }});
}
export function observeSection() {
  const main=document.querySelector('[aria-label="Primary content"]') || document.querySelector('main');
  const text=main?.innerText || '';
  const headingFound=text.split(/\n+/).some(line=>/^(Experience|Education|工作经历|教育经历)$/i.test(line.trim()));
  const cards=main?.querySelectorAll('[componentkey^="entity-collection-item--"]');
  return {url:location.href, body_excerpt:(document.body?.innerText || '').slice(0,6000), section_excerpt:text.slice(0,6000), main_observed:Boolean(main),heading_found:headingFound,candidate_count:cards?.length || 0,
    empty_observed:(/Nothing to see for now/i.test(text) && /(?:Education|Experience) that .+ adds will appear here\./i.test(text)) || /no (?:experience|education)(?: entries| added| to show| yet)|hasn['’]t added (?:any )?(?:experience|education)|暂无(?:工作|教育)经历/i.test(text),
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
    const employment=parts.length===1 && /^(permanent|full-time|part-time|contract|freelance|self-employed|internship|apprenticeship|seasonal|全职|兼职)$/i.test(parts[0]) ? parts[0] : '';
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
export function readExperienceCards() {
  const root=document.querySelector('[aria-label="Primary content"]');
  if(!root)return [];
  const clean=v=>String(v||'').replace(/\s+/g,' ').trim();
  const date=/^(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+)?(?:19|20)\d{2}(?:\s*[-–]\s*(?:Present|至今|(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+)?(?:19|20)\d{2}))?(?=\s*·|$)/i;
  const tenure=/^(?:\d+\s+(?:yrs?|years?|mos?|months?)\s*)+$/i;
  const employment=/^(permanent|full-time|part-time|contract|freelance|self-employed|internship|apprenticeship|seasonal|全职|兼职)$/i;
  const links=[...root.querySelectorAll('a[href*="/company/"]')].map(node=>({node,href:node.href,lines:[...node.querySelectorAll('p')].map(p=>clean(p.innerText)).filter(Boolean)})).filter(x=>x.lines.length);
  // Unlinked employers use the same header structure, but have no <a> wrapper.
  for(const p of root.querySelectorAll('p')) {
    const text=clean(p.innerText);
    const groupTenure=tenure.test(text.replace(/^(?:Full-time|Part-time|Contract|Permanent)\s*·\s*/i,''));
    if((!date.test(text)&&!groupTenure)||p.closest('a'))continue;
    const node=p.parentElement;
    const lines=[...node.querySelectorAll('p')].map(n=>clean(n.innerText)).filter(Boolean);
    if(groupTenure){
      if(lines.length!==2||lines[1]!==text)continue;
    }else if(lines.length>4||lines.filter(line=>date.test(line)).length!==1)continue;
    if(!links.some(x=>x.node===node))links.push({node,href:null,lines});
  }
  const groups=new Map(), groupHeaders=[];
  for(const x of links)if(x.lines.length>=2&&tenure.test(x.lines[1].replace(/^(?:Full-time|Part-time|Contract|Permanent)\s*·\s*/i,''))){
    const names=groups.get(x.href)||new Set();names.add(x.lines[0]);groups.set(x.href,names);groupHeaders.push(x);
  }
  const rows=[];
  for(const x of links){
    const index=x.lines.findIndex(s=>date.test(s));
    if(index!==1&&index!==2)continue;
    const range=x.lines[index].match(date)[0];
    let company='',type='';
    if(index===1||(index===2&&employment.test(x.lines[1]))){
      // Self-employment is explicit evidence, never an omitted grouped employer.
      if(index===2&&/^self-employed$/i.test(x.lines[1]))continue;
      let names;
      // Prefer the nearest enclosing group; unlinked role headers have no href.
      for(let ancestor=x.node.parentElement;ancestor&&ancestor!==root;ancestor=ancestor.parentElement){
        const contained=groupHeaders.filter(header=>ancestor.contains?.(header.node));
        if(contained.length){names=new Set(contained.map(header=>header.lines[0]));break;}
      }
      if(!names&&x.href)names=groups.get(x.href);
      if(names?.size!==1)continue;
      company=[...names][0];type=index===2?x.lines[1]:'';
    }else{
      const parts=x.lines[1].split(/\s*·\s*/);company=parts[0];type=parts.slice(1).join(' · ');
    }
    if(!company)continue;
    // The observed parent contains this one role and its own description only.
    const parent=x.node.parentElement;
    const otherHeaders=[...parent.querySelectorAll('a[href*="/company/"]')].filter(a=>a!==x.node&&!x.node.contains(a)&&clean(a.innerText));
    if(otherHeaders.length)continue;
    const description=[...parent.children].filter(n=>n!==x.node&&!n.contains(x.node)).map(n=>{
      const copy=n.cloneNode(true);
      // Remove only the observed LinkedIn badge, not similar user-authored prose.
      for(const badge of copy.querySelectorAll('p')) {
        if(badge.querySelector('svg[id="inbug-fill-small"]') && /^LinkedIn helped me get this job(?: helped me get this job)?$/i.test(clean(badge.textContent)))badge.remove();
      }
      const walker=document.createTreeWalker(copy,NodeFilter.SHOW_TEXT),parts=[];
      while(walker.nextNode())parts.push(walker.currentNode.textContent);
      return parts.join(' ');
    }).join('\n');
    const [start_date,end_date='']=range.split(/\s*[-–]\s*/);
    rows.push({title:x.lines[0],company,employment_type:type,date_range:range,start_date,end_date,
      location:x.lines[index+1]||'',description:clean(description),raw_text:clean(parent.innerText),
      evidence_header:[company,...x.lines].join(' | '),source:'company_link_card'});
  }
  return rows;
}

export function mergeExperienceCards(existing, cards, profileUrl) {
  if(!Array.isArray(existing)||!Array.isArray(cards))throw Object.assign(new Error('Invalid experience rows'),{code:'invalid_section_payload',exitCode:75});
  const combined=existing.map(row=>({...row}));
  const comparable=value=>String(value||'').replace(/[–—]/g,'-').replace(/\s+/g,' ').trim();
  for(const card of cards){
    if(!card?.title||!card.company||!card.date_range)throw Object.assign(new Error('Invalid experience card'),{code:'invalid_section_payload',exitCode:75});
    const matches=combined.map((row,index)=>({row,index})).filter(({row})=>comparable(row.title)===comparable(card.title)&&comparable(row.date_range)===comparable(card.date_range));
    const exact=matches.filter(({row})=>comparable(row.company)===comparable(card.company));
    const match=exact.length===1?exact[0]:matches.length===1?matches[0]:null;
    const entry={...card,profile_url:profileUrl};
    if(match)combined[match.index]={...match.row,...entry};
    else if(matches.length===0){
      // A date fallback may shift the actual role into company and prepend prose.
      // Replace only one uniquely aligned row, backed by the bounded card text.
      const shifted=card.evidence_header&&card.raw_text ? combined.map((row,index)=>({row,index})).filter(({row})=>
        !row.evidence_header && comparable(row.date_range)===comparable(card.date_range) &&
        comparable(row.company)===comparable(card.title) && comparable(row.title) &&
        !comparable(card.raw_text).includes(comparable(row.title)) &&
        comparable(card.raw_text).includes(comparable(card.title)) &&
        comparable(card.raw_text).includes(comparable(card.date_range))) : [];
      if(shifted.length===1)combined[shifted[0].index]={...entry,recovered_from:shifted[0].row};
      else combined.push(entry);
    }
    // Multiple indistinguishable roles: preserve original evidence instead of guessing.
  }
  return combined;
}

// Date-based upstream fallbacks can mistake years inside a description for a job.
// Preserve rejected rows in diagnostics so partial extraction is never silent.
export function partitionExperienceRows(rows, pageText) {
  const canonical = value => String(value || '').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  const lines = String(pageText || '').split(/\n+/).map(canonical);
  const items = [], rejected = [];
  for (const row of rows) {
    const date = canonical(row.date_range);
    const headerObserved = !date || Boolean(row.evidence_header) || lines.some(line => line === date || line.startsWith(date + ' ·'));
    if (headerObserved) items.push(row);
    else rejected.push({reason: 'date_not_in_role_header', row});
  }
  return {items, rejected};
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
