import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function resolveInstallation({stateDir,home=os.homedir(),io=fs}={}) {
  if(!stateDir) {
    const pointer=path.join(home,'.workbuddy','skills','cskh-update','.hunter-installation.json');
    const record=JSON.parse(io.readFileSync(pointer,'utf8'));
    if(record.product!=='soho-sourcing'||!path.isAbsolute(record.stateRoot??''))throw Error('Invalid WorkBuddy installation pointer');
    stateDir=record.stateRoot;
  }
  const state=io.realpathSync(stateDir);
  const receipt=JSON.parse(io.readFileSync(path.join(state,'installations','soho-sourcing.json'),'utf8'));
  if(receipt.product!=='soho-sourcing')throw Error('Installation product mismatch');
  const runtime=io.realpathSync(path.join(state,'packages','soho-sourcing','runtime'));
  const daemon=io.realpathSync(path.join(runtime,'node_modules','@jackwener','opencli','dist','src','daemon.js'));
  for(const candidate of [runtime,daemon])if(!candidate.startsWith(state+path.sep))throw Error('Runtime outside selected installation');
  const metadata=JSON.parse(io.readFileSync(path.join(runtime,'node_modules','@jackwener','opencli','package.json'),'utf8'));
  if(metadata.version!=='2.0.3')throw Error('OpenCLI version not validated for this launcher');
  return {state,runtime,daemon,productVersion:receipt.version,opencliVersion:metadata.version};
}

