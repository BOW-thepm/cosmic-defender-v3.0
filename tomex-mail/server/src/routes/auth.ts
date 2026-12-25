import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../config.ts';
import { setting } from '../context.ts';
import { AppError } from '../lib/errors.ts';
import { networkOf } from '../lib/network.ts';
import { sameSecret } from '../lib/crypto.ts';
import { limit } from '../lib/ratelimit.ts';
import { mailboxesOf, ownerId } from '../services/mailboxes.ts';
import * as accounts from '../services/accounts.ts';
import { accountsHere, clientOf, closeAllSessions, closeSession, holder, openSession, optionalEmail, parse, roomForOne, type Routes } from './http.ts';
import { addressOf } from '../lib/address.ts';
import { checkWork, newChallenge } from '../lib/work.ts';
import { mailStatus, sending, type MailStatus } from '../services/status.ts';

const outside = (s: MailStatus) => config.personal ? { outbound: true, inbound: true, mailDelayed: false } : ({ outbound: s.outbound, inbound: s.inbound, mailDelayed: s.worker !== 'up' });

const name = (label: string) => z.string().trim().min(1, `Enter your ${label}.`).max(60, `Shorten your ${label} to 60 characters.`).refine((v) => !/[<>"\r\n]/.test(v), `Remove symbols from your ${label}.`);
const password = z.string().max(200, 'Use 200 characters or fewer.');

/** Recovery by email needs a service that can write to the owner from outside. A personal Tomex has none, so its recovery key does that job. */
const publicOnly = () => { if (config.personal) throw new AppError(404, 'not_available', 'This isn’t available here. Use your recovery key.'); };

export const authRoutes: Routes = (app, ctx) => {
  app.get('/api/config', async () => ({
    mailDomain: config.mailDomain, ...outside(await mailStatus(ctx.db)), directUploads: Boolean(ctx.blobs.direct),
    undoSeconds: config.undoSeconds, maxAttachmentBytes: config.maxAttachmentBytes,
    registrationOpen: !config.personal && await setting<boolean>(ctx.db, 'registration_open'),
    personal: config.personal ? { provider: config.personal.provider, ready: Boolean(await ownerId(ctx.db)), setupCode: Boolean(config.personal.setupCode), virusChecks: Boolean(config.clamd) } : null,
  }));

  /** Only what the account switcher shows. Each account's mail stays behind its own session. */
  app.get('/api/auth/accounts', async (req) => {
    if (!config.personal) return here(req);
    const owner = await holder(ctx, req).catch((err) => { if (err instanceof AppError) return null; throw err; });
    if (!owner) return [];
    const boxes = await mailboxesOf(ctx.db, owner.id);
    return boxes.length ? boxes.map((b) => ({ key: accounts.accountKey(b.user_id), address: b.address, firstName: b.first_name, lastName: b.last_name, status: b.status }))
      : [{ key: accounts.accountKey(owner.id), address: owner.username, firstName: owner.first_name, lastName: owner.last_name }];
  });
  const here = async (req: FastifyRequest) => (await accountsHere(ctx, req)).map((v) => ({ key: accounts.accountKey(v.id), address: addressOf(v.username), firstName: v.first_name, lastName: v.last_name }));

  app.get('/api/auth/username', async (req) => {
    await limit(ctx.db, `username:${networkOf(req.ip)}`, 120, 60);
    return accounts.checkUsername(ctx.db, parse(z.object({ u: z.string().max(100) }), req.query).u);
  });

  app.get('/api/auth/challenge', async (req) => {
    await limit(ctx.db, `challenge:${networkOf(req.ip)}`, 300, 3600);
    return newChallenge(ctx.db, networkOf(req.ip));
  });
  app.post('/api/auth/register', async (req, reply) => {
    if (config.personal) {
      if (await ownerId(ctx.db)) throw new AppError(403, 'already_set_up', 'This Tomex already has an owner. Sign in instead.');
      const { setupCode } = parse(z.object({ setupCode: z.string().max(200).default('') }), req.body);
      await limit(ctx.db, `setup:${networkOf(req.ip)}`, 10, 3600);
      if (config.personal.setupCode && !sameSecret(setupCode.trim(), config.personal.setupCode)) throw new AppError(403, 'bad_setup_code', 'That isn’t the setup code. It is the SETUP_CODE value you gave Tomex when you installed it.', 'setupCode');
    } else if (!(await setting<boolean>(ctx.db, 'registration_open'))) throw new AppError(403, 'registration_closed', 'Tomex has paused new accounts for now. Existing accounts work as usual. Please try again later.');
    const body = parse(z.object({
      firstName: name('first name'), lastName: name('last name'), username: z.string().max(100), password,
      recoveryEmail: optionalEmail,
      acceptTerms: config.personal ? z.unknown().optional() : z.literal(true, 'Accept the terms and privacy policy to continue.'), // nobody agrees terms with their own installation
      work: z.object({ salt: z.string().max(60), bits: z.number().int(), expires: z.number().int(), signature: z.string().max(80), answer: z.number().int().min(0) }, 'Reload the page and try again.'),
    }), req.body);
    if (!config.personal) await roomForOne(ctx, req);
    else body.recoveryEmail = undefined;
    await checkWork(ctx.db, body.work);
    // Homes, schools and phone networks share one connection, so these are far above what any of them needs in a day.
    await limit(ctx.db, `register:${networkOf(req.ip)}`, 20, 3600, 'Many accounts were just created from this connection.');
    await limit(ctx.db, `register-day:${networkOf(req.ip)}`, 60, 86_400, 'Many accounts were created from this connection today.');
    const { id, token, ...rest } = await accounts.register(ctx, body, clientOf(req));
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
