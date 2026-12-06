export function profileContent(row) {
  const sections = ['about', 'experience', 'education', 'services', 'featured'].filter(key =>
    (typeof row[key] === 'string' && row[key].trim()) ||
    (Array.isArray(row[key + '_items']) && row[key + '_items'].length > 0)
  );
  const headline = String(row.headline ?? '').trim();
  return {
    headline: /^(she\s*\/\s*her|he\s*\/\s*him|they\s*\/\s*them)$/i.test(headline) ? '' : headline,
    content_status: sections.length ? 'content_observed' : 'content_unavailable',
    observed_sections: sections,
    section_status: Object.fromEntries(['about','experience','education','services','featured'].map(key=>[key, row[key+'_status'] ?? (sections.includes(key)?'observed':'not_observed')])),
  };
}
