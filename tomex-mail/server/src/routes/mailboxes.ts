import { z } from 'zod';
import { isEmail } from '../lib/address.ts';
import { fault } from '../lib/log.ts';
import { limit, within } from '../lib/ratelimit.ts';
import { accountKey } from '../services/accounts.ts';
import * as boxes from '../services/mailboxes.ts';
import { sendDue } from '../services/outgoing.ts';
import { syncDue, syncMailbox } from '../services/sync.ts';
import { sweepPersonal } from '../worker.ts';
import { clientOf, holder, id, parse, viewer, type Routes } from './http.ts';

const name = (label: string) => z.string().trim().max(60, `Shorten the ${label} to 60 characters.`).refine((v) => !/[<>"\r\n]/.test(v), `Remove symbols from the ${label}.`);
const appPassword = z.string().trim().min(1, 'Enter the app password.').max(200);

/** Only a personal Tomex has these. Nothing here ever returns an app password. */
export const mailboxRoutes: Routes = (app, ctx) => {
  app.get('/api/mailboxes', async (req) => (await boxes.mailboxesOf(ctx.db, (await holder(ctx, req)).id)).map((b) => ({
    id: b.user_id, key: accountKey(b.user_id), address: b.address, firstName: b.first_name, lastName: b.last_name, status: b.status, problem: b.problem, importing: b.importing, syncedAt: b.synced_at,
  })));
  app.post('/api/mailboxes', async (req) => {
    const owner = await holder(ctx, req);
    const b = parse(z.object({
      address: z.string().trim().toLowerCase().max(254).refine(isEmail, 'Enter the whole address, like name@example.com.'), appPassword,
      firstName: name('first name').min(1, 'Enter a first name.'), lastName: name('last name').default(''),
    }), req.body);
    return boxes.addMailbox(ctx, owner, b, clientOf(req));
  });
  app.post('/api/mailboxes/:id/reconnect', async (req) => {
    const owner = await holder(ctx, req);
    await boxes.reconnect(ctx, owner, parse(id, req.params).id, parse(z.object({ appPassword: appPassword.optional() }), req.body).appPassword, clientOf(req));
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
