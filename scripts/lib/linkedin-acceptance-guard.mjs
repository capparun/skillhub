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
   if(run.unplanned_technical_interventions!==0)throw Error('Windows journey required unplanned technical intervention');
   if(run.temporary_browser_scripts!==0)throw Error('Windows journey used temporary browser implementation');
  }
  if(!run.evidence_file||!/^[a-f0-9]{64}$/.test(run.evidence_sha256??''))throw Error('Missing evidence artifact: '+platform);
  const bytes=readEvidence(run.evidence_file);
  if(createHash('sha256').update(bytes).digest('hex')!==run.evidence_sha256)throw Error('Evidence checksum mismatch: '+platform);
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
