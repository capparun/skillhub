// Register evidence for the admin publish endpoint; does not publish a release.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readAcceptanceBundle} from './lib/linkedin-acceptance-guard.mjs';
const args=process.argv.slice(2),option=name=>{const i=args.indexOf(name);if(i<0||!args[i+1]||args[i+1].startsWith('--'))throw Error('Required '+name);return args[i+1];};
const manifestPath=path.resolve(option('--release-manifest'));
const release=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
if(release.product!=='soho-sourcing'||!/^\d+\.\d+\.\d+$/.test(release.version)||release.file!==`soho-sourcing-v${release.version}.tar.gz`||!/^[a-f0-9]{64}$/.test(release.sha256))throw Error('Invalid release manifest');
const archive=fs.readFileSync(path.join(path.dirname(manifestPath),release.file));
if(createHash('sha256').update(archive).digest('hex')!==release.sha256||archive.length!==release.sizeBytes)throw Error('Release artifact differs');
const {evidence,read}=readAcceptanceBundle(release,path.resolve(option('--acceptance-file')),{fs,path});
if(args.includes('--check-only'))console.log(JSON.stringify({checked:true,registered:false,version:release.version}));
else {
 if(!process.env.PACKAGE_STORAGE_DIR)throw Error('Missing PACKAGE_STORAGE_DIR');
 const dest=path.join(process.env.PACKAGE_STORAGE_DIR,'acceptance','soho-sourcing',release.sha256);
 fs.mkdirSync(dest,{recursive:true});
 const write=(name,bytes)=>{const file=path.join(dest,name);if(fs.existsSync(file)){if(fs.lstatSync(file).isSymbolicLink()||!fs.readFileSync(file).equals(Buffer.from(bytes)))throw Error('Existing evidence differs');}else fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});};
 for(const platform of ['mac','windows']){const run=evidence.runs[platform],bytes=read(run.evidence_file);run.evidence_file=platform+'-'+run.evidence_sha256+'.json';write(run.evidence_file,bytes);}
 write('acceptance.json',JSON.stringify(evidence,null,2)+'\n');
 console.log(JSON.stringify({registered:true,published:false,version:release.version,package_sha256:release.sha256}));
}
