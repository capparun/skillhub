#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {ensureWindowsBridge} from './windows-environment.mjs';

// Explicit installation binding avoids registering a temporary test runtime.
const args=process.argv.slice(2);
if(args.length!==2||args[0]!=='--state-dir') {
  console.error('Usage: node bridge-prepare.mjs --state-dir <existing Hunter state directory>');
  process.exit(2);
}
try {
  if(process.platform!=='win32')throw Error('Windows only; no startup attempted');
  const state=fs.realpathSync(args[1]);
  const receipt=JSON.parse(fs.readFileSync(path.join(state,'installations','soho-sourcing.json'),'utf8'));
  if(receipt.product!=='soho-sourcing')throw Error('Installation product mismatch');
  const runtime=fs.realpathSync(path.join(state,'packages','soho-sourcing','runtime'));
  if(!runtime.startsWith(state+path.sep))throw Error('Runtime outside selected installation');
  const version=JSON.parse(fs.readFileSync(path.join(runtime,'node_modules','@jackwener','opencli','package.json'),'utf8')).version;
  if(version!=='2.0.3')throw Error('Unvalidated OpenCLI version; no startup attempted');
  const result=await ensureWindowsBridge({runtime});
  console.log(JSON.stringify({ok:result.status==='ready',data:result,installation:state}));
  if(result.status!=='ready')process.exitCode=2;
} catch(error) {
  console.log(JSON.stringify({ok:false,error:{code:'bridge_prepare_failed',message:error.message}}));
  process.exitCode=2;
}
