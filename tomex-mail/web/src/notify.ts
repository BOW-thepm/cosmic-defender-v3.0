import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { get, type Summary } from './api.ts';
import { who } from './format.ts';
import { keep, recall } from './session.ts';

/** "primary" leaves out Social. Junk never notifies. The choice belongs to this browser and this account. */
export type Notify = 'off' | 'all' | 'primary';
const supported = 'Notification' in window;
const read = (): Notify => { const v = recall('notify'); return supported && Notification.permission === 'granted' && (v === 'all' || v === 'primary') ? v : 'off'; };

export function useNotifySetting() {
  const [value, setValue] = useState(read);
  const set = async (v: Notify): Promise<string | null> => {
    if (v !== 'off') {
      if (!supported) return 'This browser can’t show notifications.';
      if ((await Notification.requestPermission()) !== 'granted') return 'Your browser is blocking notifications from Tomex. Allow them in its site settings, then try again.';
    }
    keep('notify', v); setValue(v);
    return null;
  };
  return { value, set, supported };
}

/** Tells of new mail while a Tomex tab is open in the background. */
export function useNewMail(open: (id: string) => void) {
  const setting = read();
  const { data } = useQuery({
    queryKey: ['new-mail', setting], enabled: setting !== 'off', refetchInterval: 30_000, refetchIntervalInBackground: true,
    queryFn: () => get<{ items: Summary[] }>(`/mail/messages?folder=inbox&unread=1${setting === 'primary' ? '&view=primary' : ''}`),
  });
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!data) return;
    const fresh = seen.current ? data.items.filter((m) => !seen.current!.has(m.id)) : [];
    seen.current = new Set([...(seen.current ?? []), ...data.items.map((m) => m.id)]);
    if (document.hasFocus()) return;
    for (const m of fresh.slice(0, 3)) {
      const n = new Notification(who(m.from), { body: m.subject || '(no subject)', tag: m.id, icon: '/icon.svg' });
      n.onclick = () => { window.focus(); open(m.id); n.close(); };
    }
  }, [data]);
}
