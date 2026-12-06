// Runs in the page context. Only use links in the target profile's own header.
export function inspectMessageEntry({profileUrl, expectedName}) {
  const key = value => { try { const u=new URL(value,location.href); return u.protocol==='https:' && u.hostname==='www.linkedin.com' ? u.pathname.replace(/\/$/,'') : ''; } catch { return ''; } };
  const norm = value => String(value || '').replace(/\s+/g,' ').trim();
  if (!key(profileUrl) || key(location.href)!==key(profileUrl)) return {status:'profile_mismatch'};
  const header=[...document.querySelectorAll('main h1, main h2')].find(e=>norm(e.textContent)===norm(expectedName));
  if (!header) return {status:'recipient_not_verified'};
  // Never widen to main/body: those contain recommended people's Message links.
  let card=header.parentElement;
  while(card && !['MAIN','BODY','HTML'].includes(card.tagName)) {
    if([...card.querySelectorAll('a[href]')].some(e=>/^(message|发消息|发送消息)$/i.test(norm(e.textContent)))) break;
    card=card.parentElement;
  }
  if(card && ['MAIN','BODY','HTML'].includes(card.tagName)) card=null;
  if (!card) return {status:'profile_header_not_found'};
  const links=[...card.querySelectorAll('a[href]')].filter(e=>e.getClientRects().length && /^(message|发消息|发送消息)$/i.test(norm(e.textContent)));
  const entries=[];
  for(const link of links){
    try {
      const u=new URL(link.getAttribute('href'),location.href);
      if(u.protocol!=='https:' || u.hostname!=='www.linkedin.com') continue;
      const route=/^\/messaging\/thread\/[^/]+\/?$/.test(u.pathname)?'existing_thread':u.pathname==='/messaging/compose/' && u.searchParams.get('recipient')?'compose':null;
      if(!route) continue;
      u.searchParams.delete('interop');
      entries.push({route,url:u.href,recipient:u.searchParams.get('recipient') || u.pathname});
    } catch {}
  }
  if(!entries.length) return {status:'message_entry_not_found'};
  if(new Set(entries.map(e=>e.recipient)).size!==1) return {status:'ambiguous_message_entry'};
  return {status:'entry_observed',...entries[0],profileUrl,expectedName};
}
