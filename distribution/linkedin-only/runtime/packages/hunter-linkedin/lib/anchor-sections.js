// Anchor-page extraction: read Experience/Education from /in/<handle>/details/<section>/
// instead of scrolling the main profile page.
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

export function anchorSectionUrl(profileUrl, section) {
  const url = new URL(profileUrl);
  if (!/^\/in\/[^/?#]+\/?$/.test(url.pathname) || url.pathname === '/in/me/') {
    throw Object.assign(new Error('anchor_requires_profile_url'), { code: 'anchor_requires_profile_url' });
  }
  return new URL(`${url.pathname.replace(/\/?$/, '/')}details/${section}/`, 'https://www.linkedin.com').toString();
}

const CHROME = /^(show all|show less|edit|delete|add education|add experience|back to profile|education|experience|show credential|show media|see more|see less|教育经历|教育經歷|←|\+)$/i;
const DATE_RANGE = /(?:\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)?\s*\d{4}\s*[–-]\s*(?:present|\d{4}|[a-z]{3,9}\s+\d{4})\b|\b\d{4}\s*年(?:\s*\d{1,2}\s*月)?\s*[–-]\s*(?:现在|現在|至今|\d{4}\s*年(?:\s*\d{1,2}\s*月)?))/i;
const DEGREE = /\b(bachelor|master|mba|ph\.?d|doctor|associate|diploma|certificate|b\.?a|b\.?s|m\.?s|b\.?sc|m\.?sc|degree)\b/i;

export function buildEducationExtractionScript() {
  return String.raw`(() => {
    const clean = (s) => String(s || '').replace(/[\u00a0\u202f]+/g, ' ').replace(/\s+/g, ' ').trim();
    const CHROME = /^(show all|show less|edit|delete|add education|back to profile|education|show credential|show media|see more|see less|教育经历|教育經歷|←|\+)$/i;
    const DATE_RANGE = /(?:\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)?\s*\d{4}\s*[–-]\s*(?:present|\d{4}|[a-z]{3,9}\s+\d{4})\b|\b\d{4}\s*年(?:\s*\d{1,2}\s*月)?\s*[–-]\s*(?:现在|現在|至今|\d{4}\s*年(?:\s*\d{1,2}\s*月)?))/i;
    const DEGREE = /\b(bachelor|master|mba|ph\.?d|doctor|associate|diploma|certificate|b\.?a|b\.?s|m\.?s|b\.?sc|m\.?sc|degree)\b/i;
    const main = document.querySelector('[aria-label="Primary content"]') || document.querySelector('main') || document.body;
    // The details page does not always use an <h2> for the section title, so pick the
    // smallest node whose whole text is "Education".
    const heading = Array.from(main.querySelectorAll('h1, h2, h3, h4, span, div'))
      .filter((node) => /^(?:education|教育经历|教育經歷)$/i.test(clean(node.textContent || '')))
      .sort((a, b) => (a.textContent || '').length - (b.textContent || '').length)[0];
    let section = heading ? (heading.closest('section') || heading.parentElement?.parentElement || main) : main;
    let regionSource = 'primary';
    if (!heading && !main.innerText?.trim()) {
      const alternatives = Array.from(document.querySelectorAll?.('main section, [role="main"] section') || []).filter(candidate => {
        if (!candidate.getClientRects().length || candidate.closest('aside, nav, [aria-hidden="true"]')) return false;
        const headings = candidate.querySelectorAll('h1,h2,h3,h4,[role="heading"]');
        return Array.from(headings).some(h => h.closest('section') === candidate && /^education$/i.test(clean(h.innerText)))
          && candidate.querySelector('a[href*="/school/"]');
      });
      if (alternatives.length === 1) {
        section = alternatives[0];
        regionSource = 'alternate_education_section';
      }
    }
    const linesOf = (node) => (node.innerText || node.textContent || '')
      .split(/\n+/).map(clean).filter(Boolean).filter((line) => !CHROME.test(line));
    const visibleList = Array.from(section.querySelectorAll('li, [role="listitem"]'))
      .filter(node=>!node.querySelectorAll?.('li, [role="listitem"]')?.length)
      .map((node) => ({ node, lines: linesOf(node) }))
      .filter(({ lines }) => lines.length > 0);
    const items = visibleList.filter(({lines})=>lines.join(' ').length <= 1200)
      .filter(({ node, lines }) => Boolean(node.querySelector('a[href*="/school/"], a[href*="/in/"]')) || DATE_RANGE.test(lines.join(' ')));
    const rows = [];
    const anchorBoundaries = [];
    const rejected = [];
    const attachment = /\.(?:pdf|docx?|pptx?|xlsx?|jpe?g|png|webp)$/i;
    const invalidHeader = line => !line || attachment.test(line) || DATE_RANGE.test(line) || /^(?:activities|grade|skills|show |see |description)\b/i.test(line) || /^[•·-]/.test(line);
    const invalidSchool = line => invalidHeader(line) || line.length > 160 || /[.!?]$/.test(line) || /^(?:I |My |We |During |Studied |Completed |Graduated )/i.test(line);
    const reject = (reason, lines, details={}) => { const raw_text=lines.join(' | '); if(!rejected.some(r=>r.raw_text===raw_text))rejected.push({reason,raw_text,...details}); };
    // Prefer the detail column's ordered cards when they account for its full visible text.
    const columns = Array.from(main.querySelectorAll('[data-testid="lazy-column"], [data-testid^="profile_EducationDetailsSection_"]'));
    const detail = columns.find(node => node.getAttribute?.('data-testid')?.startsWith('profile_EducationDetailsSection_'))
      || columns.find(node => Array.from(node.children || []).some(child => /^education$/i.test(clean(child.innerText))));
    // Legacy list cards are equally usable when they cover the entire education region.
    const completeList = !detail && heading && section !== main && visibleList.length &&
      JSON.stringify(visibleList.flatMap(item=>item.lines)) === JSON.stringify(linesOf(section));
    if (detail || completeList) {
      let container = detail;
      let cards = completeList ? visibleList.map(item=>item.node) : [];
      const scoped = linesOf(detail || section);
      for (let depth = 0; detail && depth < 10; depth++) {
        const children = Array.from(container.children || []).filter(child => linesOf(child).length);
        if (children.length === 1) { container = children[0]; continue; }
        if (children.length && children.every(child => linesOf(child).length >= 2 || child.matches?.('li,[role="listitem"]'))) cards = children;
        break;
      }
      const groups = cards.map(linesOf);
      const metadata = /^(?:grade|activities(?: and societies)?|skills|description|成绩|成績|活动与社团|活動與社團|技能|描述)\s*[:：]/i;
      if (groups.length && JSON.stringify(groups.flat()) === JSON.stringify(scoped)
          && groups.every(lines => !invalidSchool(lines[0]))) {
        for (const lines of groups) {
          const [school, ...rest] = lines;
          const header = rest.slice(0, 2);
          const isDate = line => !metadata.test(line) && (DATE_RANGE.test(line) || /^(?:19|20)\d{2}(?:\s*年(?:\s*\d{1,2}\s*月)?)?$/.test(line));
          const dateIndex = header.findIndex(isDate);
          const dateLine = dateIndex < 0 ? '' : rest[dateIndex];
          const degree = rest[0] && dateIndex !== 0 && !invalidHeader(rest[0]) ? rest[0] : '';
          const description = rest.filter((_, index) => index !== dateIndex && !(index === 0 && degree)).join(' ');
          if (header.filter(isDate).length > 1 || (dateIndex === 1 && metadata.test(rest[0]))) {
            reject('ambiguous_date_ownership', lines, {boundary:'detail_card'});
            continue;
          }
          const date_range = dateLine.match(DATE_RANGE)?.[0] || dateLine;
          const [start_date = '', end_date = ''] = date_range.split(/\s*[–-]\s*/).map(clean);
          rows.push({rank:rows.length+1, school, degree, date_range, start_date, end_date, description, raw_text:lines.join(' | ')});
        }
        return {
          region_source:'education_detail_cards',
          card_boundaries:groups.map(lines=>({boundary:'detail_card',lines})),
          candidate_accounting:{scope:'visible_detail_cards',accepted:rows.length,rejected:rejected.length,total:groups.length},
          rejected_rows:rejected, education_rows:rows.map(row=>({...row,total_count:rows.length})),
          section_text:scoped.join(' | '), section_text_length:scoped.join(' ').length, heading_found:true, candidate_count:groups.length,
        };
      }
    }
    const seen = new Set();
    for (const { lines } of items) {
      const dates=lines.filter(line=>DATE_RANGE.test(line));
      if(dates.length>1){reject('ambiguous_date_ownership',lines,{unassigned_dates:dates,boundary:'listitem'});continue;}
      const dateIndex = lines.findIndex((line) => DATE_RANGE.test(line));
      const degree = dateIndex>=2 ? lines[dateIndex-1] : dateIndex<0 ? (lines[1]||'') : '';
      const school = dateIndex>=2 ? lines[dateIndex-2] : (lines[0]||'');
      if(invalidSchool(school) || (degree && invalidHeader(degree))) {reject('ambiguous_education_header',lines);continue;}
      const key = school + '::' + degree + '::' + (dateIndex >= 0 ? lines[dateIndex] : '');
      if (!school || seen.has(key)) continue;
      seen.add(key);
      const dateLine = dateIndex >= 0 ? lines[dateIndex] : '';
      const dateRange = dateLine.match(DATE_RANGE)?.[0] || dateLine;
      const [startDate = '', endDate = ''] = dateRange.split(/\s*[–-]\s*/).map(clean);
      const description = lines
        .filter((line) => line !== school && line !== degree && line !== dateLine)
        .join(' ');
      rows.push({
        rank: rows.length + 1,
        school,
        degree,
        date_range: dateRange,
        start_date: startDate,
        end_date: endDate,
        description,
        raw_text: lines.join(' | '),
      });
    }
    // SDUI school header anchors preserve card boundaries even without dates/degree.
    for (const anchor of section.querySelectorAll('a[href*="/school/"]')) {
      const lines=Array.from(anchor.querySelectorAll('p')).map(p=>clean(p.innerText)).filter(Boolean);
      if(!lines.length || lines.length>4)continue;
      anchorBoundaries.push({boundary:'school_anchor',tag:anchor.tagName||'A',parent_tag:anchor.parentElement?.tagName||null,href:anchor.getAttribute?.('href')||null,lines});
      const dates=lines.filter(line=>DATE_RANGE.test(line));
      if(dates.length>1){reject('ambiguous_date_ownership',lines,{unassigned_dates:dates,boundary:'school_anchor'});continue;}
      const school=lines[0],di=lines.findIndex(line=>DATE_RANGE.test(line)||/^(?:19|20)\d{2}(?:\s*年(?:\s*\d{1,2}\s*月)?)?$/.test(line));
      const degree=lines[1] && di!==1 ? lines[1] : '';
      const dateLine=di>=0?lines[di]:'',dateRange=dateLine.match(DATE_RANGE)?.[0]||dateLine;
      if(invalidSchool(school) || (degree && invalidHeader(degree))) {reject('ambiguous_education_header',lines);continue;}
      if(rows.some(r=>r.school===school&&r.degree===degree&&r.date_range===dateRange))continue;
      const [startDate='',endDate='']=DATE_RANGE.test(dateRange)?dateRange.split(/\s*[–-]\s*/).map(clean):[];
      const parent=anchor.parentElement;
      const description=Array.from(parent.children).filter(n=>n!==anchor&&!n.contains(anchor)).map(n=>clean(n.innerText)).join(' ');
      rows.push({rank:rows.length+1,school,degree,date_range:dateRange,start_date:startDate,end_date:endDate,description,raw_text:lines.concat(description||[]).join(' | ')});
    }
    // Some layouts render education rows without <li> containers; group lines as
    // school / degree / date range and stop at the next non-education block.
    if (heading || regionSource === 'alternate_education_section') {
      const stop = /^(profile language|who your viewers also viewed|interests|people you may know|recommendations|about|关于|關於)$/i;
      const scoped = [];
      for (const line of linesOf(section)) {
        if (stop.test(line)) break;
        scoped.push(line);
      }
      // Sparse text without card boundaries. Require a whole section of institution/date
      // pairs, optionally ending in a school alone. Never reinterpret partial DOM evidence.
      if (!rows.length && !rejected.length && !visibleList.length && !anchorBoundaries.length &&
          section !== main && scoped.length >= 2 && scoped.length === linesOf(section).length) {
        const institution = line => !invalidSchool(line) && !DEGREE.test(line) &&
          !/[:：|]|\b(?:at|attended|worked|volunteered|from|with|in|for|taught)\b/i.test(line) &&
          /(?:\b(?:school|college|academy|university|institute|polytechnic)\b|大学|大學|学院|學院|中学|中學)/i.test(line);
        const pairs = scoped.every((line,index)=>index%2===0 ? institution(line) : line.match(DATE_RANGE)?.[0]===line);
        if (pairs) {
          for(let i=0;i<scoped.length;i+=2){
            const school=scoped[i],date_range=scoped[i+1]||'';
            const [start_date='',end_date='']=date_range.split(/\s*[–-]\s*/).map(clean);
            rows.push({rank:rows.length+1,school,degree:'',date_range,start_date,end_date,
              description:'',raw_text:scoped.slice(i,i+2).join(' | ')});
          }
          regionSource='sparse_education_text';
        }
      }
      for (let i = 2; i < scoped.length; i++) {
        if (!DATE_RANGE.test(scoped[i])) continue;
        const school = scoped[i - 2];
        const degree = scoped[i - 1];
        // A DOM-owned school/date pair must not be reinterpreted across card boundaries.
        if(rows.some(r=>r.school===degree && !r.degree && r.date_range===scoped[i].match(DATE_RANGE)?.[0]))continue;
        if(rejected.some(r=>r.reason==='ambiguous_date_ownership' && r.raw_text.includes([school,degree,scoped[i]].join(' | '))))continue;
        // Reconcile every dated triple, including unlinked cards alongside linked ones.
        // A date in descriptive prose is not a header and must remain diagnosable.
        if (!DATE_RANGE.test(scoped[i]) || scoped[i].match(DATE_RANGE)?.index !== 0) continue;
        if (rows.some(r=>r.school===school && r.degree===degree && r.date_range===scoped[i].match(DATE_RANGE)?.[0])) continue;
        if (DATE_RANGE.test(school)) {
          // A school without a degree can follow the preceding card's date.
          // Recover it only when a unique school paragraph owns a two-line DOM container.
          const dateLine = scoped[i];
          if (!invalidSchool(degree) && dateLine.match(DATE_RANGE)?.[0] === dateLine) {
            const schoolNodes = [...section.querySelectorAll('p')].filter(node => clean(node.innerText) === degree);
            if (schoolNodes.length === 1) {
              for (let node = schoolNodes[0].parentElement; node && node !== section; node = node.parentElement) {
                const lines = linesOf(node);
                if (lines.length > 2) break;
                if (lines.length !== 2 || lines[0] !== degree || lines[1] !== dateLine) continue;
                const [start_date, end_date] = dateLine.split(/\s*[–-]\s*/).map(clean);
                rows.push({rank: rows.length + 1, school: degree, degree: '', date_range: dateLine,
                  start_date, end_date, description: '', raw_text: lines.join(' | ')});
                anchorBoundaries.push({boundary:'school_date_container',tag:node.tagName,lines});
                break;
              }
              if (rows.some(row => row.school === degree && !row.degree && row.date_range === dateLine)) continue;
            }
          }
          reject('ambiguous_date_ownership',[school,degree,scoped[i]],{unassigned_dates:[school,scoped[i]],boundary:'flat_text'});
          continue;
        }
        if (invalidSchool(school) || invalidHeader(degree)) { reject('ambiguous_education_header',[school,degree,scoped[i]]); continue; }
        const dateLine = scoped[i];
        const dateRange = dateLine.match(DATE_RANGE)?.[0] || dateLine;
        const [startDate = '', endDate = ''] = dateRange.split(/\s*[–-]\s*/).map(clean);
        rows.push({
          rank: rows.length + 1,
          school,
          degree,
          date_range: dateRange,
          start_date: startDate,
          end_date: endDate,
          description: '',
          raw_text: [school, degree, dateLine].join(' | '),
        });
      }
    }
    // Undated SDUI education: accept only adjacent school/recognizable degree pairs.
    // Keep absent dates absent; descriptive text must not become a school.
    if (heading || regionSource === 'alternate_education_section') {
      const lines = linesOf(section);
      const degreeLine = /^(?:B\.?A\.?|B\.?S\.?|BSc|BA|BS|BEd|M\.?A\.?|M\.?S\.?|MSc|MA|MS|MEd|MBA|PGCE|PGDE|PGCert|Ph\.?D\.?|EdD|Bachelor|Master|Doctor|Diploma|Certificate)\b/i;
      for (let i = 1; i < lines.length; i++) {
        const school=lines[i-1],degree=lines[i];
        // Visible attachment captions are descriptions, not school/degree headers.
        if (/\.(?:pdf|docx?|pptx?|xlsx?|jpe?g|png|webp)$/i.test(school) || /\.(?:pdf|docx?|pptx?|xlsx?|jpe?g|png|webp)$/i.test(degree))continue;
        if (!degreeLine.test(degree) || degreeLine.test(school) || /^(activities|grade|skills|show |see |description)\b/i.test(school) || DATE_RANGE.test(school))continue;
        if (rows.some(r=>r.school===school&&r.degree===degree) || DATE_RANGE.test(lines[i+1]||'') || /^(?:19|20)\d{2}(?:\s*年(?:\s*\d{1,2}\s*月)?)?$/.test(lines[i+1]||'') || seen.has(school+'::'+degree))continue;
        seen.add(school+'::'+degree);
        rows.push({rank:rows.length+1,school,degree,date_range:'',start_date:'',end_date:'',description:'',raw_text:[school,degree].join(' | ')});
      }
    }
    return {
      region_source: regionSource,
      card_boundaries: [...items.map(({node,lines},index)=>({index,boundary:'listitem',tag:node.tagName||null,parent_tag:node.parentElement?.tagName||null,lines})), ...anchorBoundaries],
      candidate_accounting: {scope:"recognized_headers",accepted:rows.length,rejected:rejected.length,total:rows.length+rejected.length},
      rejected_rows: rejected,
      education_rows: rows.map((row) => ({ ...row, total_count: rows.length })),
      section_text: linesOf(section).join(' | '),
      heading_found: Boolean(heading) || regionSource === 'alternate_education_section',
      candidate_count: items.length,
      section_text_length: linesOf(section).join(' ').length,
      page_href: location.href,
    };
  })()`;
}

export function normalizeEducationRows(payload) {
  const rows = Array.isArray(payload?.education_rows) ? payload.education_rows : [];
  const items = rows.map((row, index) => ({
    rank: Number(row?.rank) || index + 1,
    school: clean(row?.school),
    degree: clean(row?.degree),
    date_range: clean(row?.date_range),
    start_date: clean(row?.start_date),
    end_date: clean(row?.end_date),
    description: clean(row?.description),
    raw_text: clean(row?.raw_text),
  })).filter(row => row.school);
  return {
    items,
    text: clean(payload?.section_text) || items.map(row => row.raw_text).join(' | '),
    diagnostics: {
      rejected_rows: [...(Array.isArray(payload?.rejected_rows)?payload.rejected_rows:[]), ...rows.filter(row=>!clean(row?.school)).map(row=>({reason:'school_not_parsed',row}))],
      region_source: payload?.region_source ?? null,
      candidate_accounting: payload?.candidate_accounting ?? null,
      card_boundaries: Array.isArray(payload?.card_boundaries)?payload.card_boundaries:[],
      heading_found: Boolean(payload?.heading_found),
      candidate_count: Number(payload?.candidate_count) || 0,
      section_text_length: Number(payload?.section_text_length) || 0,
      section_text: clean(payload?.section_text),
      page_href: clean(payload?.page_href),
    },
  };
}

export function experienceText(items) {
  if (!Array.isArray(items)) return '';
  return items.map(item => {
    const head = [clean(item?.title), clean(item?.company)].filter(Boolean).join(' @ ');
    const range = clean(item?.date_range);
    return [head, range ? `(${range})` : ''].filter(Boolean).join(' ');
  }).filter(Boolean).join(' | ');
}
