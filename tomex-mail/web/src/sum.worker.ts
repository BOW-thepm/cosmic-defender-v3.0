import { solve } from './sum.ts';
onmessage = (e: MessageEvent<{ salt: string; bits: number }>) => postMessage(solve(e.data.salt, e.data.bits));
