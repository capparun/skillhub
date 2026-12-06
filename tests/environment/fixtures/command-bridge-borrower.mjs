import {canBorrowCommandBridge} from '../../../distribution/linkedin-only/runtime/command-bridge.mjs';
console.log(JSON.stringify({allowed:await canBorrowCommandBridge(Number(process.argv[2]))}));
