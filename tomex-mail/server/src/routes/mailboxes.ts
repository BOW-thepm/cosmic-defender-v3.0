import { z } from 'zod';
import { addressOf } from '../lib/address.ts';
import { fault } from '../lib/log.ts';
import { limit, within } from '../lib/ratelimit.ts';
import { accountKey } from '../services/accounts.ts';
import * as boxes from '../services/mailboxes.ts';
import { sendDue } from '../services/outgoing.ts';
import { syncDue, syncMailbox } from '../services/sync.ts';
import { sweepPersonal } from '../worker.ts';
import { clientOf, holder, id, parse, viewer, type Routes } from './http.ts';

/** Only where mailboxes are at a provider. Nothing here takes or returns one of the provider's passwords. */
export const mailboxRoutes: Routes = (app, ctx) => {
  app.get('/api/mailboxes', async (req) => { const o = await holder(ctx, req); return (await boxes.mailboxesOf(ctx.db, o.id)).map((b) => ({
    id: b.user_id, primary: b.address === addressOf(o.username), key: accountKey(b.user_id), address: b.address, firstName: b.first_name, lastName: b.last_name, status: b.status, problem: b.problem, importing: b.importing, syncedAt: b.synced_at,
  })); });
  app.get('/api/mailboxes/removed', async (req) => boxes.removedAddresses(ctx.db, (await holder(ctx, req)).id));
  app.post('/api/mailboxes', async (req) => {
    const owner = await holder(ctx, req);
    return boxes.addMailbox(ctx, owner, parse(z.object({ username: z.string().max(100) }), req.body).username, clientOf(req));
  });
  app.post('/api/mailboxes/:id/reconnect', async (req) => {
    const owner = await holder(ctx, req);
    await boxes.reconnect(ctx, owner, parse(id, req.params).id, clientOf(req));
    return {};
  });
  app.delete('/api/mailboxes/:id', async (req) => {
    const owner = await holder(ctx, req);
    await boxes.removeMailbox(ctx, owner, parse(id, req.params).id, parse(z.object({ anyway: z.literal('1').optional() }), req.query).anyway === '1', clientOf(req));
    return {};
  });

  /**
   * An open page asks for this every minute, and after anything it changes. On a machine that is always on the same work
   * also happens by itself; where nothing runs between requests, this is all there is.
   */
  app.post('/api/mail/sync', async (req) => {
    const v = await viewer(ctx, req);
    const { ask } = parse(z.object({ ask: z.boolean().default(false) }), req.body);
    await limit(ctx.db, `sync:${v.id}`, 120, 60, 'Tomex is already checking for mail.');
    await sendDue(ctx); // whichever mailbox it is from: the owner may have switched to another one in the meantime
    const [result] = await Promise.all([syncMailbox(ctx, v.id, ask), ask ? null : syncDue(ctx, 1).catch((err) => fault('imap', err))]);
    if (await within(ctx.db, 'sweep', 1, 600)) await sweepPersonal(ctx).catch((err) => fault('worker', err));
    return result;
  });
};
