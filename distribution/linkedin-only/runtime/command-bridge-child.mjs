// A foreground child owned by one CLI invocation. IPC loss ends this process.
import {pathToFileURL} from 'node:url';
import {clearOwnCommandMarker} from './command-bridge.mjs';
if(!process.connected){await clearOwnCommandMarker();process.exit(2);}
const startup=setTimeout(()=>process.exit(2),5000);
process.once('disconnect',async()=>{
 clearTimeout(startup);
 setTimeout(()=>process.exit(2),1000).unref();
 try{await clearOwnCommandMarker();}finally{process.kill(process.pid,'SIGTERM');}
});
process.once('message',async message=>{
 clearTimeout(startup);
 if(message?.type!=='load'||typeof message.daemon!=='string')process.exit(2);
 try{await import(pathToFileURL(message.daemon).href);if(process.connected)process.send({type:'loaded'});}
 catch(error){console.error(error.message);process.exitCode=2;if(process.connected)process.disconnect();}
});
