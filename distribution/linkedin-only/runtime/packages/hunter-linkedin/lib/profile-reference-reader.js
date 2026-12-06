import {validateResolvedProfile} from './profile-reference.js';

export function inspectProfileReferenceDOM() {
  const cards = [...document.querySelectorAll('main [componentkey]')];
  const references = [...new Set(cards.map(card => /^com\.linkedin\.sdui\.profile\.card\.ref(ACo[A-Za-z0-9_-]+)Topcard$/.exec(card.getAttribute('componentkey'))?.[1]).filter(Boolean))];
  return {url:location.href, observed_reference:references.length === 1 ? references[0] : null};
}

export async function verifyProfileReference(page, requestedUrl, basics) {
  const id = new URL(requestedUrl).pathname.split('/')[2];
  if (!id.startsWith('ACo')) return basics;
  const observed = await page.evaluate(`(${inspectProfileReferenceDOM.toString()})()`);
  const evidence = {...observed, requested_url:requestedUrl, name:basics.name};
  if (observed.url !== basics.profile_url || !validateResolvedProfile({id, lookup_url:requestedUrl}, evidence)) {
    throw Object.assign(new Error('Profile top card does not confirm the requested reference'), {code:'profile_identity_mismatch'});
  }
  return {...basics, requested_profile_url:requestedUrl, profile_reference:id, identity_resolution:{...evidence,status:'resolved',source:'profile_topcard',observed_at:new Date().toISOString()}};
}
