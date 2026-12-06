import {startCommandBridge} from '../../../distribution/linkedin-only/runtime/command-bridge.mjs';
import {fileURLToPath} from 'node:url';
const handle=await startCommandBridge({daemon:fileURLToPath(new URL('./command-bridge-daemon.mjs',import.meta.url))});
console.log(JSON.stringify({pid:handle.pid}));
