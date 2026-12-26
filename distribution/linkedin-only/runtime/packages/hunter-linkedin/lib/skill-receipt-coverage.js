import {canonicalLinkedInProfileUrl} from './profile-url.js';

const normalize=value=>String(value??'').normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase();
const isEndorsementCount=line=>/^\d[\d,. ]*\s+endorsements?$/i.test(line);

// Reassess only already captured cards. This never infers a title or employer.
export function reassessSkillReceipt(row, detail) {
  const owner=canonicalLinkedInProfileUrl(row.profile_url);
  const target=canonicalLinkedInProfileUrl(String(detail?.url??'').replace(/\/details\/skills\/?$/,''));
  if(!owner || target!==owner || detail?.ambiguous_cards!==true || !Array.isArray(detail.cards))return null;
  const pairs=new Set();
  for(const role of row.experience_items??[]){
    if(canonicalLinkedInProfileUrl(role.profile_url)!==owner || !normalize(role.title) || !normalize(role.company))continue;
    pairs.add(normalize(role.title+' at '+role.company));
  }
  const titles=new Set();
  let matchedAssociations=0, unresolved=0;
  for(const card of detail.cards){
    const [title,...rest]=String(card).split(/\n\s*\n+/).map(line=>line.trim()).filter(Boolean);
    const key=normalize(title);
    if(!key || /\n/.test(title) || titles.has(key))unresolved++;
    titles.add(key);
    for(const line of rest){
      if(isEndorsementCount(line))continue;
      if(pairs.has(normalize(line)))matchedAssociations++;
      else unresolved++;
    }
  }
  const last=Array.isArray(detail.trace)?detail.trace.at(-1):null;
  const complete=unresolved===0 && detail.expected>0 && detail.cards.length===detail.expected &&
    detail.count===detail.expected && detail.bottom===true && detail.busy===false && detail.hidden===false &&
    last?.count===detail.count && last.bottom===true && last.busy===false && last.hidden===false &&
    Number.isFinite(last.ms) && detail.elapsed_ms-last.ms>=4000;
  return {complete,matchedAssociations,unresolved};
}
