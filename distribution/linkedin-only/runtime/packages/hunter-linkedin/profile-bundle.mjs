import fs from 'node:fs';
import {pathToFileURL} from 'node:url';

const regions=new Intl.DisplayNames(['en'],{type:'region',fallback:'none'});
const countries=new Set();
for(let i=0;i<676;i++) {
  const country=regions.of(String.fromCharCode(65+Math.floor(i/26),65+i%26));
  if(country) countries.add(country);
}
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
function date(value) {
  const m = /^(?:([A-Za-z]+) )?((?:19|20)\d\d)(?:年(?:(\d{1,2})月)?)?$/.exec(value);
  if (!m) return null;
  const month = m[1] ? months.indexOf(m[1].slice(0,3))+1 : Number(m[3]);
  if ((m[1] || m[3]) && !(month>=1 && month<=12)) return null;
  return {year:Number(m[2]), ...(month ? {month} : {})};
}
function range(line) {
  const [a,b,...extra] = line.split(/\s*·/)[0].trim().split(/\s*[–—-]\s*|\s+to\s+/);
  if (!b || extra.length) return null;
  const start = date(a), current = /^(Present|至今|现在)$/i.test(b), end = current ? null : date(b);
  if (!start || (!current && (!end || start.year*12+(start.month||1)>end.year*12+(end.month||12)))) return null;
  return {start,end,current};
}
function education({title,lines},issues) {
  if (title) {
    const dates = lines.map(range).filter(Boolean);
    if (dates.length>1) issues.push('education_boundary');
    return [{school:title,lines,dates:dates.length===1?dates[0]:null}];
  }
  // Split flattened cards only when each subsequent school has a dated degree line.
  const dates = lines.flatMap((line,i)=>range(line)?[i]:[]);
  const starts = dates.map((i,n)=>n===0?0:i-2);
  if (!dates.length || dates[0]!==2 || dates.some((i,n)=>
      starts[n]<= (dates[n-1]??-1) || !/degree|diploma|bachelor|master|doctor|certificate|\b(?:BA|BS|BSc|B\.Ed|MA|MSc|PhD|PGCE)\b|学士|硕士|博士/i.test(lines[i-1]) ||
      !/university|college|school|institute|academy|大学|学院|学校/i.test(lines[starts[n]]))) {
    issues.push('education_boundary');
    return [{school:null,lines,dates:null}];
  }
  return starts.map((i,n)=>({school:lines[i],lines:lines.slice(i+1,starts[n+1]),dates:range(lines[dates[n]])}));
}
export function buildProfileBundle(receipt) {
  const s=receipt.profileSnapshot;
  if (!s || s.homepageVerified!==true || !receipt.name?.trim() || !Array.isArray(s.sections) ||
      !/^https:\/\/(?:www\.)?linkedin\.com\/in\/[^/?#]+\/?$/i.test(s.url)) throw Error('unverified_profile');
  const issues=[], experiences=[], schools=[];
  for (const section of s.sections) {
    if (/^(Education\b|教育)/i.test(section.title)) {
      for (const e of section.entries) schools.push(...education(e,issues));
    }
    if (!/^(Experience\b|工作经历)/i.test(section.title)) continue;
    for (const {title,lines} of section.entries) {
      const company=lines[0]?.split(/\s+·\s+/)[0]?.trim();
      const dates=range(lines[1]||'');
      if (!title?.trim() || !company || !dates || range(company) || lines.slice(2).some(range) ||
          /^(Full-time|Part-time|Contract|Internship|Self-employed|全职|兼职)$/i.test(company)) {
        issues.push('experience_boundary_'+(experiences.length+1));
        continue;
      }
      const rest=lines.slice(2);
      const hasLocation=countries.has(rest[0]?.split(', ').at(-1)) || / · (On-site|Hybrid|Remote|现场办公|远程办公)$|Metropolitan Area$/i.test(rest[0]||'');
      // A lone short label may be a city or a note. Keep it in the original CV only.
      const unclassified=!hasLocation && rest.length===1 && /^\p{Lu}[\p{L}'’-]{1,34}$/u.test(rest[0]);
      experiences.push({company,title,...(unclassified?{unclassified:rest[0]}:{}),...dates,location:hasLocation?rest[0]:null,
        description:rest.slice(hasLocation||unclassified?1:0).join('\n'),lines});
    }
  }
  if (!experiences.length) issues.push('missing_experience');
  for (const key of ['Experience','Education']) {
    if (s.needsDetail?.includes(key) || !['read','visible_homepage','empty_section'].includes(s.detailStatus?.[key]))
      issues.push('incomplete_'+key);
  }
  if (!schools.length && s.detailStatus?.Education!=='empty_section') issues.push('missing_education');
  return {schema:'linkedin.profile.v1',name:receipt.name,url:s.url,experiences,education:schools,
    headline:s.headline??null,location:s.location??null,photoStatus:s.photoStatus,
    coverage:s.coverage,issues,snapshot:s,timing:receipt.collectionTimingMs};
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(buildProfileBundle(JSON.parse(fs.readFileSync(process.argv[2],'utf8')))));
