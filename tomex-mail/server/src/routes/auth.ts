import { z } from 'zod';
import { config } from '../config.ts';
import { setting } from '../context.ts';
import { AppError } from '../lib/errors.ts';
import { limit } from '../lib/ratelimit.ts';
import * as accounts from '../services/accounts.ts';
import { completeSetup, setupInfo } from '../services/mailboxes.ts';
import { clientOf, COOKIE, optionalEmail, optionalPhone, parse, publicOnly, setSession, type Routes } from './http.ts';
import { hashToken } from '../lib/crypto.ts';
import { mailStatus, sending, type MailStatus } from '../services/status.ts';

const outside = (s: MailStatus) => ({ outbound: s.outbound, inbound: s.inbound, mailDelayed: s.worker !== 'up' });

const name = (label: string) => z.string().trim().min(1, `Enter your ${label}.`).max(60, `Shorten your ${label} to 60 characters.`).refine((v) => !/[<>"\r\n]/.test(v), `Remove symbols from your ${label}.`);
const password = z.string().max(200, 'Use 200 characters or fewer.');

export const authRoutes: Routes = (app, ctx) => {
  app.get('/api/config', async () => ({
    mailDomain: config.mailDomain, ...outside(await mailStatus(ctx.db)), directUploads: Boolean(ctx.blobs.direct),
    undoSeconds: config.undoSeconds, maxAttachmentBytes: config.maxAttachmentBytes,
    publicService: config.publicService, requireTwoStep: config.requireTwoStep,
    plans: config.publicService ? (await ctx.db.query('select * from plans order by storage_bytes')).map((p) => ({ ...p, storage_bytes: Number(p.storage_bytes) })) : [],
  }));

  app.get('/api/auth/username', async (req) => {
    publicOnly();
    await limit(ctx.db, `username:${req.ip}`, 120, 60);
    return accounts.checkUsername(ctx.db, parse(z.object({ u: z.string().max(100) }), req.query).u);
  });

  app.post('/api/auth/register', async (req, reply) => {
    if (!config.publicService || !(await setting<boolean>(ctx.db, 'registration_open'))) throw new AppError(403, 'registration_closed', config.publicService ? 'Tomex is not accepting new accounts at the moment.' : 'Mailboxes here are created by an administrator.');
    const body = parse(z.object({
      firstName: name('first name'), lastName: name('last name'), username: z.string().max(100), password,
      recoveryEmail: optionalEmail, recoveryPhone: optionalPhone,
      acceptTerms: z.literal(true, 'Accept the terms and privacy policy to continue.'),
    }), req.body);
    await limit(ctx.db, `register:${req.ip}`, 10, 3600, 'Too many accounts were created from this connection.');
    const { token, ...rest } = await accounts.register(ctx, body, clientOf(req));
    setSession(reply, token);
    return rest;
  });

  const finish = (reply: any, result: accounts.LoginResult) => {
    if (result.step === 'code') return result;
    setSession(reply, result.token);
    return { step: 'done', reopened: result.reopened };
  };
  app.post('/api/auth/login', async (req, reply) => {
    const body = parse(z.object({ address: z.string().min(1, 'Enter your address.').max(254), password: password.min(1, 'Enter your password.') }), req.body);
    return finish(reply, await accounts.login(ctx, body.address, body.password, clientOf(req)));
  });
  app.post('/api/auth/login/code', async (req, reply) => {
    const body = parse(z.object({ ticket: z.string().max(100), code: z.string().min(6, 'Enter the 6-digit code.').max(30) }), req.body);
    return finish(reply, await accounts.loginWithCode(ctx, body.ticket, body.code, clientOf(req)));
  });
  // An administrator's setup link. The token travels in the body, so it stays out of server logs.
  const token = z.string().min(20, 'That link is incomplete. Open it again from your email.').max(100);
  app.post('/api/auth/setup/check', async (req) => {
    await limit(ctx.db, `setup:${req.ip}`, 30, 3600);
    return setupInfo(ctx, parse(z.object({ token }), req.body).token);
  });
  app.post('/api/auth/setup', async (req, reply) => {
    await limit(ctx.db, `setup:${req.ip}`, 30, 3600);
    const body = parse(z.object({ token, password }), req.body);
    const { session, ...rest } = await completeSetup(ctx, body.token, body.password, clientOf(req));
    if (session) setSession(reply, session);
    return { ...rest, signedIn: Boolean(session) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) await ctx.db.query('delete from sessions where token_hash = $1', [hashToken(token)]);
    reply.clearCookie(COOKIE, { path: '/' });
    return {};
  });

  app.post('/api/auth/recover/request', async (req) => {
    await accounts.requestReset(ctx, parse(z.object({ address: z.string().min(1, 'Enter your address.').max(254) }), req.body).address, clientOf(req));
    // The same answer whether or not the account exists.
    return { sending: sending(await mailStatus(ctx.db)) };
  });
  app.post('/api/auth/recover/token', async (req) => {
    const body = parse(z.object({ token: z.string().max(100), password }), req.body);
    await limit(ctx.db, `recover-ip:${req.ip}`, 20, 3600);
    return accounts.resetWithToken(ctx, body.token, body.password, clientOf(req));
  });
  app.post('/api/auth/recover/key', async (req) => {
    const body = parse(z.object({ address: z.string().min(1, 'Enter your address.').max(254), recoveryKey: z.string().min(1, 'Enter your recovery key.').max(60), password }), req.body);
    return accounts.resetWithKey(ctx, body.address, body.recoveryKey, body.password, clientOf(req));
  });
  app.post('/api/auth/verify-recovery', async (req) => {
    await limit(ctx.db, `verify:${req.ip}`, 30, 3600);
    await accounts.confirmRecoveryEmail(ctx, parse(z.object({ token: z.string().max(100) }), req.body).token);
    return {};
  });
};
