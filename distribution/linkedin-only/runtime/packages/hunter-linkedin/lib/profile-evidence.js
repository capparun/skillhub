// Evaluate in the open tab. Read rendered text independently of the profile parser.
export function observeExperience() {
  const lines = (document.querySelector('main')?.innerText || '').split(/\n/).map(s => s.trim()).filter(Boolean);
  const index = lines.findIndex(line => /^(Experience|工作经历)(?:\s*\(\d+\))?$/i.test(line));
  const excerpt = [];
  if (index >= 0) {
    for (const line of lines.slice(index + 1, index + 10)) {
      if (/^(Education|Skills|Licenses & certifications|Activity|教育经历|技能|动态)(?:\s*\(\d+\))?$/i.test(line)) break;
      if (!/^[·•]|^show all|^see more|^显示全部/i.test(line)) excerpt.push(line);
      if (excerpt.length === 4) break;
    }
  }
  return {url: location.href, heading: index >= 0, excerpt: excerpt.join(' ').slice(0, 220)};
}

export function assessExperience(samples, row) {
  const canonical = url => String(url || '').split(/[?#]/)[0].replace(/\/$/, '');
  const observations = samples.filter(s => s && canonical(s.url) === canonical(row.profile_url));
  const excerpt = observations.find(s => s.excerpt)?.excerpt || '';
  const text = String(row.experience || '').replace(/\s+/g,' ').trim();
  let verdict = 'no_same_page_body_evidence';
  if (excerpt && !text) verdict = 'visible_excerpt_missing';
  if (excerpt && text) verdict = text.includes(excerpt.replace(/\s+/g,' ')) ? 'excerpt_matches' : 'needs_comparison';
  return {observations:observations.length, heading_observed:observations.some(s => s.heading), page_excerpt:excerpt, receipt_excerpt:text.slice(0,220), verdict};
}

// Match the role and date together before resolving its enclosing employer group.
export function readExperienceEmployer(row, pageText) {
  const employmentType = /^(full[- ]time|part[- ]time|contract|freelance|internship|apprenticeship|self[- ]employed|全职|兼职)$/i;
  if (row.employment_type || !employmentType.test(row.company)) return {row};

  const lines = pageText.split(/\n/).map(line => line.trim()).filter(Boolean);
  const candidates = [];
  for (let i = 0; i < lines.length; i++) {
    if (row.date_range && lines[i] === row.title && lines[i + 1] === row.company &&
        lines[i + 2]?.split(' · ')[0] === row.date_range) candidates.push(i);
  }
  const corrected = {...row, employment_type: row.company, company: ''};
  if (candidates.length !== 1) return {row: corrected};
  const index = candidates[0];
  const tenure = /^(?:\d+ (?:yrs?|years?|mos?|months?)\s*)+$/i;
  for (let i = index - 1; i > 0; i--) {
    const previous = lines[i - 1];
    if (/^(experience|工作经历|education|教育经历)$/i.test(lines[i])) break;
    if (tenure.test(lines[i]) && !/^(experience|工作经历)$/i.test(previous)) {
      corrected.company = previous;
      return {
        row: corrected,
        company_excerpt: lines.slice(i - 1, i + 1).join(' '),
        role_excerpt: lines.slice(index, index + 3).join(' '),
      };
    }
    if (/\b(?:19|20)\d{2}\s*[-–]/.test(lines[i]) && !employmentType.test(previous)) break;
  }
  return {row: corrected};
}

// A self-employed role may legitimately have no named employer in its header.
// Verify the visible fields without asserting that an employer was recovered.
export function selfEmploymentEvidence(row, pageText) {
  if (row.company || !/^self[- ]employed$/i.test(row.employment_type || '') || !row.title || !row.date_range) return null;
  const clean = value => String(value || '').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  const lines = String(pageText || '').split(/\n+/).map(line => line.trim()).filter(Boolean);
  const matches = [];
  for (let i = 0; i + 2 < lines.length; i++) {
    const date = clean(lines[i + 2].split(' · ')[0]);
    if (clean(lines[i]) === clean(row.title) && clean(lines[i + 1]).toLowerCase() === clean(row.employment_type).toLowerCase() && date === clean(row.date_range)) matches.push(lines.slice(i, i + 3).join(' | '));
  }
  return matches.length === 1 ? {page_excerpt:matches[0],verdict:'observed_fields_match',observed_fields:['title','employment_type','date_range'],unobserved_fields:['company']} : null;
}
