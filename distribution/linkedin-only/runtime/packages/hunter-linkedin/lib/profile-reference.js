// Search component keys provide an opaque reference, not a verified public URL.
export function profileReferenceFromKeys(keys) {
  const references = new Set();
  for (const key of keys) {
    const match = /^SearchResultssnippet_(ACo[A-Za-z0-9_-]+)$/.exec(String(key));
    if (match) references.add(match[1]);
  }
  if (references.size !== 1) return null;
  const [id] = references;
  return { id, lookup_url: `https://www.linkedin.com/in/${id}/`, status: 'unresolved' };
}

export function validateResolvedProfile(reference, observation) {
  if (!reference || !/^ACo[A-Za-z0-9_-]+$/.test(reference.id)) return false;
  const expected=`https://www.linkedin.com/in/${reference.id}/`;
  if (String(reference.lookup_url).replace(/\/?$/, '/') !== expected || String(observation?.requested_url).replace(/\/?$/, '/') !== expected || observation?.observed_reference !== reference.id) return false;
  if (!observation.name?.trim() || /^(LinkedIn Member|领英会员|LinkedIn会员)$/i.test(observation.name.trim())) return false;
  try {
    const url = new URL(observation.url);
    return url.origin === 'https://www.linkedin.com' && !url.username && !url.password && !url.search && !url.hash && /^\/in\/[^/?#]+\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}
