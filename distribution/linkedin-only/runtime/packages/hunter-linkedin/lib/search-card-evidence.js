// Evidence is captured input, never reconstructed from parsed title/location.
export function captureCardEvidence(row) {
 const lines=Array.isArray(row.rawLines)?row.rawLines.filter(v=>typeof v==='string'):[];
 return {schema_version:1,status:lines.length?'observed_lines':'unavailable',
  source_url:row.source_url??row.openToWork?.source??null,
  observed_at:row.observed_at??row.openToWork?.observed_at??null,
  profile_url:row.profileUrl??null,representation:row.card_source==='background_dom'?'background_dom_paragraphs':'normalized_visible_lines',
  raw_lines:[...lines],coverage:'captured_lines_only'};
}
export function replaySearchCards(input,parse) {
 const data=input?.data??input;
 const candidates=data?.candidates??data?.results;
 if(!Array.isArray(candidates)||candidates.length>2500)throw Object.assign(Error('Expected scout receipt with candidates (max 2500)'),{code:'invalid_replay_input'});
 return {platform_reads:0,mode:'offline_replay',source_authenticity:'not_independently_verified',items:candidates.map(row=>{
  const evidence=row.card_evidence;
  if(!evidence||evidence.status!=='observed_lines')return {profile_url:row.profileUrl??null,status:'missing_evidence'};
  if(evidence.schema_version!==1||evidence.profile_url!==row.profileUrl||!Array.isArray(evidence.raw_lines)||!evidence.raw_lines.length||evidence.raw_lines.length>100||evidence.raw_lines.some(v=>typeof v!=='string'||v.length>20000))throw Object.assign(Error('Invalid or mismatched card evidence'),{code:'invalid_card_evidence'});
  const parsed=parse(evidence.raw_lines.join('\n'),evidence.representation==='background_dom_paragraphs'?'background_dom':undefined);
  return {profile_url:row.profileUrl,status:'replayed',source_url:evidence.source_url,observed_at:evidence.observed_at,raw_lines:[...evidence.raw_lines],previous:{headline:row.headline??'',title:row.title??'',location:row.location??''},parsed:{headline:parsed.title,title:parsed.title,location:parsed.location},matches_previous:parsed.title===row.title&&parsed.title===row.headline&&parsed.location===row.location};
 })};
}
