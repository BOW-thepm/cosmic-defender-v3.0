import { LogOut, Plus, UserPlus, UserRoundPlus } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { accountsQuery, signOut, useConfig, useMe, type Me } from '../api.ts';
import { Link } from 'react-router';
import { AccountsHere } from '../pages/auth.tsx';
import { accountKey, accountUrl } from '../session.ts';

export const photoUrl = (me: Me) => (me.hasPhoto ? accountUrl(`/account/photo?v=${me.photoVersion}`) : null);

/** The accounts on this browser. Each opens as a new page of its own. */
export function SwitchAccount() {
  const me = useMe();
  const several = (useQuery(accountsQuery).data?.length ?? 0) > 1;
  // One sign-in covers every connected mailbox, so there is nothing to sign in to and one thing to sign out of.
  if (useConfig()?.personal) return <>
    <AccountsHere except={accountKey} />
    <Link to="/account/mailboxes?add=1"><Plus size={17} aria-hidden />Add mailbox</Link>
    <hr />
    <button type="button" onClick={() => signOut()}><LogOut size={17} aria-hidden />Sign out of Tomex</button>
  </>;
  return <>
    <AccountsHere except={accountKey} />
    <a href="/login"><UserPlus size={17} aria-hidden />Sign in to another account</a>
    <a href="/register"><UserRoundPlus size={17} aria-hidden />Create a new account</a>
    <hr />
    <button type="button" onClick={() => signOut()}><LogOut size={17} aria-hidden /><span className="grow cut">Sign out of {several ? me.username : 'Tomex'}</span></button>
    {several && <button type="button" onClick={() => signOut(true)}><LogOut size={17} aria-hidden />Sign out of all accounts</button>}
  </>;
}
