import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../config.ts';
import type { Client, Ctx, Viewer } from '../context.ts';
import { isEmail } from '../lib/address.ts';
import { hashToken } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import { accountKey, viewerFor } from '../services/accounts.ts';
import { mailboxesOf, mailboxFor } from '../services/mailboxes.ts';

export type Routes = (app: FastifyInstance, ctx: Ctx) => void;

/**
 * One browser can hold several accounts, each with a session of its own in a cookie of its own. Every request names the
 * account its page was opened for, and only that account's session is looked at. So no tab can act as another account,
 * whatever happens in the other tabs.
 */
const COOKIE = config.production ? '__Host-tomex-' : 'tomex-';
export const MAX_ACCOUNTS = 10;
const cookie = { path: '/', httpOnly: true, sameSite: 'lax', secure: config.production } as const;
const KEY = /^[0-9a-f]{12}$/;

/** Pages send a header. Pictures can't, so their address carries the same name. It is only a name: the cookie still has to match. */
function named(req: FastifyRequest): string {
  const key = String(req.headers['x-tomex-account'] ?? (req.query as Record<string, unknown> | undefined)?.a ?? '');
  return KEY.test(key) ? key : '';
}

export const clientOf = (req: FastifyRequest): Client => ({ ip: req.ip, userAgent: String(req.headers['user-agent'] ?? '') });

const OWNER = `${COOKIE}owner`;
const signedOut = () => new AppError(401, 'signed_out', 'Sign in to continue.');
/**
 * Whoever holds the password, recovery key and two-step sign-in. In a personal Tomex that is the owner, who has one session for
 * all their mailboxes. Otherwise it is the account the page was opened for.
 */
export async function holder(ctx: Ctx, req: FastifyRequest): Promise<Viewer> {
  if (!config.personal) return viewer(ctx, req);
  const v = await viewerFor(ctx.db, req.cookies[OWNER], null);
  if (!v) throw signedOut();
  return v;
}
/** The one mailbox this request may touch. In a personal Tomex the owner's session opens it, and only if it is theirs. */
export async function viewer(ctx: Ctx, req: FastifyRequest): Promise<Viewer> {
  const key = named(req);
  if (config.personal) {
    const owner = await holder(ctx, req), box = key && await mailboxFor(ctx.db, owner, key);
    if (box) return box;
    if (key === accountKey(owner.id)) throw new AppError(409, 'no_mailbox', 'Add a mailbox first.');
    throw new AppError(404, 'no_such_mailbox', 'This mailbox isn’t connected to Tomex any more.');
  }
  const v = key && await viewerFor(ctx.db, req.cookies[COOKIE + key], key);
  if (!v) throw signedOut();
  return v;
}

const keysHere = (req: FastifyRequest) => Object.keys(req.cookies).filter((n) => n.startsWith(COOKIE)).map((n) => n.slice(COOKIE.length)).filter((k) => KEY.test(k)).slice(0, 2 * MAX_ACCOUNTS);

/** The accounts signed in on this browser, the last used first. The server keeps no record that they belong together. */
export async function accountsHere(ctx: Ctx, req: FastifyRequest): Promise<Viewer[]> {
  const found = await Promise.all(keysHere(req).map((k) => viewerFor(ctx.db, req.cookies[COOKIE + k], k)));
  return found.filter((v) => v !== null).sort((a, b) => b.last_seen_at - a.last_seen_at);
}

const endSession = (ctx: Ctx, token: string | undefined) => token ? ctx.db.query('delete from sessions where token_hash = $1', [hashToken(token)]) : Promise.resolve([]);

export async function roomForOne(ctx: Ctx, req: FastifyRequest) {
  if ((await accountsHere(ctx, req)).length >= MAX_ACCOUNTS) throw new AppError(409, 'too_many_accounts', `This browser already has ${MAX_ACCOUNTS} accounts signed in. Sign out of one first.`);
}
export async function openSession(ctx: Ctx, req: FastifyRequest, reply: FastifyReply, s: { id: string; token: string }) {
  if (config.personal) {
    await endSession(ctx, req.cookies[OWNER]);
    reply.setCookie(OWNER, s.token, { ...cookie, maxAge: 30 * 86400 });
    return accountKey((await mailboxesOf(ctx.db, s.id))[0]?.user_id ?? s.id); // the mailbox opened last, if there is one
  }
  const key = accountKey(s.id), before = req.cookies[COOKIE + key];
  if (!before) await roomForOne(ctx, req).catch(async (err) => { await endSession(ctx, s.token); throw err; });
  await endSession(ctx, before); // signing in again replaces this browser's old session for the account
  reply.setCookie(COOKIE + key, s.token, { ...cookie, maxAge: 30 * 86400 });
  return key;
}
export async function closeSession(ctx: Ctx, req: FastifyRequest, reply: FastifyReply, key = named(req)) {
  if (config.personal) {
    await endSession(ctx, req.cookies[OWNER]);
    reply.clearCookie(OWNER, cookie);
    return;
  }
  if (!key) return;
  await endSession(ctx, req.cookies[COOKIE + key]);
  reply.clearCookie(COOKIE + key, cookie);
}
export async function closeAllSessions(ctx: Ctx, req: FastifyRequest, reply: FastifyReply) {
  if (config.personal) return closeSession(ctx, req, reply);
  for (const key of keysHere(req)) await closeSession(ctx, req, reply, key);
}

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  throw new AppError(400, 'invalid', issue.message, issue.path.join('.') || undefined);
}
export const id = z.object({ id: z.uuid('That link is not valid.') });
export const optionalEmail = z.string().trim().toLowerCase().refine((v) => v === '' || isEmail(v), 'Enter a complete email address, like name@example.com.').optional();
