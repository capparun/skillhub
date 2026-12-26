import {fileURLToPath} from 'node:url';
import {runOpencli} from './run-opencli.js';
process.env.HUNTER_OPENCLI_ENTRY=fileURLToPath(import.meta.url);
process.env.HUNTER_SKILLS_ROOT=fileURLToPath(new URL('./skills/',import.meta.url));
if(process.argv[2]==='read-task'){
  const {readTask}=await import('./read-task.mjs');
  await readTask(process.argv.slice(3));
}else await runOpencli(['./packages/hunter-linkedin/','./packages/linkedin-workflow/'].map(p=>fileURLToPath(new URL(p,import.meta.url))));
