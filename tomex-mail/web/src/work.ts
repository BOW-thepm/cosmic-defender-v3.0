/** The background sum a new account needs. The browser does it while the form is filled in, so nobody has to solve a puzzle. */
import { get } from './api.ts';
import { solve } from './sum.ts';

interface Challenge { salt: string; bits: number; expires: number; signature: string }
let ready: Promise<Challenge & { answer: number }> | null = null;

async function make() {
  const c = await get<Challenge>('/auth/challenge');
  const answer = await new Promise<number>((done) => {
    const here = () => done(solve(c.salt, c.bits)); // a browser without workers pauses for a moment instead
    try {
      const worker = new Worker(new URL('./sum.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e) => { worker.terminate(); done(e.data); };
      worker.onerror = () => { worker.terminate(); here(); };
      worker.postMessage(c);
    } catch { here(); }
  });
  return { ...c, answer };
}
export function startWork() { ready ??= make().catch((e) => { ready = null; throw e; }); ready.catch(() => {}); return ready; }
/** Each answer works once, so the next attempt needs a new one. */
export async function takeWork() { const work = startWork(); ready = null; const w = await work; return w.expires * 1000 > Date.now() + 30_000 ? w : make(); }
