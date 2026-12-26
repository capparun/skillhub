import {createHash} from 'node:crypto';
export function validateAcceptance(release,evidence,readEvidence) {
 if(evidence?.schemaVersion!==1||evidence.product!==release.product||evidence.version!==release.version||evidence.package_sha256!==release.sha256)throw Error('Acceptance evidence does not match release artifact');
 for(const platform of ['mac','windows']) {
  const run=evidence.runs?.[platform];
  if(run?.status!=='passed'||run.real_machine!==true||run.package_sha256!==release.sha256)throw Error('Missing real-machine acceptance: '+platform);
  for(const check of ['installation','environment','business_read'])if(run.checks?.[check]!=='passed')throw Error('Acceptance incomplete: '+platform+'/'+check);
  if(platform==='windows') {
   for(const check of ['upgrade','successive_calls_ready','plan_confirmation','search','profile_evidence','result_delivery'])
    if(run.checks?.[check]!=='passed')throw Error('User journey incomplete: windows/'+check);
   for(const key of ['external_window_starts','manual_security_changes'])
    if(run[key]!==0)throw Error('Windows journey violates in-app operation: '+key);

   if(run.temporary_browser_scripts!==0)throw Error('Windows journey used temporary browser implementation');
  }
  if(!run.evidence_file||!/^[a-f0-9]{64}$/.test(run.evidence_sha256??''))throw Error('Missing evidence artifact: '+platform);
  const bytes=readEvidence(run.evidence_file);
  if(createHash('sha256').update(bytes).digest('hex')!==run.evidence_sha256)throw Error('Evidence checksum mismatch: '+platform);
  if(platform==='windows') validateInterventions(run,bytes);
 }
 return {accepted:true,platforms:['mac','windows']};
}

// Bundle-relative files only; never follow an evidence path outside its bundle.
export function readAcceptanceBundle(release,manifestPath,{fs,path}) {
 const root=fs.realpathSync(path.dirname(manifestPath));
 const read=file=>{
  if(typeof file!=='string'||path.isAbsolute(file)||file.includes('\\')||file.split('/').includes('..'))throw Error('Invalid evidence path');
  const full=fs.realpathSync(path.resolve(root,file));
  if(!full.startsWith(root+path.sep))throw Error('Evidence escaped bundle');
  if(fs.statSync(full).size>8*1024*1024)throw Error('Evidence file too large');
  return fs.readFileSync(full);
 };
 const evidence=JSON.parse(read(path.basename(manifestPath)).toString('utf8'));
 validateAcceptance(release,evidence,read);
 return {evidence,read};
}

// Verify public HTML, not a local build or a version string in embedded scripts.
export async function verifyLinkedinPages(release, request=fetch) {
  if (release.product !== 'soho-sourcing') return;
  if (!/^\d+\.\d+\.\d+$/.test(release.version)) throw Error('Invalid LinkedIn version');
  const base='https://hunterskill.skills101.site/skills/linkedin';
  const pages=[
    ['', 'LinkedIn 人才寻访', ['href="/skills/linkedin/manual"', 'href="/skills/linkedin/install"', '履历','导出']],
    ['/manual', 'LinkedIn 使用手册', ['href="/skills/linkedin"', 'href="/skills/linkedin/install"', '复制示例','candidate-profile.v1']]
  ];
  await Promise.all(pages.map(async ([path,title,required])=>{
    const response=await request(base+path,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html'))
      throw Error('LinkedIn page unavailable: '+base+path);
    const html=(await response.text()).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
    const main=html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ?? '';
    const header=main.match(/<header\b[^>]*>([\s\S]*?)<\/header>/i)?.[1] ?? '';
    if (!header.includes(title) || header.match(/\bv\d+\.\d+\.\d+(?:[-+][\w.-]+)?/g)?.join()!=='v'+release.version ||
        !required.every(token=>main.includes(token)))
      throw Error('Review and deploy LinkedIn v'+release.version+' page before publishing: '+base+path);
  }));
}


// Legacy evidence has only a total. A nonzero total needs a reviewed,
// hash-bound incident log and explicit zero business interventions.
function validateInterventions(run,bytes) {
 const total=run.unplanned_technical_interventions;
 if(total===0 && !('business_interventions' in run) && !('qa_incidents' in run)) return;
 const incidents=run.qa_incidents;
 if(run.business_interventions!==0 || !Array.isArray(incidents) || total!==incidents.length)
  throw Error('Windows journey required unplanned technical intervention');
 const record=JSON.parse(bytes.toString('utf8'));
 if(record.unplanned_technical_interventions!==total || record.business_interventions!==0 ||
    JSON.stringify(record.qa_incidents)!==JSON.stringify(incidents))
  throw Error('Intervention evidence mismatch');
 const ids=new Set();
 for(const item of incidents) {
  if(item.phase!=='post_install_inspection'||item.business_impact!==false||
     item.review!=='accepted_with_disclosure'||!item.description?.trim()||
     !item.id?.trim()||ids.has(item.id)||!/^[a-f0-9]{64}$/.test(item.report_sha256)||
     !Object.values(record.reports??{}).includes(item.report_sha256))
   throw Error('Invalid QA incident');
  ids.add(item.id);
 }
}
