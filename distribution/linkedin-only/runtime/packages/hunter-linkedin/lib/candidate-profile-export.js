import {sectionCoverage, hasIncompleteEvidence} from './profile-coverage.js';
import {reassessSkillReceipt} from './skill-receipt-coverage.js';
import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {canonicalLinkedInProfileUrl} from './profile-url.js';

const digest = value => createHash('sha256').update(value).digest('hex');
const clean = value => typeof value === 'string' ? value.trim() : '';
const lines = value => clean(value).split(/\r?\n/).filter(Boolean);
const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
function date(value) {
  const match = /^([a-z]{3,9} )?(\d{4})$/i.exec(clean(value));
  if (!match) return null;
  if (!match[1]) return {year:Number(match[2])};
  const month = months.indexOf(match[1].slice(0,3).toLowerCase()) + 1;
  return month ? {year:Number(match[2]),month} : null;
}
function photo(row, identity) {
  const value = row.photo;
  if (canonicalLinkedInProfileUrl(value?.profile_url) !== identity) return {status:'unavailable'};
  if (value.status === 'default_photo') return {status:'default_photo'};
  const dataUrl = clean(value.dataUrl);
  const image = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (value.status !== 'available' || value.verified !== true || dataUrl.length > 400000 || !image) return {status:'unavailable'};
  const bytes = Buffer.from(image[2],'base64');
  const magic = image[1] === 'png' ? '89504e470d0a1a0a' : 'ffd8ff';
  return bytes.toString('hex').startsWith(magic) ? {status:'available',verified:true,dataUrl} : {status:'unavailable'};
}
const LABELS = {about:'About',experience:'Experience',education:'Education',certifications:'Licenses & certifications',skills:'Skills',languages:'Languages',projects:'Projects',services:'Services',featured:'Featured'};
export function toCandidateProfile(row) {
  const home = row.homepage;
  const identity = canonicalLinkedInProfileUrl(row.profile_url);
  const name = clean(row.name);
  if (!identity || !name || canonicalLinkedInProfileUrl(home?.url) !== identity || clean(home?.name) !== name) throw Error('candidate_identity_unverified');
  const collectedAt = home.observed_at ?? row.education_items?.find(item => item.education_evidence?.same_page)?.education_evidence?.observed_at;
  if (!clean(collectedAt) || !Number.isFinite(Date.parse(collectedAt))) throw Error('candidate_collection_time_unverified');
  const sections=[];
  for (const [key,label] of Object.entries(LABELS)) {
    const summary = lines(home.sections?.[key]);
    const observed = home.states?.[key];
    if (!['about','experience','education','certifications','skills'].includes(key) && !summary.length && !['empty_section','loading','parser_miss'].includes(observed)) continue;
    let items=summary.length ? [{lines:summary}] : [];
    let reason=observed === 'parser_miss' ? 'parser_miss' : observed === 'loading' ? 'not_rendered' : summary.length ? 'visible_summary_only' : 'not_observed';
    let status=observed === 'empty_section' && !items.length ? 'empty' : 'partial';
    let total=home.counts?.[key];
    if(key==='experience' && row.experience_items?.length){
      let unparsed=false;
      items=row.experience_items.map(item=>{
        const original=Array.isArray(item.evidence_lines) ? item.evidence_lines.filter(v=>typeof v==='string' && v!==item.title) : lines(item.raw_text);
        if (clean(item.description) && !original.includes(item.description)) original.push(item.description);
        const start=date(item.start_date), current=/^(present|current|至今|目前)$/i.test(clean(item.end_date)), end=current?null:date(item.end_date);
        if(!start || (!current&&!end) || !clean(item.company) || !clean(item.title) || !original.length){
          unparsed=true; return {lines:original};
        }
        return {company:item.company,title:item.title,start,end,current,...(clean(item.description)?{description:item.description}:{}),...(clean(item.location)?{location:item.location}:{}),lines:original};
      });
      reason=unparsed?'parser_miss':row.experience_coverage || 'coverage_unverified';
      status=!unparsed && row.experience_coverage==='complete' && !row.experience_diagnostics?.rejected_rows?.length?'read':'partial';
    }
    if(key==='education' && row.education_items?.length){
      const samePerson=source=>canonicalLinkedInProfileUrl(clean(source).replace(/\/details\/education\/?$/,''))===identity;
      const verified=row.education_items.every(item=>item.education_evidence?.same_page===true && samePerson(item.education_evidence.source_url) && clean(item.school));
      if(!verified)throw Error('education_identity_unverified');
      items=row.education_items.map(item=>({school:item.school,...(clean(item.degree)?{degree:item.degree}:{}),lines:clean(item.raw_text).split(/\s+\|\s+/).filter(line=>line&&line!==item.school)}));
      status=row.education_status==='ok' && !row.education_diagnostics?.rejected_rows?.length && total===items.length ? 'read':'partial';
      reason=row.education_status==='ok'?'coverage_unverified':row.education_status || 'coverage_unverified';
    }
    const detail=key==='certifications'?row.certification_detail:key==='skills'?row.skills_detail:null;
    const skillReview=key==='skills'?reassessSkillReceipt(row,detail):null;
    if(detail?.cards?.length){
      if(canonicalLinkedInProfileUrl(clean(detail.url).replace(/\/details\/(?:certifications|skills)\/?$/,''))!==identity) throw Error('detail_identity_unverified');
      items=detail.cards.map(card=>{const [title,...original]=lines(card);return {title,lines:original};});
      total=detail.expected ?? total;
      status=(detail.reason==='stable' || skillReview?.complete) && items.length===total ? 'read':'partial';
      reason='coverage_unverified';
    }
    if (key==='about' && summary.length && observed==='visible_summary_only') {status='partial';reason='visible_summary_only';}
    if(['experience','education'].includes(key) && row[key+'_status']==='empty_section' && !items.length)status='empty';
    if(Number.isInteger(total) && total>=0 && items.length!==total && status==='read'){status='partial';reason='count_mismatch';}
    if (status==='read' && (hasIncompleteEvidence(row,key) ||
        (detail?.ambiguous_cards && !skillReview?.complete))) status='partial';
    const coverage=sectionCoverage({row,home,key,detail,observed,reason,status,items,total});
    if(skillReview){
      coverage.matchedRoleAssociations=skillReview.matchedAssociations;
      coverage.unresolvedCardLines=skillReview.unresolved;
      if(skillReview.complete)coverage.termination='saved_cards_reconciled';
    }
    sections.push({key:label,status,items,coverage,...(Number.isInteger(total)&&total>=0?{total}:{}),...(status==='partial'?{reason}:{})});
  }
  return {schema:'candidate-profile.v1',source:{provider:'linkedin',url:row.profile_url,collectedAt:new Date(collectedAt).toISOString(),identityVerified:true},name,headline:clean(row.headline)||null,location:clean(row.location)||null,photo:photo(row,identity),sections};
}
function writeAtomic(target, bytes) {
  const tmp=target+'.'+randomUUID()+'.tmp';
  try {fs.writeFileSync(tmp,bytes,{flag:'wx',mode:0o600});fs.renameSync(tmp,target);}
  finally {fs.rmSync(tmp,{force:true});}
}
export function exportCandidateProfiles(rows, destination) {
  const start=performance.now();
  if (!Array.isArray(rows) || !rows.length) throw Error('candidate_profiles_required');
  const records=rows.map(toCandidateProfile);
  const ids=records.map(record=>digest(canonicalLinkedInProfileUrl(record.source.url)));
  if(new Set(ids).size!==ids.length) throw Error('duplicate_candidate_profile');
  const dir=path.resolve(destination);
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const entries=records.map((record,i)=>{
    const bytes=Buffer.from(JSON.stringify(record,null,2)+'\n');
    const sha256=digest(bytes);
    const file=path.join(dir,ids[i]+'-'+sha256+'.json');
    writeAtomic(file,bytes);
    return {name:record.name,url:record.source.url,receipt:{path:file,sha256}};
  });
  const manifest=path.join(dir,'manifest.json');
  writeAtomic(manifest,JSON.stringify(entries,null,2)+'\n');
  return {manifest,entries,platform_reads:0,elapsed_ms:Math.round((performance.now()-start)*1000)/1000};
}
