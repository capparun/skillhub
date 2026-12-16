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
export const employmentTypeLabel = /^(full[- ]time|part[- ]time|contract|freelance|internship|apprenticeship|permanent|seasonal|self[- ]employed|全职|兼职|正式|合同|自由职业|全職|兼職|自由職業)$/i;

export function readExperienceEmployer(row, pageText) {
  if (!employmentTypeLabel.test(row.company)) return {row};
  if (/[一-龥]/.test(row.company)) return {row:{...row,employment_type:row.employment_type || row.company,company:''}};
  if (row.employment_type) return {row};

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
    if (/\b(?:19|20)\d{2}\s*[-–]/.test(lines[i]) && !employmentTypeLabel.test(previous)) break;
  }
  return {row: corrected};
}

// A self-employed role may legitimately have no named employer in its header.
// Verify the visible fields without asserting that an employer was recovered.
export function selfEmploymentEvidence(row, pageText) {
  if (row.company || !/^(?:self[- ]employed|自雇|自僱|个体经营|個體經營)$/i.test(row.employment_type || '') || !row.title || !row.date_range) return null;
  const clean = value => String(value || '').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  const lines = String(pageText || '').split(/\n+/).map(line => line.trim()).filter(Boolean);
  const matches = [];
  for (let i = 0; i + 2 < lines.length; i++) {
    const date = clean(lines[i + 2].split(' · ')[0]);
    if (clean(lines[i]) === clean(row.title) && clean(lines[i + 1]).toLowerCase() === clean(row.employment_type).toLowerCase() && date === clean(row.date_range)) matches.push(lines.slice(i, i + 3).join(' | '));
  }
  return matches.length === 1 ? {page_excerpt:matches[0],verdict:'observed_fields_match',observed_fields:['title','employment_type','date_range'],unobserved_fields:['company']} : null;
}

// A text fallback can confirm a standalone role only when its header is contiguous.
export function directExperienceEvidence(row, pageText) {
  const clean = value => String(value || '').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  const [title, company, date] = [row.title, row.company, row.date_range].map(clean);
  if (!title || !company || !date || /^(Skills:|.* · (?:On-site|Hybrid|Remote)$)/i.test(title)) return false;
  const lines = String(pageText || '').split(/\n/).map(clean).filter(Boolean);
  return lines.filter((line, index) =>
    line === title &&
    (lines[index + 1] === company || lines[index + 1]?.startsWith(company + ' · ')) &&
    lines[index + 2]?.split(' · ')[0] === date
  ).length === 1;
}

// A captured card header can support a three-field match only when all three
// values are present both in the header and in the current page body.
export function experienceHeaderEvidence(row, pageText, samePage) {
  const clean = value => String(value || '').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  const header = clean(row.evidence_header);
  const pageLines = String(pageText || '').split(/\n+/).map(clean).filter(Boolean);
  const fields = [row.title, row.company, row.date_range].map(clean);
  const segments = (Array.isArray(row.evidence_lines) ? row.evidence_lines : header.split('|')).map(clean);
  // A substring is not a field match: "School" must not match "School Two".
  // A middle dot may append employment type or tenure to an otherwise exact line.
  const matches = value => segments.some(segment => segment === value || segment.startsWith(value + ' · '));
  const onPage = value => pageLines.some(line => line === value || line.startsWith(value + ' · '));
  const complete = fields.every(value => value && matches(value) && onPage(value));
  // Grouped roles may not repeat their employer inside the role's own card.
  // A synthetic evidence_header alone is insufficient to prove that link.
  const raw = clean(row.raw_text);
  const employerInRole = Boolean(fields[1] && raw.includes(fields[1]));
  const group = row.group_evidence;
  const groupScope = clean(group?.scope_excerpt);
  const groupSupported = group?.method === 'shared_dom_ancestor' && group.scope_contains_headers === true
    && fields.every(value => value && groupScope.includes(value))
    && clean(group.group_header).split('|').map(clean).includes(fields[1])
    && clean(group.role_header).split('|').map(clean).some(value => value === fields[0])
    && clean(group.role_header).split('|').map(clean).some(value => value === fields[2] || value.startsWith(fields[2] + ' · '));
  const associationSupported = employerInRole || groupSupported;
  return {same_page: Boolean(samePage), page_excerpt: row.evidence_header || '',
    verdict: samePage && complete && associationSupported ? 'fields_match' : 'needs_comparison'};
}

// Backward scanning of page text lacks a DOM boundary tying role to employer.
export function inferredEmployerEvidence(employer, samePage) {
  return {same_page:Boolean(samePage), company_excerpt:employer.company_excerpt,
    role_excerpt:employer.role_excerpt,
    page_excerpt:[employer.company_excerpt,employer.role_excerpt].join(' … '),
    verdict:'needs_comparison'};
}
