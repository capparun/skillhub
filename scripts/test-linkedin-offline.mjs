// Run all shipped offline suites without shell glob expansion (Windows compatible).
import {readdirSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
const root=fileURLToPath(new URL('../',import.meta.url));
const runtime=resolve(root,'distribution/linkedin-only/runtime');
const host=join(runtime,'node_modules/@jackwener/opencli');
const entry=process.env.INSTALLED_LINKEDIN_ENTRY;
if(!entry||!existsSync(entry)||!existsSync(host))throw Error('Install runtime dependencies and set INSTALLED_LINKEDIN_ENTRY to the isolated installed Skill launcher; tests must not silently skip installation contracts.');
const dirs=['distribution/linkedin-only/runtime/packages/hunter-linkedin/test','distribution/linkedin-only/runtime/packages/linkedin-workflow/test','tests/first-run','tests/upgrade','tests/environment'];
const files=dirs.flatMap(dir=>readdirSync(join(root,dir)).filter(name=>/\.test\.(mjs|js)$/.test(name)).sort().map(name=>join(root,dir,name)));
if(!files.length)throw Error('No LinkedIn tests found');
const run=spawnSync(process.execPath,['--test',...files],{cwd:root,stdio:'inherit',env:{...process.env,OPENCLI_CONTRACT_HOST:host,INSTALLED_LINKEDIN_ENTRY:resolve(entry)}});
if(run.error)throw run.error;
process.exitCode=run.status??1;
