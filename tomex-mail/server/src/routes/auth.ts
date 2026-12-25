import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../config.ts';
import { setting } from '../context.ts';
import { AppError } from '../lib/errors.ts';
import { networkOf } from '../lib/network.ts';
import { limit } from '../lib/ratelimit.ts';
import { mailboxesOf } from '../services/mailboxes.ts';
import { checkInvitation, withInvitation } from '../services/invitations.ts';
import { paused } from '../services/addresses.ts';
import { canMake } from '../lib/hosting.ts';
import * as accounts from '../services/accounts.ts';
import { accountsHere, clientOf, closeAllSessions, closeSession, holder, openSession, optionalEmail, parse, roomForOne, type Routes } from './http.ts';
import { addressOf } from '../lib/address.ts';
import { checkWork, newChallenge } from '../lib/work.ts';
import { mailStatus, sending, type MailStatus } from '../services/status.ts';

const outside = (s: MailStatus) => config.personal ? { outbound: true, inbound: true, mailDelayed: false } : ({ outbound: s.outbound, inbound: s.inbound, mailDelayed: s.worker !== 'up' });

const name = (label: string) => z.string().trim().min(1, `Enter your ${label}.`).max(60, `Shorten your ${label} to 60 characters.`).refine((v) => !/[<>"\r\n]/.test(v), `Remove symbols from your ${label}.`);
const invitation = z.object({ invite: z.string().max(200).default('') });
const password = z.string().max(200, 'Use 200 characters or fewer.');

/** Recovery by email needs an address Tomex can write from by itself. With mailboxes at a provider it has none yet, so the recovery key does that job. */
const publicOnly = () => { if (config.personal) throw new AppError(404, 'not_available', 'This isn’t available here. Use your recovery key.'); };

export const authRoutes: Routes = (app, ctx) => {
  app.get('/api/config', async () => ({
    mailDomain: config.mailDomain, ...outside(await mailStatus(ctx.db)), directUploads: Boolean(ctx.blobs.direct),
    undoSeconds: config.undoSeconds, maxAttachmentBytes: config.maxAttachmentBytes,
    registrationOpen: (!config.personal || canMake()) && await setting<boolean>(ctx.db, 'registration_open'), inviteOnly: config.inviteOnly,
    personal: config.personal ? { virusChecks: Boolean(config.clamd) } : null,
  }));

  /** Only what the account switcher shows. Each account's mail stays behind its own session. */
  app.get('/api/auth/accounts', async (req) => {
    if (!config.personal) return here(req);
    const owner = await holder(ctx, req).catch((err) => { if (err instanceof AppError) return null; throw err; });
    if (!owner) return [];
    const boxes = await mailboxesOf(ctx.db, owner.id);
    return boxes.map((b) => ({ key: accounts.accountKey(b.user_id), address: b.address, firstName: b.first_name, lastName: b.last_name, status: b.status }));
  });
  const here = async (req: FastifyRequest) => (await accountsHere(ctx, req)).map((v) => ({ key: accounts.accountKey(v.id), address: addressOf(v.username), firstName: v.first_name, lastName: v.last_name }));

  app.get('/api/auth/username', async (req) => {
    await limit(ctx.db, `username:${networkOf(req.ip)}`, 120, 60);
    // Which addresses exist is for people who may sign up, or who are adding an address to their account.
    const token = req.headers['x-tomex-invite'];
    if (config.inviteOnly && (typeof token === 'string' || !config.personal)) await checkInvitation(ctx.db, String(token ?? ''));
    else if (config.inviteOnly) await holder(ctx, req);
    return accounts.checkUsername(ctx.db, parse(z.object({ u: z.string().max(100) }), req.query).u);
  });

  app.post('/api/auth/invitation', async (req) => {
    await limit(ctx.db, `invitation:${networkOf(req.ip)}`, 60, 3600);
    await checkInvitation(ctx.db, parse(invitation, req.body).invite);
    return {};
  });
  app.get('/api/auth/challenge', async (req) => {
    await limit(ctx.db, `challenge:${networkOf(req.ip)}`, 300, 3600);
    return newChallenge(ctx.db, networkOf(req.ip));
  });
  app.post('/api/auth/register', async (req, reply) => {
    if (!(await setting<boolean>(ctx.db, 'registration_open'))) throw new AppError(403, 'registration_closed', 'Tomex has paused new accounts for now. Existing accounts work as usual. Please try again later.');
    if (config.personal && !canMake()) throw paused();
    const invited = config.inviteOnly ? parse(invitation, req.body).invite : undefined;
    if (invited !== undefined) { await limit(ctx.db, `invite:${networkOf(req.ip)}`, 20, 3600); await checkInvitation(ctx.db, invited); }
    const body = parse(z.object({
      username: z.string().max(100), password, firstName: name('first name').optional(), lastName: name('last name').optional(), recoveryEmail: optionalEmail,
      work: z.object({ salt: z.string().max(60), bits: z.number().int(), expires: z.number().int(), signature: z.string().max(80), answer: z.number().int().min(0) }, 'Reload the page and try again.'),
    }), req.body);
    if (config.personal) body.recoveryEmail = undefined;
    else await roomForOne(ctx, req);
    await checkWork(ctx.db, body.work);
    // Homes, schools and phone networks share one connection, so these are far above what any of them needs in a day.
    await limit(ctx.db, `register:${networkOf(req.ip)}`, 20, 3600, 'Many accounts were just created from this connection.');
    await limit(ctx.db, `register-day:${networkOf(req.ip)}`, 60, 86_400, 'Many accounts were created from this connection today.');
    const make = () => accounts.register(ctx, { ...body, invite: invited }, clientOf(req));
    const { id, token, ...rest } = invited === undefined ? await make() : await withInvitation(ctx.db, invited, make);
    await limit(ctx.db, 'register-all', 1e9, 3600); // only counted, for the sign-up check and "npm run ops -- status"
    return { ...rest, key: await openSession(ctx, req, reply, { id, token }) };
  });

  const finish = async (req: FastifyRequest, reply: FastifyReply, result: accounts.LoginResult) => result.step === 'code' ? result
    : { step: 'done', reopened: result.reopened, key: await openSession(ctx, req, reply, result) };
  app.post('/api/auth/login', async (req, reply) => {
    const body = parse(z.object({ address: z.string().min(1, 'Enter your address.').max(254), password: password.min(1, 'Enter your password.') }), req.body);
    return finish(req, reply, await accounts.login(ctx, body.address, body.password, clientOf(req)));
  });
  app.post('/api/auth/login/code', async (req, reply) => {
    const body = parse(z.object({ ticket: z.string().max(100), code: z.string().min(6, 'Enter the 6-digit code.').max(30) }), req.body);
    return finish(req, reply, await accounts.loginWithCode(ctx, body.ticket, body.code, clientOf(req)));
  });
  // Lost phone and lost codes. See askTwoStepOff().
  const token = z.object({ token: z.string().min(20, 'That link is incomplete. Open it again from your email.').max(100) });
  app.post('/api/auth/two-step/lost', async (req) => {
    publicOnly();
    const b = parse(z.object({ ticket: z.string().max(100), recoveryKey: z.string().min(1, 'Enter your recovery key.').max(60) }), req.body);
    await accounts.askTwoStepOff(ctx, b.ticket, b.recoveryKey, clientOf(req));
    return { sending: sending(await mailStatus(ctx.db)) };
  });
  app.post('/api/auth/two-step/start', async (req) => { await limit(ctx.db, `verify:${networkOf(req.ip)}`, 30, 3600); return accounts.startTwoStepOff(ctx, parse(token, req.body).token, clientOf(req)); });
  app.post('/api/auth/two-step/cancel', async (req) => { await limit(ctx.db, `verify:${networkOf(req.ip)}`, 30, 3600); await accounts.cancelTwoStepOff(ctx, parse(token, req.body).token, clientOf(req)); return {}; });

  /** Signs out the account this page belongs to. The others on this browser stay as they are. */
  app.post('/api/auth/logout', async (req, reply) => { await closeSession(ctx, req, reply); return {}; });
  app.post('/api/auth/logout-all', async (req, reply) => { await closeAllSessions(ctx, req, reply); return {}; });

  app.post('/api/auth/recover/request', async (req) => {
    publicOnly();
    await accounts.requestReset(ctx, parse(z.object({ address: z.string().min(1, 'Enter your address.').max(254) }), req.body).address, clientOf(req));
    // The same answer whether or not the account exists.
    return { sending: sending(await mailStatus(ctx.db)) };
  });
  app.post('/api/auth/recover/token', async (req) => {
    const body = parse(z.object({ token: z.string().max(100), password }), req.body);
    await limit(ctx.db, `recover-ip:${networkOf(req.ip)}`, 20, 3600);
    return accounts.resetWithToken(ctx, body.token, body.password, clientOf(req));
  });
  app.post('/api/auth/recover/key', async (req) => {
    const body = parse(z.object({ address: z.string().min(1, 'Enter your address.').max(254), recoveryKey: z.string().min(1, 'Enter your recovery key.').max(60), password }), req.body);
    return accounts.resetWithKey(ctx, body.address, body.recoveryKey, body.password, clientOf(req));
  });
  app.post('/api/auth/verify-recovery', async (req) => {
    await limit(ctx.db, `verify:${networkOf(req.ip)}`, 30, 3600);
    await accounts.confirmRecoveryEmail(ctx, parse(z.object({ token: z.string().max(100) }), req.body).token);
    return {};
  });
};
