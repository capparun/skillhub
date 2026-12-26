import {canonicalLinkedInProfileUrl} from './profile-url.js';

const fail = code => { throw Object.assign(new Error(code), {code}); };
const keys = ['about','experience','education','certifications','skills','languages','projects','services','featured'];

export function certificateRows(groups) {
  const rows=[];
  for (const nodes of groups) {
    if (!nodes.some(n=>n.tagName==='HR') || !nodes.some(n=>n.tagName==='DIV')) continue;
    const start=nodes[0].tagName==='HR'?1:0;
    if(!nodes.every((n,i)=>(i+start)%2?n.tagName==='HR':n.tagName==='DIV'&&n.innerText.trim())) continue;
    rows.push(...nodes.filter(n=>n.tagName==='DIV').map(n=>n.innerText.trim()));
  }
  return new Set(rows).size===rows.length?rows:[];
}

export function readSkillCards(scope) {
  const owner=/^com\.linkedin\.sdui\.profile\.card\.ref(ACo[A-Za-z0-9_-]+)SkillDetails$/.exec(scope.getAttribute('componentkey') || '')?.[1];
  if(!owner)return [];
  const cards=new Map();
  for(const node of scope.querySelectorAll('[componentkey]')){
    const match=/^com\.linkedin\.sdui\.profile\.skill\((ACo[A-Za-z0-9_-]+),\s*(\d+)\)$/.exec(node.getAttribute('componentkey') || '');
    if(!match || match[1]!==owner || !node.getClientRects().length || node.closest('[aria-hidden="true"]'))continue;
    const text=node.innerText.trim();
    if(!text || cards.has(match[2])) return [];
    cards.set(match[2],text);
  }
  return [...cards.values()];
}

export function observedLanguageNames(text) {
  const lines=String(text ?? '').split(/\n+/).map(line=>line.trim()).filter(Boolean);
  return lines.filter((line,i)=>/proficiency|母语|雙語|熟练|精通/i.test(lines[i+1] ?? '') &&
    !/proficiency|母语|雙語|熟练|精通/i.test(line));
}

export function separateSkillCards(cards, languages, expected) {
  const key=value=>value.normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase();
  const known=new Set(languages.map(key));
  const retained=cards.filter(card=>!known.has(key(card)));
  const groups=retained.map(card=>card.split(/\n[ \t]*\n+/).map(part=>part.trim()).filter(Boolean));
  // A numbered endorsement count describes its skill; it is not another card.
  const endorsementCount=part=>/^\d[\d,. ]*\s+endorsements?$/i.test(part);
  if(expected>0 && retained.length===expected &&
      groups.every(group=>group.length>0 && !endorsementCount(group[0]) && group.slice(1).every(endorsementCount)) &&
      new Set(groups.map(group=>key(group[0]))).size===expected) {
    return {cards:retained,ambiguous:false};
  }
  const split=groups.flat();
  const safeGroups=groups.every(group=>group.length===1 || group.every(part=>
    part.length<=160 && !/\n|endorse|recommend|associated with|技能认可/i.test(part)));
  if(safeGroups && expected>0 && split.length===expected && new Set(split.map(key)).size===expected) {
    return {cards:split,ambiguous:false};
  }
  return {cards:retained,ambiguous:groups.some(group=>group.length>1) || new Set(retained.map(key)).size!==retained.length};
}

export function discoverOwnDetailLinks(anchors, origin, expectedPath) {
  const allowed=new Set(['experience','education','skills','certifications']);
  const result={};
  for(const anchor of anchors){
    if(anchor.excluded || !anchor.visible)continue;
    let url, pathname;
    try {
      url=new URL(anchor.href);
      pathname=decodeURIComponent(url.pathname).replace(/\/$/,'');
    } catch {continue;}
    const prefix=expectedPath+'/details/';
    if(url.origin!==origin || url.username || url.password || !pathname.startsWith(prefix))continue;
    const key=pathname.slice(prefix.length);
    if(allowed.has(key) && !result[key])result[key]=url.href;
  }
  return result;
}

// Serialized by OpenCLI. Never scroll on a different route.
export function frame(expectedPath, detail, expected, parseGroups, parseSkills, splitSkills, languages=[], discoverLinks=()=>({})) {
  const url = location.href;
  const text = document.body?.innerText || '';
  if (/checkpoint|challenge/.test(location.pathname.split('/')[1]) || /verify your identity|unusual activity|temporarily restricted|安全验证|限制访问/i.test(text)) return {error:'verification_required'};
  if (/^\/(login|authwall|uas\/login)/.test(location.pathname) || document.querySelector('input[type=password]')) return {error:'not_logged_in'};
  if (location.origin !== 'https://www.linkedin.com' || decodeURIComponent(location.pathname).replace(/\/$/,'') !== expectedPath) return {error:'profile_identity_mismatch'};
  if (/^ERR_|^Something went wrong$|^No internet connection$|^网络连接错误$/mi.test(text)) return {error:'network_error'};
  const main = document.querySelector('main');
  const hidden = document.hidden;
  const sections = {}, pending = [], empty = [], counts = {}, links = {}, unparsed = [];
  if (!main) return {url,hidden,sections,busy:true};
  const shown = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const busySelector = '[aria-busy=true],[role=progressbar],[class*="skeleton" i],[data-testid*="placeholder" i],[aria-label="In progress" i]';
  const busy = el => el.matches(busySelector) || [...el.querySelectorAll(busySelector)].some(shown);
  const blocks = [...main.querySelectorAll('section')].filter(el=>shown(el) && !el.closest('aside,nav,footer'));
  const placeholders = detail ? [] : blocks.filter(el=> !el.innerText.trim() && el.clientHeight>100);
  const labels = {
    about:/^(About|关于|關於|个人简介|简介|簡介)$/i, experience:/^(Experience|工作经历|工作經歷)$/i,
    education:/^(Education|教育经历|教育經歷|教育背景|學歷)$/i,
    certifications:/^(Licenses\s*(?:&|and)\s*certifications|Certifications|资格认证|执照和认证|執照和認證)$/i,
    skills:/^(Skills|技能)$/i, languages:/^(Languages|语言|語言)$/i, projects:/^(Projects|项目|專案)$/i,
    services:/^(Services|Providing services|服务)$/i, featured:/^(Featured|精选)$/i
  };
  if (!detail) for (const h of main.querySelectorAll('h2,h3')) {
    const title=h.innerText.trim();
    const key=Object.keys(labels).find(k=>labels[k].test(title.replace(/\s*[（(]\d+[）)]$/,'')));
    const block=h.closest('section');
    if (key && !block && shown(h)) unparsed.push(key);
    if (!key || !block || !shown(h) || block.closest('aside')) continue;
    const routeKey=key==='certifications'?'certifications':key;
    const more=[...block.querySelectorAll('a[href]')].find(a=>a.origin===location.origin && decodeURIComponent(a.pathname).replace(/\/$/,'')===expectedPath+'/details/'+routeKey);
    if (more) links[key]=more.href;
    const count=title.match(/[（(](\d+)[）)]$/)?.[1] || more?.innerText.match(/\d+/)?.[0];
    if(count) counts[key]=Number(count);
    const lines=block.innerText.split(/\n+/).map(s=>s.trim()).filter(s=>s && s!==title && !/^(show all\b|see more$|查看全部|显示全部|loading\W*$|加载中)/i.test(s));
    if (busy(block)) pending.push(key);
    if (!lines.length) {pending.push(key);continue;}
    if (lines.length===1 && /^(?:No (?:education|experience|data)(?: to show| available)?|暂无数据)[.!。]?$/i.test(lines[0])) empty.push(key);
    else sections[key]=lines.join('\n');
  }
  if(!detail){
    const primary=main.querySelector('[aria-label="Primary content"]') || main;
    const anchors=[...primary.querySelectorAll('a[href]')].map(anchor=>({
      href:anchor.href,visible:Boolean(shown(anchor)),
      excluded:Boolean(anchor.closest('aside,nav,footer,[aria-hidden="true"]')),
    }));
    for(const [key,url] of Object.entries(discoverLinks(anchors,location.origin,expectedPath)))links[key] ??= url;
  }
  const scope=detail === 'certifications' ? main.querySelector('[componentkey$="CertificationDetailsLevel"]') :
    detail === 'skills' ? main.querySelector('[componentkey^="com.linkedin.sdui.profile.card.ref"][componentkey$="SkillDetails"]') || [...main.querySelectorAll('h1,h2,h3,[role=heading]')].find(h=>/^Skills$|^技能$/i.test(h.innerText.trim()))?.closest('section') : main;
  if(detail && scope && !expected){
    const totals=new Set();
    for(const h of scope.querySelectorAll('h1,h2,h3,[role=heading]')){
      const match=h.innerText.trim().match(/^(.+?)\s*[（(](\d+)[）)]$/);
      if(match && labels[detail]?.test(match[1].trim()) && shown(h))totals.add(Number(match[2]));
    }
    if(totals.size===1)expected=[...totals][0];
  }
  const cards=[];
  const detailDom = detail ? {
    scope_found:Boolean(scope),
    primary_heading_count:main.querySelectorAll('h1,h2,h3,[role=heading]').length,
    matched_skill_heading:[...main.querySelectorAll('h1,h2,h3,[role=heading]')]
      .some(node=>/^(?:Skills|技能)(?:\s*[（(]\d+[）)])?$/i.test(node.innerText.trim())),
    main_busy:busy(main),
    scope_text_length:scope?.innerText.trim().length ?? 0,
    scope_lists:scope?.querySelectorAll('ul,ol,[role=list]').length ?? 0,
    scope_dividers:scope?.querySelectorAll('hr').length ?? 0,
  } : undefined;
  let ambiguousCards=false;
  if (detail === 'skills' && scope) {
    const parsed=splitSkills(parseSkills(scope),languages,expected);
    cards.push(...parsed.cards);
    ambiguousCards=parsed.ambiguous;
  } else if (detail && scope) {
    const lists=[], groups=[];
    for(const parent of new Set([...scope.querySelectorAll('hr')].map(n=>n.parentElement))){
      const nodes=[...parent.children].filter(shown);
      groups.push(nodes);
    }
    for(const l of scope.querySelectorAll('ul,ol,[role=list]')) if(!l.closest('li,aside,nav,[role=listitem]')) lists.push([...l.children].filter(n=>n.matches('li,[role=listitem]')&&shown(n)&&n.innerText.trim()));
    const valid=lists.filter(l=>l.length);
    cards.push(...parseGroups(groups));
    if(!cards.length && valid.length===1) cards.push(...valid[0].map(n=>n.innerText.trim()));
  }
  // Start inside the actual card list. Its viewport can be nested inside main.
  const list=scope?.querySelector('[data-testid="lazy-column"],[data-component-type="LazyColumn"]');
  const anchor=detail ? (scope?.querySelector('hr') || list || scope || main) :
    (main.querySelector('[aria-label="Primary content"],[aria-label="主要内容"]') || main);
  const chain=[];
  for(let el=anchor;el && el!==document.body && el!==document.scrollingElement;el=el.parentElement){
    if(el.clientHeight>0 && el.scrollHeight>el.clientHeight+2 &&
       /auto|scroll/.test(getComputedStyle(el).overflowY))chain.push(el);
  }
  const root=document.scrollingElement;
  if(root?.clientHeight>0 && (!chain.length || root.scrollHeight>root.clientHeight+3))chain.push(root);
  const scroller=chain.find(el=>el.scrollTop+el.clientHeight<el.scrollHeight-3) || chain.at(-1);
  const scroll_top=scroller?.scrollTop, scroll_height=scroller?.scrollHeight;
  const bottom=!!scroller && scroll_top+scroller.clientHeight>=scroll_height-3;
  if(!bottom && scroller)scroller.scrollBy({top:Math.max(1,Math.round(scroller.clientHeight*.85)),behavior:'instant'});
  const scopedSlots=detail && scope ? [...scope.querySelectorAll('section,[data-lazy-mount-id]')]
    .filter(el=>shown(el) && !el.innerText.trim() && el.getBoundingClientRect().height>100) : [];
  placeholders.push(...scopedSlots);
  const scopeBusy=!scope || busy(scope) || (detail && scope.parentElement?.matches('[aria-busy=true]')) || false;
  let document_navigation = null;
  if (!detail) {
    const nav = globalThis.performance?.getEntriesByType?.('navigation')?.[0];
    if (nav?.name && nav.name.split(/[?#]/)[0] === url.split(/[?#]/)[0]) {
      document_navigation = {origin_ms:performance.timeOrigin};
      for (const key of ['requestStart','responseStart','responseEnd','domInteractive','domContentLoadedEventEnd','loadEventEnd'])
        document_navigation[key] = nav[key] > 0 ? Math.round(nav[key]) : null;
    }
  }
  return {url,hidden,document_navigation,bottom,scroll_top,scroll_height,viewport:scroller?.clientHeight,
    scroll_after:scroller?.scrollTop,scroll_depth:chain.indexOf(scroller),scope_busy:scopeBusy,
    detail_dom:detailDom,ambiguous_cards:ambiguousCards,container:scroller?.tagName,sections,counts,links,pending,empty,
    slots:placeholders.map(node => ({
      height:node.clientHeight,
      top:Math.round(node.getBoundingClientRect().top),
      index:blocks.indexOf(node),
      component:node.closest('[componentkey]')?.getAttribute('componentkey')?.split('.').at(-1)?.replace(/^refACo[A-Za-z0-9_-]+/, 'profile') ?? null,
      label:node.getAttribute('aria-label'),
    })),
    placeholders:placeholders.length,busy:scopeBusy || placeholders.length>0 || pending.length>0,
    unparsed, name:detail ? null : main.querySelector('h1,h2')?.innerText.trim(),cards,count:cards.length,expected};
}

const core = ['experience','education'];

// The quiet interval restarts on either content or scroll changes.
// Only stable can certify readiness. All other exits preserve partial observations.
function stopReason(r,{detail,ready,quiet,expired,deferEducation,hasRoute}) {
  const blocked = r.busy || r.placeholders>0 || r.pending?.length>0;
  const measured = Number.isFinite(r.scroll_top) && r.scroll_height>0;
  if (expired) return r.hidden ? 'hidden_timeout' : 'timeout';
  if (detail) {
    if (blocked) return;
    if (!r.bottom) return measured && r.count>0 && quiet>=8000 ? 'detail_scroll_stalled' : undefined;
    if (ready && quiet>=750) return 'stable';
    if (!r.expected && r.count>0 && quiet>=4500) return 'observed_unverified_total';
    if (r.expected>0 && r.count===r.expected && r.ambiguous_cards && !r.hidden && quiet>=4000)
      return 'ambiguous_cards_stable';
    return;
  }
  const coreReady = ready && !core.some(k=>r.pending?.includes(k) || r.unparsed?.includes(k));
  if (!r.bottom) {
    if (deferEducation && coreReady && r.name && r.hidden===false && r.bottom===false &&
        r.busy===false && r.placeholders===0 && measured && quiet>=2000) return 'core_ready_scroll_stalled';
    return;
  }
  if (coreReady && !blocked && quiet>=750) return 'stable';
  if (coreReady && r.placeholders>0 && quiet>=2000) return 'stable_with_unresolved_slots';
  if (hasRoute && quiet>=4000) return 'detail_routes_ready_homepage_partial';
  if (quiet<8000 || !r.name) return;
  if (r.hidden) return 'hidden_stalled';
  if (deferEducation && r.placeholders===0 && r.sections.experience && !r.sections.education &&
      r.pending?.length && r.pending.every(k=>k==='education') && !r.unparsed?.length)
    return 'education_deferred_homepage_partial';
}

export async function observe({url,detail=false,budget=45000,homeGraceMs=0,requestedDetails=[],deferEducation=false,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),read}) {
  const start=now(), trace=[];
  const observedLinks=Object.create(null);
  const originalBudget=budget;
  const seenCore=new Set();
  let previous, since, r, reason, name, lastPosition, stationarySince;
  do {
    r=await read();
    if(r?.error) fail(r.error);
    if(!r || new URL(r.url).origin!==new URL(url).origin || decodeURIComponent(new URL(r.url).pathname).replace(/\/$/,'')!==decodeURIComponent(new URL(url).pathname).replace(/\/$/,'')) fail('profile_identity_mismatch');
    if(!detail && name && r.name && name!==r.name) fail('profile_identity_mismatch');
    name ||= r.name;
    Object.assign(observedLinks,r.links);
    const elapsed=now()-start;
    // A late core body can expose the next lazy slot just before the cutoff.
    // Only a newly rendered core section earns time, never spinner/scroll churn.
    if (!detail && !r.hidden && homeGraceMs>0 && elapsed<originalBudget) {
      for (const key of core) {
        if (!r.sections[key] || seenCore.has(key)) continue;
        seenCore.add(key);
        if (r.pending?.length || r.placeholders>0 || r.busy)
          budget=Math.max(budget,Math.min(originalBudget+homeGraceMs,elapsed+10000));
      }
    }
    const token=JSON.stringify([r.expected,r.sections,r.empty,r.pending,r.busy,r.bottom,r.count,r.cards,r.counts,r.links,r.name,r.placeholders,r.unparsed,r.hidden,r.detail_dom?.scope_text_length,r.detail_dom?.scope_dividers,r.ambiguous_cards]);
    const position=JSON.stringify([r.container,r.scroll_depth,r.viewport,r.scroll_top,r.scroll_height]);
    const moved=position!==lastPosition;
    if(moved){stationarySince=elapsed;lastPosition=position;}
    if(token!==previous || moved){
      since=elapsed; previous=token;
      trace.push({ms:elapsed,container:r.container,depth:r.scroll_depth,viewport:r.viewport,scroll_after:r.scroll_after,scope_busy:r.scope_busy,expected:r.expected,scroll_top:r.scroll_top,scroll_height:r.scroll_height,hidden:r.hidden,bottom:r.bottom,busy:r.busy,placeholders:r.placeholders,slots:r.slots,pending:r.pending,observed:Object.keys(r.sections),count:r.count,detail_dom:r.detail_dom});
    }
    const ready=detail ? r.expected>0 && r.count===r.expected && !r.ambiguous_cards :
      core.every(k=>r.sections[k] || r.empty?.includes(k));
    reason=stopReason(r, {
      detail,ready,quiet:elapsed-since,expired:elapsed>=budget,deferEducation,
      hasRoute:requestedDetails.some(key=>observedLinks[key])
    });
    if(reason) break;
    await sleep(Math.min(budget-elapsed,r.bottom&&!ready?750:400));
  } while(now()-start<budget);
  reason ||= r.hidden?'hidden_timeout':'timeout';
  const states=Object.fromEntries(keys.map(k=>[k,r.unparsed?.includes(k)&&!r.sections[k]?'parser_miss':r.pending?.includes(k)?'loading':r.empty?.includes(k)?'empty_section':r.sections[k]?'visible_summary_only':reason==='stable'?'not_observed':'not_rendered']));
  return {...r,...(!detail ? {home_grace_ms:budget-originalBudget} : {}),stationary_ms:now()-start-stationarySince,links:observedLinks,states,reason,elapsed_ms:now()-start,trace};
}

export async function loadSections(page,url,deadline,expected=0,kind=expected>0?'certifications':null,languageSummary,requestedDetails=[],deferEducation=false){
  const detail=Boolean(kind);
  if(!canonicalLinkedInProfileUrl(url)) fail('profile_identity_mismatch');
  const path=decodeURIComponent(new URL(url).pathname).replace(/\/$/,'')+(detail?'/details/'+kind:'');
  const budget=Math.min(45000,(deadline??Infinity)-Date.now());
  if(budget<=0) fail('page_operation_timeout');
  const homeGraceMs=!detail && deferEducation && Number.isFinite(deadline)
    ? Math.max(0,Math.min(10000,deadline-Date.now()-budget-120000)) : 0;
  return observe({url:new URL(path,'https://www.linkedin.com').href,detail,budget,homeGraceMs,requestedDetails,deferEducation,
    read:()=>page.evaluate('(()=>{return ('+frame.toString()+')('+JSON.stringify(path)+','+JSON.stringify(kind)+','+expected+','+certificateRows.toString()+','+readSkillCards.toString()+','+separateSkillCards.toString()+','+JSON.stringify(observedLanguageNames(languageSummary))+','+discoverOwnDetailLinks.toString()+');})()')});
}
