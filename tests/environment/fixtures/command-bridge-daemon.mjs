import {writeFileSync} from 'node:fs';
writeFileSync(process.env.HUNTER_TEST_BRIDGE_FILE,JSON.stringify({pid:process.pid}));
setInterval(()=>{},1000);
