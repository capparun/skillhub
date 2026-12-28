// Shared by live collection and offline replay. Never infer a tenure from the next role.
const clean = value => typeof value==='string' ? value.trim().replace(/\s+/g,' ') : '';
const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
function date(value) {
  const match = /^([a-z]{3,9} )?(\d{4})$/i.exec(clean(value));
  if (!match) return null;
  if (!match[1]) return {year:Number(match[2])};
  const month = months.indexOf(match[1].slice(0,3).toLowerCase()) + 1;
  return month ? {year:Number(match[2]),month} : null;
}
export function reconcileRoles(rows) {
  const key=r=>JSON.stringify([r.title,r.company,r.raw_text].map(clean));
  return rows.filter(r=>{
    if(r.date_status!=='not_listed'||!r.source_card_id||r.start_date||!clean(r.raw_text))return true;
    const matches=rows.filter(x=>key(x)===key(r));
    const dated=matches.find(x=>x.start_date && x.date_range && x.evidence_lines?.length);
    return !(matches.length===2 && dated && (!dated.source_card_id||dated.source_card_id===r.source_card_id)
      && clean(r.raw_text).includes(clean(dated.date_range)) && (!r.description||r.description===dated.description));
  });
}
export function roleFields(item) {
  const start=date(item.start_date);
  const current=/^(present|current|至今|目前)$/i.test(clean(item.end_date));
  let end=current?null:date(item.end_date);
  const lines=(Array.isArray(item.evidence_lines)&&item.evidence_lines.length?item.evidence_lines:
    clean(item.raw_text).split(/\r?\n/)).filter(v=>clean(v)&&v!==item.title);
  if(clean(item.description)&&!lines.includes(item.description))lines.push(item.description);
  const fields={lines};
  for(const k of ['company','title','description','location'])if(clean(item[k]))fields[k]=item[k];
  if(start)fields.start=start;
  if(!clean(item.end_date)&&start?.month&&clean(item.date_range)===clean(item.start_date)
    && lines.some(line=>{const [d,duration,...rest]=clean(line).split(/\s*·\s*/);
      return d===clean(item.start_date)&&!rest.length&&/^1 (mo|month)$/i.test(duration);}))end={...start};
  if(current||end)Object.assign(fields,{end,current});
  const missing=['company','title','start','end'].filter(k=>!(k in fields));
  if(!lines.length)missing.push('lines');
  return {fields,missing};
}
