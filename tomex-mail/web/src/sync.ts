import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { post, useConfig, type MailboxState } from './api.ts';

interface Result { changed: number; more: boolean; status: MailboxState['status']; problem: string; working?: boolean }
type Kick = (ask?: boolean, after?: number) => void;
let kick: Kick = () => {};
/** Asks for a check soon, if this is a personal Tomex: after a change made here, or at once when someone presses Refresh. */
export const syncSoon: Kick = (ask, after) => kick(ask, after);

const EVERY = 60_000;
/** Keeps a connected mailbox in step with its provider while its page is open. Does nothing in a Tomex that hosts its own mail. */
export function useSync() {
  const personal = Boolean(useConfig()?.personal);
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const last = useRef('');
  useEffect(() => {
    if (!personal) return;
    let timer = 0, due = Infinity, running = false, asked = false, over = false;
    const plan = (ms: number) => { const at = Date.now() + ms; if (at >= due) return; due = at; clearTimeout(timer); timer = window.setTimeout(run, ms); };
    async function run() {
      due = Infinity;
      if (running) return plan(1000);
      const ask = asked; asked = false; running = true;
      if (ask) setBusy(true);
      let next = EVERY;
      try {
        const r = await post<Result>('/mail/sync', { ask });
        if (over) return;
        const state = `${r.status} ${r.problem} ${r.more}`;
        if (r.changed || r.more || ask) for (const key of ['list', 'counts', 'message']) client.invalidateQueries({ queryKey: [key] });
        if (state !== last.current || r.changed) { last.current = state; for (const key of ['me', 'accounts']) client.invalidateQueries({ queryKey: [key] }); }
        // Busy, or tried a moment ago: a press of Refresh is kept until it has really been tried. After a failure the server decides when to try again by itself.
        if (r.working && ask && r.status !== 'sign_in') asked = true;
        next = r.more ? 1500 : r.working && (ask || r.status === 'ok') ? 3000 : EVERY;
      } catch { /* offline or signed out: the lists say so themselves, and the next round tries again */ }
      running = false;
      if (over) return;
      setBusy(false);
      plan(document.hidden && next === EVERY ? EVERY * 2 : next);
    }
    kick = (ask = false, after = ask ? 0 : 1500) => {
      asked ||= ask;
      // A later moment, such as the end of the ten seconds to undo, mustn't be swallowed by a check that comes before it.
      if (after > 1500) setTimeout(() => { if (!over) plan(0); }, after); else plan(after);
    };
    const back = () => { if (!document.hidden) plan(500); };
    document.addEventListener('visibilitychange', back);
    plan(0);
    return () => { over = true; kick = () => {}; clearTimeout(timer); document.removeEventListener('visibilitychange', back); };
  }, [personal, client]);
  return busy;
}
