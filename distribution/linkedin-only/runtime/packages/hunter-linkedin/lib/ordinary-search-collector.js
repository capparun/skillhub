import {profileReferenceFromKeys} from './profile-reference.js';
import {createHash} from 'node:crypto';

const fail=code=>{throw Object.assign(new Error(code),{code});};
export function queryKey(value){
  let url;try{url=new URL(value);}catch{fail('invalid_search_url');}
  if(url.origin!=='https://www.linkedin.com'||url.pathname!=='/search/results/people/')fail('unexpected_search_page');
  const ignored=new Set(['page','origin','sid','searchId','refId','trackingId','trk','sessionId']);
  const pairs=[...url.searchParams].filter(([key])=>!ignored.has(key)).sort(([a,b],[c,d])=>a.localeCompare(c)||b.localeCompare(d));
  return createHash('sha256').update(JSON.stringify(pairs)).digest('hex');
}
export function pageURL(base,page){const url=new URL(base);queryKey(url.href);url.searchParams.set('page',String(page));return url.href;}
export function inspectOrdinarySearchDOM(mode='inspect'){
  const rendered=node=>node.getClientRects?.().length>0;
  const mains=[...document.querySelectorAll('main')].filter(node=>node.tagName==='MAIN');
  const visible=mains.filter(rendered);
  const root=visible.find(node=>node.querySelector('[componentkey^="SearchResultssnippet_"]'))
    ??visible[0]??document.querySelector('main')??document;
  const url=location.href;
  const headings=[...root.querySelectorAll('h1,h2,h3,[role="alert"]')].map(e=>e.textContent.trim()).join('\n');
  const login=/\/login|\/authwall|\/uas\/login/.test(location.pathname);
  const verification=/\/checkpoint/.test(location.pathname);
  const blocked=/commercial use limit|you(?:'|’)ve reached.*search limit|you have reached.*search limit|upgrade to search more|已达到.*搜索.*限制/i.test(headings);
  // Cards, not whole-page text: mutual-connection lines can also contain "LinkedIn Member".
  const anonymousName=/LinkedIn Member|领英会员|LinkedIn会员/i;
  const cardLike=e=>Boolean(e.querySelector('a[href*="/in/"]'))||anonymousName.test(e.textContent||'');
  let items=[],matchedSelector='';
  // Current LinkedIn builds obfuscate class names but keep role=list/listitem; anonymous
  // cards expose no profile link, so class-based selectors alone cannot see them.
  const lists=[...root.querySelectorAll('[role="list"]')].map(list=>{
    const all=[...list.querySelectorAll('[role="listitem"]')];
    return {all,parent:list.parentElement,likes:all.filter(cardLike).length};
  }).filter(entry=>entry.likes>0);
  // Search-specific markers identify result lists even when their parents differ.
  // Do not merge every list: recommendations and mutual contacts also contain /in/ links.
  const isSearchCard=item=>[item,...(item.querySelectorAll?.('[componentkey]')??[])].some(node=>
    /^SearchResultssnippet_ACo[A-Za-z0-9_-]+$/.test(node.getAttribute?.('componentkey')||''));
  const searchLists=lists.filter(entry=>entry.all.some(isSearchCard));
  if(searchLists.length){
    items=[...new Set(searchLists.flatMap(entry=>entry.all))];
    matchedSelector='search-result-marked lists [role="listitem"]';
  }
  else if(lists.length){
    // LinkedIn can split one result page into sibling role=list containers (for example
    // named cards in one list and visibility-limited cards in another). Group lists by
    // their parent container and read the whole group instead of the single largest list.
    const groups=new Map();
    for(const entry of lists){
      const key=entry.parent??root;
      const group=groups.get(key)??{items:[],likes:0};
      group.items.push(...entry.all);group.likes+=entry.likes;groups.set(key,group);
    }
    const best=[...groups.values()].sort((a,b)=>b.likes-a.likes)[0];
    items=[...new Set(best.items)];matchedSelector='[role="list"] [role="listitem"]';
  }
  else for(const selector of ['li.reusable-search__result-container','.entity-result__item','[data-test-id="search-result-card"]','[data-chameleon-result-urn]','li.artdeco-list__item']){
    const matches=[...root.querySelectorAll(selector)].filter(cardLike);
    if(matches.length){items=matches;matchedSelector=selector;break;}
  }
  // OpenCLI serializes this function. Use the same DOM selection in both calls.
  const scrollable=node=>node?.clientHeight>0 && node.scrollHeight>node.clientHeight+3
    && /^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY);
  let scroller=items[0]?.parentElement;
  while(scroller && !(scrollable(scroller) && (items.length<2 || scroller.contains(items.at(-1)))))
    scroller=scroller.parentElement;
  const workspace=document.querySelector('main#workspace');
  scroller??=scrollable(workspace)?workspace:document.scrollingElement??document.documentElement;
  if(mode==='scroll'){
    if(!login&&!verification&&!blocked&&scroller)scroller.scrollTop+=Math.max(500,scroller.clientHeight*0.85);
    return;
  }
  const results=[],seen=new Set(),resultCards=[];
  const unresolvedReferences=[],unlinkedHeaders=[];
  const identities={identified:0,visibility_limited:0,unresolved:0,cards:items.length,source:items.length?'result_cards':'link_fallback'};
  // 1 = added, 0 = valid duplicate card, -1 = link outside the profile URL contract.
  // textContent concatenates card lines without separators, so "headline" and "location"
  // cannot be told apart afterwards. innerText keeps the rendered line breaks; card
  // parsing uses it when the browser provides it.
  const cardLines=element=>String(element.innerText??'').split('\n').map(s=>s.replace(/\s+/g,' ').trim()).filter(Boolean);
  const cardOpenToWork=element=>{
    const labels=[...(element.querySelectorAll?.('[alt], [aria-label]')??[])].map(e=>e.getAttribute('alt')||e.getAttribute('aria-label')||'');
    const evidence=labels.find(text=>/#?open\s*to\s*work|愿意接受工作机会|正在求职/i.test(text))||'';
    return {status:evidence?'publicly_visible':'not_observed',source:location.href,observed_at:new Date().toISOString(),evidence};
  };
  const add=(link,rawName,rawLines=[],openToWork={status:'unknown',source:location.href,observed_at:new Date().toISOString(),evidence:''})=>{
    try{const u=new URL(link.href);if(!/^(www\.)?linkedin\.com$/.test(u.hostname)||!/^\/in\/[^/]+\/?$/.test(u.pathname))return -1;
      u.hostname='www.linkedin.com';u.search='';u.hash='';u.pathname=u.pathname.replace(/\/$/,'')+'/';
      const id=u.pathname.split('/')[2];if(seen.has(id))return 0;seen.add(id);results.push({profileId:id,profileUrl:u.href,rawName:rawName.replace(/\s+/g,' ').trim(),rawLines:rawLines.slice(0,8),openToWork});return 1;
    }catch{return -1;}
  };
  for(const [index,item] of items.entries()){
    const link=item.querySelector('a[href*="/in/"]');
    const keys=[item,...(item.querySelectorAll?.('[componentkey]')??[])].map(node=>node.getAttribute?.('componentkey')||'');
    if(!link){
      unresolvedReferences.push({component_keys:keys,rawLines:cardLines(item),rawName:item.textContent||'',source_url:url,openToWork:cardOpenToWork(item)});
      // Hidden cards concatenate paragraphs in textContent. A mutual contact
      // or headline can mention a member even while the header is pending.
      const first=item.querySelectorAll?.('p')?.[0];
      const header=(first ? first.textContent : (item.innerText||item.textContent)?.split(/\r?\n/)[0])?.trim()??'';
      const flat=!first&&!item.innerText&&!/[\r\n]/.test(item.textContent??'');
      const marker=header.match(flat?/^(LinkedIn Member|领英会员|LinkedIn会员)(?=\s|$)/i:/^(LinkedIn Member|领英会员|LinkedIn会员)$/i)?.[1]??null;
      unlinkedHeaders.push({position:index+1,source:first?'paragraph':flat&&marker!==header?'flat_prefix':'line',marker});
      identities[marker?'visibility_limited':'unresolved']++;
      continue;
    }
    const state=add(link,item.textContent||link.textContent||'',cardLines(item),cardOpenToWork(item));
    // Keep a local node for each unique result, even across missing or duplicate links.
    if(state===1){resultCards.push(item);results.at(-1).component_keys=keys;}
    identities[state<0?'unresolved':'identified']++;
  }
  if(!items.length){for(const link of root.querySelectorAll('a[href*="/in/"]')){
    const text=link.textContent?.trim()??'';if(text.length>=30&&/(?:•\s*(?:1st|2nd|3rd)|Connect|Follow|Message|加为好友|发消息)/i.test(text))add(link,text,cardLines(link));
  }identities.identified=results.length;identities.cards=results.length;}
  const resultCardSignature=items.slice(0,40).map(item=>{
    const link=item.querySelector('a[href*="/in/"]');
    const href=link?String(link.href).replace(/[?#].*$/,''):'anon';
    const text=(item.textContent||'').replace(/\s+/g,' ').trim().slice(0,80);
    return href+'|'+text;
  }).join('\n').slice(0,4096);
  const controls=[...document.querySelectorAll('button,[role="button"],a[aria-label],label[for]')];
  const filterState={
    source:'visible_dom',
    controls:controls.filter(e=>e.getClientRects().length>0).map(e=>({text:(e.getAttribute('aria-label')||e.textContent||'').replace(/\s+/g,' ').trim(),role:e.getAttribute('role')||e.tagName?.toLowerCase(),pressed:e.getAttribute('aria-pressed'),expanded:e.getAttribute('aria-expanded')})).filter(e=>e.text&&e.text.length<=100).slice(0,80),
    selected:[...document.querySelectorAll('input[type="checkbox"]:checked,[role="checkbox"][aria-checked="true"],[aria-pressed="true"]')].filter(e=>e.getClientRects().length>0||[...(e.labels??[])].some(label=>label.getClientRects().length>0)).map(e=>({text:(e.getAttribute('aria-label')||e.textContent||'').replace(/\s+/g,' ').trim(),evidence:e.checked?'checked':'aria_selected'})).filter(e=>e.text&&e.text.length<=100).slice(0,40),
    scope:'visible controls and explicit selection attributes; displayed labels alone are not proof of selection'
  };
  const nextLabel=/^(?:(?:Go to (?:the )?)?Next(?: page)?|(?:前往|转到|轉到|跳转到)?\s*下\s*(?:一\s*)?[页頁])$/i;
  const pagerLinks=[...document.querySelectorAll('a[rel="next"],nav a[href*="page="]')].filter(e=>e.href);
  const next=[...new Set([...controls,...pagerLinks])].filter(e=>e.getClientRects().length>0 &&
    [e.getAttribute('aria-label'),e.textContent].some(text=>nextLabel.test((text||'').trim())));
  if(!next.length){
    const current=new URL(url);
    const expected=Number(current.searchParams.get('page')||1)+1;
    current.searchParams.delete('page');current.searchParams.sort();
    for(const link of pagerLinks){
      if(!link.getClientRects().length)continue;
      const target=new URL(link.href,url);
      if(target.origin!==current.origin||target.pathname!==current.pathname||
          target.searchParams.get('page')!==String(expected))continue;
      target.searchParams.delete('page');target.searchParams.sort();
      if(target.search===current.search)next.push(link);
    }
  }
  const nextExists=next.length===1;
  const nextEnabled=nextExists&&!next[0].disabled&&next[0].getAttribute('aria-disabled')!=='true';
  const nextRect=nextExists?next[0].getBoundingClientRect():null;
  const nextInViewport=!!nextRect&&nextRect.top>=0&&nextRect.bottom<=innerHeight;
  const ordinal=node=>{
    const values=[node.textContent,node.getAttribute('aria-label')].map(value=>
      String(value||'').trim().match(/^(?:(?:Go to )?Page\s+|(?:前往|转到|轉到|跳转到)?\s*第\s*)?(\d+)(?:\s*[页頁])?$/i)?.[1]).filter(Boolean);
    return new Set(values).size===1?Number(values[0]):null;
  };
  const currentControls=[...document.querySelectorAll('[aria-current="page"]')];
  const selected=currentControls.map(ordinal).filter(Boolean);
  // Record layout only. Do not duplicate card text or account identifiers in traces.
  const ancestors=[];
  for(let node=items[0];node&&ancestors.length<20;node=node.parentElement){
    if(!node.tagName)continue;
    const style=getComputedStyle(node);
    ancestors.push({tag:node.tagName,display:style.display,visibility:style.visibility,
      overflow:style.overflowY,height:node.clientHeight,total:node.scrollHeight,
      rendered:rendered(node),selected:node===scroller});
  }
  // A hidden shell can expose stale links or an empty-state heading without any cards.
  const hiddenMain=mains.length>0 && !visible.length && !rendered(root)
    && typeof root.getClientRects==='function' && typeof getComputedStyle==='function'
    && getComputedStyle(root).display!=='contents';
  // Hidden innerText joins fields. Accept only an unambiguous search-card structure.
  // Keep only counts, never names, URLs or page text in failure diagnostics.
  const structure={paragraph_counts:{},outcomes:{},by_shape:{}};
  const count=(map,key)=>{map[key]=(map[key]??0)+1;};
  const structuralLines=(item,row)=>{
    const nodes=[...item.querySelectorAll('p')];
    count(structure.paragraph_counts,nodes.length);
    const track=outcome=>{
      count(structure.outcomes,outcome);
      count(structure.by_shape,nodes.length+':'+outcome);
    };
    const reject=reason=>{track(reason);return null;};
    if(!isSearchCard(item)&&!item.matches?.('li.reusable-search__result-container,.entity-result__item'))return reject('unmarked_card');
    const [header,headline,locationLine,...extra]=nodes;
    if(nodes.length<3)return reject('paragraph_count');
    // A trailing mutual-connection block may link to other people. It must
    // never supply the primary identity, headline, or location.
    const profileSelector='a[href*="/in/"]';
    const mutual=n=>/\bmutual connections?\b|共同(?:好友|联系人|聯絡人|人脉|人脈)/i.test(n.textContent||'');
    // Only ignore labelled context after the three primary fields.
    const history=n=>/^(?:Current|Past|现任|曾任|過去|現任)\s*[:：]\s*\S/i.test(n.textContent.trim());
    const profileLinks=[...item.querySelectorAll(profileSelector)];
    const fields=[header,headline,locationLine];
    // Only trust a separate primary block when it contains exactly these fields.
    // An unrelated profile link outside that block still fails the identity check.
    let block=header.parentElement;
    while(block && block!==item && !fields.every(n=>block.contains(n)))block=block.parentElement;
    const separate=Boolean(block && block!==item && item.contains(block) &&
      block.querySelectorAll('p').length===3 && extra.every(n=>!block.contains(n)));
    if(extra.length){
      const kinds=extra.map(n=>mutual(n)?'mutual':(n.querySelector?.(profileSelector)||profileLinks.some(link=>n.contains?.(link)))?'other_profile':
        history(n)?'history':n.querySelector?.('button,[role="button"]')?'action':
        n.textContent.trim()?'text':'blank');
      const shape=[separate?'separate':'shared',...kinds.slice(0,5)].join(':');
      count(structure.tail_shapes??={},shape);
      if(kinds.includes('other_profile')||(!separate&&kinds.some(k=>k!=='mutual'&&k!=='history')))
        return reject('paragraph_count');
    }
    const innerLink=header.querySelector(profileSelector);
    const parentLink=header.closest?.(profileSelector);
    // A single target may wrap the primary block AND its mutual-contact summary.
    // Only accept this when the summary is separate and no other target is present.
    const spansExtra=parentLink && extra.some(n=>parentLink.contains(n));
    const wholeCard=spansExtra && separate && profileLinks.includes(parentLink) &&
      profileLinks.every(link=>link===parentLink || extra.some(n=>n.contains(link)) ||
        new URL(link.href).pathname===new URL(parentLink.href).pathname) && fields.every(n=>parentLink.contains(n)) &&
      extra.every(n=>mutual(n)&&parentLink.contains(n));
    if(!innerLink && !(parentLink && profileLinks.includes(parentLink) && (!spansExtra||wholeCard))){
      // Record relationships only, never raw text, attributes or member URLs.
      const primary=profileLinks.filter(link=>!extra.some(n=>n.contains(link)));
      const relation=parentLink?(profileLinks.includes(parentLink)?'wrapper_crosses_boundary':'outside_card'):!primary.length?'extra_only':
        primary.some(link=>link.parentElement && link.parentElement===header.parentElement)?'sibling':
        primary.some(link=>block && block!==item && block.contains(link))?'same_block':'elsewhere';
      const name=header.textContent.split('•')[0].trim();
      const label=primary.some(link=>name&&link.textContent?.trim()===name)?'name_match':
        primary.some(link=>link.textContent?.trim())?'other_label':'no_text';
      count(structure.missing_header_shapes??={},relation+':'+label);
      return reject('header_link_missing');
    }
    count(structure.header_links??={},innerLink?'inside':wholeCard?'whole_card':'wrapper');
    if(fields.slice(1).some(n=>history(n)||mutual(n)||n.querySelector(profileSelector)))return reject('ambiguous_field');
    const links=profileLinks.filter(link=>!extra.some(n=>n.contains(link)));
    if(!links.length||links.some(link=>{
      const target=new URL(link.href);
      return !/^https:\/\/(www\.)?linkedin\.com$/.test(target.origin)||
        !['/in/'+row.profileId,'/in/'+row.profileId+'/'].includes(target.pathname);
    }))return reject('profile_link_mismatch');
    if(fields.some(n=>n.closest('[hidden],[aria-hidden="true"],[inert]')?.closest('[role="listitem"]')))return reject('hidden_field');
    if(fields.some(n=>n.querySelector('button,br')||[...(n.querySelectorAll?.('[aria-hidden="true"]')??[])].some(child=>child.textContent.trim())))return reject('mixed_content');
    const lines=fields.map(n=>n.textContent.replace(/\s+/g,' ').trim());
    if(lines.some(line=>!line||line.length>400))return reject('field_length');
    const namedHeader=/^.+?(?:\s*[•·]\s*|\s+)(?:1st|2nd|3rd|[123]\s*度)\s*\+?$/i.test(lines[0]);
    const plainName=/^[\p{L}\p{M} .’'-]{2,100}$/u.test(lines[0]) &&
      !anonymousName.test(lines[0]) && (innerLink?.textContent?.trim()===lines[0] ||
        (parentLink && separate && isSearchCard(item)));
    if(!namedHeader&&!plainName){
      count(structure.header_formats??={},lines[0].includes('•')?'bullet':/\d(?:st|nd|rd|度)/i.test(lines[0])?'degree_without_bullet':'other');
      return reject('header_format');
    }
    track('accepted');
    return lines;
  };
  if(hiddenMain){
    if(mains.length!==1)structure.gate='multiple_mains';
    else if(document.visibilityState!=='hidden')structure.gate='document_not_hidden';
    else if(!items.length)structure.gate='no_cards';
    else if(!results.length)structure.gate='no_identified_cards';
    else{
      const lines=resultCards.map((item,i)=>structuralLines(item,results[i]));
      structure.gate=items.length===results.length && lines.every(Boolean)?'accepted':'card_rejected';
      results.forEach((row,i)=>{
        if(!lines[i])return;
        row.rawLines=lines[i];row.rawName=lines[i][0];row.card_source='background_dom';
        row.openToWork.status='unknown';row.openToWork.evidence='';
      });
    }
  }
  const hiddenNext=controls.filter(e=>!rendered(e)&&
    [e.getAttribute('aria-label'),e.textContent].some(text=>nextLabel.test((text||'').trim())));
  // A standalone Next may belong to a carousel. Require adjacent page numbers
  // and the active page in the same small control group inside search results.
  const pageNumber=Number(new URL(url).searchParams.get('page')||1);
  // Some numeric pagers mark the active button instead of aria-current=page.
  // A non-nav strip must independently establish that these are page numbers.
  const pagerSelector='nav,[role="navigation"],.artdeco-pagination';
  const pageLabel=node=>/(?:\bpage\b|[页頁])/i.test(node.getAttribute('aria-label')||'');
  const excluded='[role="listitem"],[aria-roledescription="carousel"]';
  function pageStrip(current){
    if(current.getAttribute('aria-current')!=='true'||!pageLabel(current)||
       !root.contains?.(current)||current.closest(excluded))return null;
    let group=current.parentElement;
    for(let depth=0;group&&group!==root&&depth<6;depth++,group=group.parentElement){
      if(group.querySelector('[role="listitem"],a[href*="/in/"]'))return null;
      const nodes=controls.filter(node=>group.contains(node));
      if(nodes.length<3)continue;
      const first=ordinal(nodes[0]);
      if(!first || !nodes.every((node,i)=>pageLabel(node) && ordinal(node)===first+i &&
        (hiddenMain||rendered(node)) && !node.closest(excluded)))return null;
      if(nodes.some(node=>node!==current && ['aria-current','aria-selected','aria-pressed']
        .some(key=>['page','true'].includes(node.getAttribute(key)))))return null;
      return group;
    }
    return null;
  }
  const strips=new Map();
  const alternate=controls.filter(node=>(hiddenMain||rendered(node)) && ordinal(node) &&
    ['aria-current','aria-pressed','aria-selected'].some(key=>node.getAttribute(key)==='true') &&
    (node.parentElement?.closest?.(pagerSelector)||node.getAttribute('aria-current')==='true'&&pageLabel(node)))
    .filter(node=>{
      // A semantic nav can also contain a verified numeric strip. Only a
      // validated strip counts as proof for hidden mixed-result pages.
      const group=pageStrip(node);
      if(group)strips.set(node,group);
      return !!group || !!node.parentElement?.closest?.(pagerSelector);
    });
  if(!currentControls.length && alternate.length===1){
    currentControls.push(alternate[0]);
    selected.push(ordinal(alternate[0]));
  }
  let numberedNext=false;
  if((hiddenMain || !hiddenNext.length) && alternate.every(node=>node===currentControls[0]) && hiddenNext.length<=1 && !next.length && currentControls.length===1 && selected[0]===pageNumber){
    const current=currentControls[0];
    const arrow=hiddenNext[0];
    const enabled=node=>!node.disabled && node.getAttribute('aria-disabled')!=='true';
    if((hiddenMain||rendered(current)) && root.contains?.(current) && !current.closest(excluded) && (!arrow || (enabled(arrow)&&!arrow.closest(excluded)))){
      let group=current.parentElement;
      for(let depth=0;group&&group!==root&&depth<6;depth++,group=group.parentElement){
        if(group.querySelector('[role="listitem"],a[href*="/in/"]'))break;
        // A separately labelled numeric strip proves its own successor.
        // Only the conventional arrow-based path needs a shared container.
        if(arrow && strips.get(current)!==group && !group.contains(arrow))continue;
        if((!arrow || alternate.includes(current)) && !group.matches(pagerSelector) && strips.get(current)!==group)continue;
        const numbers=[...group.querySelectorAll('button,[role="button"]')].filter(node=>ordinal(node)===pageNumber+1);
        if(numbers.length===1 && (hiddenMain||rendered(numbers[0])) && enabled(numbers[0]) && !numbers[0].closest(excluded))numberedNext=true;
        break;
      }
    }
  }
  // Diagnostics only. Numeric controls outside a pager can be filters or carousels.
  // Never export control text or use these counts as permission to advance.
  const ordinalSummary={inside_pager:0,inside_main:0,disabled_current:0,marked_current:0,
    adjacent_groups:0,adjacent_in_pager:0,adjacent_in_card:0};
  if(!next.length){
    const groups=new Set();
    const numeric=controls.filter(node=>ordinal(node));
    for(const node of numeric){
      if(node.closest?.(pagerSelector))ordinalSummary.inside_pager++;
      if(root.contains?.(node))ordinalSummary.inside_main++;
      if(ordinal(node)!==pageNumber)continue;
      if(node.disabled||node.getAttribute('aria-disabled')==='true')ordinalSummary.disabled_current++;
      if(['aria-current','aria-selected','aria-pressed'].some(key=>['true','page'].includes(node.getAttribute(key))))ordinalSummary.marked_current++;
      let parent=node.parentElement;
      for(let depth=0;parent && parent!==root && depth<6;depth++,parent=parent.parentElement){
        if(!parent.contains || !numeric.some(other=>ordinal(other)===pageNumber+1 && parent.contains(other)))continue;
        groups.add(parent);
        break;
      }
    }
    for(const group of groups){
      const siblings=numeric.filter(node=>group.contains(node));
      const ordered=siblings.every((node,i)=>!i || ordinal(node)===ordinal(siblings[i-1])+1);
      const labels=controls.filter(node=>group.contains(node)&&!ordinal(node)).map(node=>node.getAttribute('aria-label')||'');
      const markers=siblings.filter(node=>ordinal(node)===pageNumber).map(node=>({
        current:node.getAttribute('aria-current')==='true',
        selected:node.getAttribute('aria-selected')==='true',
        pressed:node.getAttribute('aria-pressed')==='true',
        ancestor_selected:!!node.parentElement?.closest?.('[aria-current="true"],[aria-current="page"],[aria-selected="true"]'),
        active_label:/(?:current|当前|目前|當前|已选|已選)/i.test(node.getAttribute('aria-label')||'')
      }));
      (ordinalSummary.groups??=[]).push({count:siblings.length,ordered,
        page_labels:siblings.filter(pageLabel).length,markers,
        in_main:!!root.contains?.(group),other_controls:labels.length,
        next_labels:labels.filter(label=>/next|下[一個个]?[页頁]|下一/i.test(label)).length,
        previous_labels:labels.filter(label=>/prev|上[一個个]?[页頁]|上一/i.test(label)).length});
      ordinalSummary.adjacent_groups++;
      if(group.closest?.(pagerSelector))ordinalSummary.adjacent_in_pager++;
      if(group.closest?.('[role="listitem"],[aria-roledescription="carousel"]'))ordinalSummary.adjacent_in_card++;
    }
  }
  const layout={unlinked_headers:unlinkedHeaders,verified_page_strips:strips.size,...(!next.length?{ordinal_summary:ordinalSummary}:{}),alternate_markers:alternate.length,current_markers:currentControls.length,ordinal_controls:controls.filter(node=>ordinal(node)).length,numbered_next:numberedNext,...(hiddenMain?{structure}:{}),hidden_main:hiddenMain,identified_links:identities.identified,
    cards_with_paragraphs:items.filter(item=>item.querySelectorAll?.('p')?.length>=2).length,
    mains:mains.length,rendered_mains:visible.length,visibility:document.visibilityState,
    ready:document.readyState,cards:items.length,
    rendered_cards:items.every(e=>e.getClientRects)?items.filter(rendered).length:null,
    multiline:results.filter(r=>r.rawLines.length>1).length,
    controls:controls.length,rendered_controls:controls.filter(rendered).length,
    pager_links:pagerLinks.length,next_matches:next.length,
    hidden_next:hiddenNext.length,
    hidden_next_disabled:hiddenNext.filter(e=>e.disabled||e.getAttribute('aria-disabled')==='true').length,
    hidden_next_in_pager:hiddenNext.filter(e=>e.closest?.('nav,[role="navigation"],.artdeco-pagination')).length,
    scroller:scroller===document.scrollingElement?'document':scroller?.tagName,ancestors};
  const anonymousCount=identities.visibility_limited;
  const noResults=!results.length&&/No results found|We (?:couldn.t|could not) find|没有结果|未找到.*结果/i.test(headings);
  return {url,results,unresolved_references:unresolvedReferences,anonymous_count:anonymousCount,identity:identities,card_signature:resultCardSignature,login,verification,blocked,noResults,filter_state:filterState,pagination:{nextExists:nextExists||(!hiddenMain&&numberedNext),nextEnabled:nextEnabled||(!hiddenMain&&numberedNext),nextInViewport,ambiguous:next.length>1,selectedPage:selected.length===1?selected[0]:null},scroll:{top:scroller.scrollTop,height:scroller.clientHeight,total:scroller.scrollHeight},loading:root.getAttribute?.('aria-busy')==='true'||!!root.querySelector('[aria-busy="true"],.artdeco-loader'),diagnostics:{matchedSelector,matchedItems:items.length,layout}};
}

// Run a whole bounded search in one authenticated adapter invocation. No new
// identity navigation per page. Account checks remain in the ordinary gateway.
const anonymousPolicies=['stop','continue'];
const rowKeys=row=>[row.profile_reference,row.profileId,row.profileUrl].filter(Boolean);
export async function collectOrdinarySearch({read,inspectTab,navigate,scroll,searchUrl,limit,maxPages,previous,onCheckpoint,anonymousPolicy='stop',sleep=ms=>new Promise(r=>setTimeout(r,ms)),clock=()=>performance.now(),waitMs=15000,pageGapMs=[0,0],random=Math.random}){
  if(!Number.isInteger(limit)||limit<1||limit>2500||maxPages!==undefined&&(!Number.isInteger(maxPages)||maxPages<1||maxPages>250))fail('invalid_search_limit');
  if(!anonymousPolicies.includes(anonymousPolicy))fail('invalid_anonymous_policy');
  const fingerprint=queryKey(searchUrl);
  if(previous&&(previous.query_fingerprint!==fingerprint||!Array.isArray(previous.results)||!Number.isInteger(previous.page)||previous.page<1||previous.page>2500))fail('cursor_query_mismatch');
  if(previous&&(previous.anonymous_policy??'stop')!==anonymousPolicy)fail('cursor_policy_mismatch');
  const results=structuredClone(previous?.results??[]),seen=new Set(results.flatMap(rowKeys));
  if(previous&&results.length>=limit)fail('resume_limit_must_increase');
  let page=previous?.page??Number(new URL(searchUrl).searchParams.get('page')||1),pagesRead=0,scrollRounds=0,stop='result_limit',complete=false,interruption=null,pendingIds=previous?.page_ids??null,lastCardSignature=null;
  const filterObservations=new Map(),pageObservations=new Map(),incompletePages=[];
  const references=new Map((previous?.unresolved_references??[]).map(row=>[row.id,row]));
  const pendingReferences=()=>[...references.values()].filter(reference=>results.some(row=>row.identity_status==='unresolved'&&row.profile_reference===reference.id));
  const timing={navigation_ms:0,readiness_ms:0,scroll_wait_ms:0,reads:0,navigations:0};const began=clock();
  const validate=frame=>{
    if(frame.login)fail('not_logged_in');if(frame.verification)fail('verification_required');if(frame.blocked)fail('search_restricted');
    if(queryKey(frame.url)!==fingerprint)fail('query_changed');
    const actual=Number(new URL(frame.url).searchParams.get('page')||1);
    if(actual!==page||frame.pagination?.selectedPage&&frame.pagination.selectedPage!==page)fail('page_changed');
    if(frame.pagination?.ambiguous)fail('pagination_ambiguous');
    if(!Array.isArray(frame.results))fail('invalid_search_response');
    return frame;
  };
  // Per-card identity state. Older frames only expose anonymous_count, which is still
  // compared as the visibility-limited count rather than silently ignored.
  const identityOf=frame=>{const raw=frame.identity??{};
    const anonymous=Number.isFinite(raw.visibility_limited)?raw.visibility_limited:Number(frame.anonymous_count)||0;
    const unresolved=Number.isFinite(raw.unresolved)?raw.unresolved:0;
    const referenced=frame.results.filter(row=>row.identity_status==='unresolved').length;
    return {identified:frame.results.length-referenced,referenced,visibility_limited:Math.max(0,anonymous-referenced),unresolved,cards:Number.isFinite(raw.cards)?raw.cards:frame.results.length+Math.max(0,anonymous-referenced)};
  };
  const observe=async(start=clock(),initial=false)=>{
    let frame,priorDOM,stableSince;
    // Apply the same rendering gate after scrolling and during pager discovery.
    for(;;){
      timing.reads++;
      frame=structuredClone(validate(await read()));
      const layout=frame.diagnostics?.layout;
      if(!layout)break;
      const trace=timing.layout_by_page??={};
      const sample=trace[page]??={first:layout,reads:0};
      sample.last=layout;sample.reads++;
      if(!layout.hidden_main && !(layout.cards>0 && layout.rendered_cards===0))break;
      if(inspectTab && sample.tab_state===undefined){
        sample.tab_state=await inspectTab();
      }
      // Only use background rows on entry, never during scrolling.
      const eligible=initial && !previous && page===pagesRead+1;
      const verified=frame.results.filter(row=>row.card_source==='background_dom');
      // The structural parser only processes linked cards. Explicit Member cards
      // have no personal link and must never be promoted to named results.
      const limited=frame.identity?.visibility_limited;
      const exactHeaders=!layout.unlinked_headers?.some(h=>h.source==='flat_prefix'||!h.marker);
      const accounted=exactHeaders && anonymousPolicy==='continue' && limited>0 && frame.identity.unresolved===0 &&
        layout.hidden_main && layout.visibility==='hidden' && layout.mains===1 &&
        layout.verified_page_strips===1 && layout.numbered_next===true &&
        frame.pagination?.selectedPage===page && Boolean(frame.card_signature) &&
        frame.identity.cards===layout.cards && frame.identity.identified===verified.length &&
        verified.length===frame.results.length && verified.length+limited===layout.cards &&
        (verified.length ? layout.structure?.outcomes?.accepted===verified.length :
          layout.structure?.gate==='no_identified_cards');
      const usable=eligible && !frame.loading && !frame.noResults && (verified.length>0||accounted) &&
        frame.results.length<=layout.cards;
      const signature=usable?JSON.stringify([accounted,layout.cards,layout.numbered_next,layout.ready,
        frame.pagination?.selectedPage,frame.identity,frame.card_signature,
        frame.results.map(r=>[r.profileId,r.card_source,r.rawLines])]):null;
      if(signature!==priorDOM){priorDOM=signature;stableSince=clock();}
      sample.background_gate=!eligible?'not_initial_page':
        frame.loading?'loading':frame.noResults?'empty_signal':
        !usable && (frame.identity?.visibility_limited||frame.identity?.unresolved)?'unresolved_identity':
        !usable?'structure_unavailable':clock()-stableSince<1000?'unstable':'stable';
      const remaining=waitMs-(clock()-start);
      const readyDOM=usable && layout.ready==='complete';
      if(readyDOM && accounted && clock()-stableSince>=2000){
        sample.return_reason='stable_background_pager';
        frame.background_paged=true;
        frame.pagination={nextExists:true,nextEnabled:true,selectedPage:page};
        // Hidden anonymous cards count as observations, never as handoff URLs.
        frame.unresolved_references=[];
        break;
      }
      const allParsed=readyDOM && layout.structure?.gate==='accepted' &&
        !frame.identity?.visibility_limited && !frame.identity?.unresolved && verified.length===layout.cards;
      const newIds=new Set(verified.filter(row=>!rowKeys(row).some(key=>seen.has(key))).map(row=>row.profileId));
      const fresh=newIds.size>0;
      const enough=results.length+newIds.size>=limit;
      const advance=allParsed && fresh && layout.numbered_next===true && frame.pagination?.selectedPage===page;
      const anonymousStop=anonymousPolicy==='stop' && frame.identity?.visibility_limited>0;
      const localPartial=exactHeaders && readyDOM && anonymousPolicy==='continue' && maxPages===1 &&
        frame.identity?.unresolved===0 && frame.identity.visibility_limited>0 &&
        verified.length===frame.results.length && verified.length+frame.identity.visibility_limited===layout.cards &&
        verified.every(row=>row.profileId && row.profileUrl && row.identity_status!=='unresolved');
      const early=readyDOM && fresh && (advance||enough||anonymousStop||localPartial) && clock()-stableSince>=2000;
      if(early || (remaining<=0 && usable && verified.length>0 && clock()-stableSince>=1000)){
        if(!fresh)fail('no_new_people');
        sample.return_reason=early?'stable_background':'deadline';
        if(advance){
          frame.background_paged=true;
          frame.pagination={nextExists:true,nextEnabled:true,selectedPage:page};
          break;
        }
        // Reject ambiguous cards individually, keeping the original inspected count.
        frame.results=verified;
        // Never append unverified references to a hidden-page extraction.
        frame.unresolved_references=[];
        frame.identity={...frame.identity,cards:layout.cards,identified:verified.length,
          unresolved:Math.max(0,layout.cards-verified.length-(frame.identity?.visibility_limited??0))};
        frame.background_partial=true;
        frame.local_partial=localPartial && early;
        frame.pagination={nextExists:null,nextEnabled:null};
        break;
      }
      if(remaining<=0)throw Object.assign(Error('search_cards_not_rendered'),{code:'search_cards_not_rendered',details:{layout,tab_state:sample.tab_state}});
      await sleep(Math.min(250,remaining));
    }
    for(const row of frame.results){
      const reference=profileReferenceFromKeys(row.component_keys??[]);
      if(reference)row.profile_reference=reference.id;
      delete row.component_keys;
    }
    for(const card of frame.unresolved_references??[]){
      const reference=profileReferenceFromKeys(card.component_keys??[]);
      if(reference){
        const source={...reference,rawLines:card.rawLines,source_url:frame.url,page,observed_at:new Date().toISOString()};
        references.set(reference.id,source);
        frame.results.push({profileId:reference.id,profile_reference:reference.id,profileUrl:reference.lookup_url,identity_status:'unresolved',rawName:card.rawName??'LinkedIn Member',rawLines:card.rawLines??[],openToWork:card.openToWork,source_url:frame.url,observed_at:source.observed_at});
      }
    }
    const observed=pageObservations.get(page)??{page,ids:new Set()};
    for(const row of frame.results)observed.ids.add(row.profileId);
    const identity=identityOf(frame);
    observed.anonymous_people=Math.max(observed.anonymous_people??0,identity.visibility_limited);
    observed.named_people=Math.max(observed.named_people??0,identity.identified);
    observed.referenced_people=Math.max(observed.referenced_people??0,identity.referenced);
    observed.unresolved_cards=Math.max(observed.unresolved_cards??0,identity.unresolved);
    observed.cards_inspected=Math.max(observed.cards_inspected??0,identity.cards);
    observed.next_exists=frame.pagination?.nextExists??null;observed.next_enabled=frame.pagination?.nextEnabled??null;
    timing.last_scroll=frame.scroll;
    pageObservations.set(page,observed);
    if(frame.filter_state)filterObservations.set(page,{page,url:frame.url,...frame.filter_state});return frame;};
  // Cards settle quickly in practice. Return as soon as the card signature stops changing
  // instead of always burning the full wait window; waitMs stays the hard cap for slow pages.
  const stableReads=4;
  async function ready(){const start=clock();let lastSignature='',stable=0;try{
    for(;;){
      const frame=await observe(start,true);
      const identity=identityOf(frame);
      const hasCards=identity.visibility_limited||identity.unresolved||frame.results.length;
      // Unresolved or still-anonymous cards can be an intermediate render; wait before classifying.
      if(frame.background_partial||frame.background_paged)return frame;
      if(!frame.loading && !identity.visibility_limited && !identity.unresolved && (frame.noResults||frame.results.length))return frame;
      const signature=[frame.loading,frame.results.length,identity.visibility_limited,identity.unresolved,frame.pagination?.nextExists,frame.pagination?.nextEnabled].join('/');
      if(signature===lastSignature)stable++;
      else{stable=0;lastSignature=signature;}
      if(hasCards&&!frame.loading&&stable>=stableReads)return frame;
      if(clock()-start>=waitMs){
        if(!frame.loading && (identity.visibility_limited||identity.unresolved))return frame;
        fail('search_not_rendered');
      }
      await sleep(250);
    }
  }finally{timing.readiness_ms+=clock()-start;}}
  // Page turns are paced with a jittered gap so pagination does not fire back-to-back.
  async function go(){
    const [gapLow=0,gapHigh=0]=pageGapMs;
    if(gapHigh>0){const gap=gapLow+Math.floor(random()*(gapHigh-gapLow+1));if(gap>0)await sleep(gap);}
    const start=clock();try{await navigate(pageURL(searchUrl,page));timing.navigations++;}finally{timing.navigation_ms+=clock()-start;}
  }
  try{
    // A resume starts at its stored page; the initial caller already navigated.
    if(previous)await go();
    while(results.length<limit){
      const pageStartCount=results.length;
      let frame=await ready();pagesRead++;
      if(pendingIds&&JSON.stringify(frame.results.map(r=>r.profileId))!==JSON.stringify(pendingIds))fail('resume_page_changed');
      pendingIds=null;
      let cardState=identityOf(frame);
      // Unresolved cards are recorded, not skipped: one slow card must not discard a
      // readable page. Only a page with nothing readable and no next page stops here.
      if(!frame.results.length&&cardState.unresolved>0&&!(frame.pagination?.nextExists&&frame.pagination.nextEnabled)){complete=false;stop='profiles_unresolved';interruption={code:stop};break;}
      if(!frame.results.length&&cardState.visibility_limited>0&&anonymousPolicy==='stop'){complete=false;stop='profile_identity_unavailable';interruption={code:stop};break;}
      if(frame.noResults){complete=true;stop=results.length?'results_exhausted':'verified_empty';break;}
      let idle=0,priorTop=-1,footerChecks=0;
      for(;;){
        const ids=frame.results.map(r=>r.profileId);
        for(const row of frame.results){
          if(typeof row.profileId!=='string'||!row.profileId||typeof row.profileUrl!=='string'||row.profileUrl!=='https://www.linkedin.com/in/'+row.profileId+'/')fail('invalid_search_response');
          if(!rowKeys(row).some(key=>seen.has(key))){
            if(results.length>=limit)break;
            results.push(row);
          }else{
            const index=results.findIndex(existing=>rowKeys(existing).some(key=>rowKeys(row).includes(key)));
            const prior=results[index];
            if(prior && prior.identity_status!=='unresolved' && row.identity_status!=='unresolved' &&
              prior.profile_reference && prior.profile_reference===row.profile_reference &&
              prior.profileUrl!==row.profileUrl)fail('profile_reference_conflict');
            if(index>=0 && row.identity_status!=='unresolved')results[index]={...results[index],...row,identity_status:'named'};
          }
          for(const key of rowKeys(row))seen.add(key);
        }
        if(frame.background_partial){
          stop=anonymousPolicy==='stop' && cardState.visibility_limited>0?'profile_identity_unavailable':'background_dom_only';
          if(!frame.local_partial)interruption={code:stop};
          break;
        }
        cardState=identityOf(frame);
        // Unresolved cards are counted and reported, but they do not stop the page:
        // scrolling may still reveal readable cards, and paging continues after them.
        if(cardState.visibility_limited>0&&anonymousPolicy==='stop'){complete=false;stop='profile_identity_unavailable';interruption={code:stop};break;}
        // Under 'continue', stop scrolling so virtualised anonymous cards are not replaced before page advance.
        if(cardState.visibility_limited>0)break;
        if(results.length>=limit){
          const unread=frame.results.some(row=>!rowKeys(row).some(key=>seen.has(key)));
          if(unread){pendingIds=ids;stop='result_limit';}
          else if(frame.pagination?.nextExists&&frame.pagination.nextEnabled){page++;stop='result_limit';}
          else if(frame.pagination?.nextExists&&!frame.pagination.nextEnabled){complete=true;stop='results_exhausted';}
          else stop='pagination_unavailable';
          break;
        }
        if(frame.background_paged)break;
        const bottom=frame.scroll&&frame.scroll.top+frame.scroll.height>=frame.scroll.total-3;
        // The list shell can report bottom before the pager or scroll area mounts.
        if(bottom&&!frame.loading&&!frame.pagination?.nextExists&&footerChecks<8){
          footerChecks++;
          const start=clock();
          try{await sleep(250);frame=await observe();}
          finally{timing.scroll_wait_ms+=clock()-start;}
          continue;
        }
        if((bottom||frame.pagination?.nextInViewport)&&!frame.loading)break;
        if(frame.scroll?.top===priorTop&&!frame.loading&&idle>=1){
          if(frame.pagination?.nextExists&&frame.pagination.nextEnabled){incompletePages.push(page);break;}
          fail('page_not_fully_observed');
        }
        priorTop=frame.scroll?.top;
        await scroll();scrollRounds++;
        const start=clock();let newer;
        try{for(;;){newer=await observe(start);const changed=newer.results.some(row=>!ids.includes(row.profileId));if(changed||!newer.loading&&clock()-start>=250)break;if(clock()-start>=waitMs)fail('search_not_rendered');await sleep(250);}}
        finally{timing.scroll_wait_ms+=clock()-start;}
        idle=newer.results.some(row=>!ids.includes(row.profileId))?0:idle+1;frame=newer;
      }
      if(frame.background_partial)break;
      // Unresolved identities already stopped above and are never skipped.
      // Named rows are preserved; 'continue' advances past confirmed visibility-limited cards.
      if(interruption)break;
      cardState=identityOf(frame);
      // Anonymous pages carry no person ids, so named-count growth cannot detect progress.
      // Compare the rendered card signature instead; identical consecutive pages are real repeats.
      const signatureKnown=typeof frame.card_signature==='string'&&frame.card_signature.length>0;
      const pageNew=results.length>pageStartCount;
      const repeated=signatureKnown?lastCardSignature!==null&&frame.card_signature===lastCardSignature:!pageNew&&pagesRead>1;
      if(signatureKnown)lastCardSignature=frame.card_signature;
      if(cardState.visibility_limited>0){
        if(results.length>=limit){
          if(frame.pagination?.nextExists&&frame.pagination.nextEnabled)page++;
          complete=false;stop='result_limit';break;
        }
        if(!frame.pagination?.nextExists||!frame.pagination.nextEnabled){complete=false;stop='visibility_limited_pagination_end';break;}
        if(repeated){complete=false;stop='no_new_people';break;}
        page++;
        if(onCheckpoint){
          try{await onCheckpoint(structuredClone({page,results,unresolved_references:pendingReferences(),query_fingerprint:fingerprint,page_ids:null,anonymous_policy:anonymousPolicy}));}
          catch{fail('checkpoint_write_failed');}
        }
        if(maxPages!==undefined&&pagesRead>=maxPages){stop='page_limit';break;}
        await go();continue;
      }
      if(results.length>=limit||complete)break;
      if(!frame.pagination?.nextExists){stop='pagination_unavailable';break;}
      if(!frame.pagination.nextEnabled){complete=true;stop='results_exhausted';break;}
      // Never spin indefinitely through identical pages with Next still enabled.
      if(repeated){stop='no_new_people';break;}
      page++;
      if(onCheckpoint){
        try{await onCheckpoint(structuredClone({page,results,unresolved_references:pendingReferences(),query_fingerprint:fingerprint,page_ids:null,anonymous_policy:anonymousPolicy}));}
        catch{fail('checkpoint_write_failed');}
      }
      if(maxPages!==undefined&&pagesRead>=maxPages){stop='page_limit';break;}
      await go();
    }
  }catch(error){
    stop=error.code??'collection_interrupted';interruption={code:stop};
    if(!results.length){
      if(error.code==='search_cards_not_rendered')console.error(JSON.stringify({event:'search_layout_unavailable',layout:timing.layout_by_page?.[page]}));
      throw error;
    }
  }
  const pageObservationsList=[...pageObservations.values()].map(({ids,...rest})=>({...rest,observed_unique_people:ids.size}));
  const sum=key=>pageObservationsList.reduce((total,page)=>total+(page[key]??0),0);
  // Unresolved cards never remove readable people, but they always keep the run partial.
  const unresolvedTotal=sum('unresolved_cards');
  if(unresolvedTotal>0||incompletePages.length>0||results.some(row=>row.card_source==='background_dom'))complete=false;
  // Card counts describe this run only; collected_total also includes people carried by a resume cursor.
  const identitySummary={cards_inspected:sum('cards_inspected'),named_cards:sum('named_people'),visibility_limited_cards:sum('anonymous_people'),unresolved_cards:sum('unresolved_cards'),collected_total:results.length,scope:'per_run_cards_with_cumulative_total',referenced_anonymous_cards:sum('referenced_people'),cross_page_dedupe:'profile_reference_or_url',anonymous_scope:'Cards with a unique ACo reference are collected and deduplicated; anonymous cards without one remain page observations.',anonymous_policy:anonymousPolicy};
  // A cursor is only useful when there is a readable next page or unread cards on this page.
  // Cursors after "no next page", "no new people" or "pagination unavailable" mislead callers
  // into rereading the same page, so those terminal stops never expose one.
  const lastObserved=pageObservationsList.at(-1);
  const resumable=!complete&&!interruption&&stop!=='background_dom_only'&&!['visibility_limited_pagination_end','no_new_people','pagination_unavailable'].includes(stop)&&Boolean(pendingIds||(lastObserved?.next_exists&&lastObserved?.next_enabled));
  return {results,unresolved_references:pendingReferences(),observation_warnings:incompletePages.map(page=>({page,code:'page_not_fully_observed',action:'continued_to_verified_next_page',coverage:'partial'})),page_observations:pageObservationsList,identity_summary:identitySummary,filter_observations:[...filterObservations.values()],new_count:results.length-(previous?.results?.length??0),returned_count:results.length,pages_viewed:pagesRead,scroll_rounds:scrollRounds,stop_reason:stop,completeness:complete?'complete':'partial',truncated:!complete,interruption,
    query_fingerprint:fingerprint,timing:{...timing,total_ms:clock()-began},resume:resumable?{page,results,unresolved_references:pendingReferences(),query_fingerprint:fingerprint,page_ids:pendingIds,anonymous_policy:anonymousPolicy}:null};
}
