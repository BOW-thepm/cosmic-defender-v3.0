import { z } from 'zod';
import { config } from '../config.ts';
import type { Viewer } from '../context.ts';
import { addressOf } from '../lib/address.ts';
import { AppError, notFound } from '../lib/errors.ts';
import { cleanHtml } from '../lib/html.ts';
import * as accounts from '../services/accounts.ts';
import * as mail from '../services/mail.ts';
import { clientOf, closeSession, holder, id, optionalEmail, parse, viewer, type Routes } from './http.ts';

export const ACCENTS = ['tomex', 'sea', 'brick', 'plum'] as const;

/** v: whose name, mail and settings. o: who signs in. They differ only in a personal Tomex. */
function profile(v: Viewer, o: Viewer, backupCodesLeft: number) {
  return {
    id: v.id, firstName: v.first_name, lastName: v.last_name, key: accounts.accountKey(v.id), username: o.username, address: addressOf(v.username),
    hasPhoto: Boolean(v.photo_key), photoVersion: v.photo_key?.slice(0, 8) ?? null,
    signatureHtml: v.signature_html, prefs: v.prefs, createdAt: v.created_at,
    recoveryEmail: o.recovery_email, recoveryEmailVerified: Boolean(o.recovery_email_verified_at),
    twoStep: Boolean(o.totp_enabled_at), twoStepOffAt: o.totp_enabled_at ? o.two_step_off_at : null, backupCodesLeft,
    sendingPausedUntil: v.sending_paused_until > new Date() ? v.sending_paused_until : null,
    storage: { used: Number(v.storage_used), limit: Number(v.storage_bytes) },
    limits: { labels: v.max_labels, rules: v.max_rules },
    mailbox: v.mailbox_status ? { status: v.mailbox_status, problem: v.mailbox_problem, importing: v.importing, syncedAt: v.synced_at } : null,
  };
}

function imageType(data: Buffer): string | null {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

export const accountRoutes: Routes = (app, ctx) => {
  app.get('/api/me', async (req) => {
    const o = await holder(ctx, req);
    const v = config.personal ? await viewer(ctx, req).catch((err) => { if (err.code === 'no_mailbox') return o; throw err; }) : o;
    const [codes] = await ctx.db.query('select count(*)::int as n from backup_codes where user_id = $1', [o.id]);
    if (v !== o) await ctx.db.query(`update mailboxes set opened_at = now(), next_sync_at = case when status = 'ok' then least(next_sync_at, now()) else next_sync_at end where user_id = $1`, [v.id]);
    return profile(v, o, codes!.n);
  });

  app.patch('/api/account/profile', async (req) => {
    const v = await viewer(ctx, req);
    const name = z.string().trim().min(1, 'Enter a name.').max(60).refine((s) => !/[<>"\r\n]/.test(s), 'Remove symbols from your name.');
    const b = parse(z.object({ firstName: name, lastName: z.string().trim().max(60).refine((s) => !/[<>"\r\n]/.test(s), 'Remove symbols from your name.'), signatureHtml: z.string().max(10_000) }), req.body);
    await ctx.db.query('update users set first_name = $2, last_name = $3, signature_html = $4 where id = $1', [v.id, b.firstName, b.lastName, cleanHtml(b.signatureHtml)]);
    return {};
  });

  app.patch('/api/account/prefs', async (req) => {
    const v = await viewer(ctx, req);
    const b = parse(z.object({ theme: z.enum(['system', 'light', 'dark']), accent: z.enum(ACCENTS), loadImages: z.boolean() }).partial(), req.body);
    await ctx.db.query('update users set prefs = prefs || $2::jsonb where id = $1', [v.id, JSON.stringify(b)]);
    return {};
  });

  /** The web app never deletes from storage. The mail host's clean-up does, once nothing points at the file. */
  const discard = (key: string) => ctx.db.query('insert into blob_garbage (storage_key) values ($1) on conflict do nothing', [key]);
  app.get('/api/account/photo', async (req, reply) => {
    const v = await viewer(ctx, req);
    if (!v.photo_key) throw notFound('That photo');
    const data = await ctx.blobs.get(v.photo_key);
    if (imageType(data) !== v.photo_type) throw notFound('That photo'); // storage no longer holds the picture that was accepted
    return reply.type(v.photo_type).header('cache-control', 'private, no-store').send(data);
  });
  app.put('/api/account/photo', async (req) => {
    const v = await viewer(ctx, req);
    const file = await req.file({ limits: { fileSize: 3 * 1024 * 1024 } });
    if (!file) throw new AppError(400, 'invalid', 'Choose a photo to upload.');
    const data = await file.toBuffer().catch(() => { throw new AppError(413, 'too_large', 'Choose a photo under 3 MB.'); });
    const type = imageType(data);
    if (!type) throw new AppError(415, 'invalid', 'Choose a PNG, JPEG or WebP image.');
    const key = await ctx.blobs.put('blob', data);
    await ctx.db.query('update users set photo_key = $2, photo_type = $3 where id = $1', [v.id, key, type]);
    if (v.photo_key) await discard(v.photo_key);
    return {};
  });
  app.delete('/api/account/photo', async (req) => {
    const v = await viewer(ctx, req);
    await ctx.db.query('update users set photo_key = null, photo_type = null where id = $1', [v.id]);
    if (v.photo_key) await discard(v.photo_key);
    return {};
  });

  app.post('/api/account/password', async (req) => {
    const v = await holder(ctx, req);
    const b = parse(z.object({ currentPassword: z.string().max(200), password: z.string().max(200) }), req.body);
    await accounts.requirePassword(ctx, v, b.currentPassword);
    accounts.checkPassword(b.password, v.username);
    await accounts.setPassword(ctx, v.id, b.password, clientOf(req), 'password_changed', { keepSession: v.session_id });
    return {};
  });
  const confirm = z.object({ currentPassword: z.string().max(200) });
  app.put('/api/account/recovery', async (req) => {
    const v = await holder(ctx, req);
    if (config.personal) throw new AppError(404, 'not_available', 'Tomex uses your recovery key only for now.');
    const b = parse(confirm.extend({ recoveryEmail: optionalEmail }), req.body);
    await accounts.requirePassword(ctx, v, b.currentPassword);
    await accounts.updateRecovery(ctx, v, b.recoveryEmail || null, clientOf(req));
    return {};
  });
  app.post('/api/account/recovery-key', async (req) => {
    const v = await holder(ctx, req);
    await accounts.requirePassword(ctx, v, parse(confirm, req.body).currentPassword);
    return { recoveryKey: await accounts.rotateRecoveryKey(ctx, v, clientOf(req)) };
  });
  app.post('/api/account/two-step/begin', async (req) => {
    const v = await holder(ctx, req);
    await accounts.requirePassword(ctx, v, parse(confirm, req.body).currentPassword);
    return accounts.beginTotp(ctx, v);
  });
  app.post('/api/account/two-step/enable', async (req) => {
    const v = await holder(ctx, req);
    return { backupCodes: await accounts.enableTotp(ctx, v, parse(z.object({ code: z.string().max(12) }), req.body).code, clientOf(req)) };
  });
  const withCode = confirm.extend({ code: z.string().min(6, 'Enter a code from your app, or a backup code.').max(30) });
  app.post('/api/account/two-step/disable', async (req) => {
    const v = await holder(ctx, req);
    const b = parse(withCode, req.body);
    await accounts.requirePassword(ctx, v, b.currentPassword);
    await accounts.disableTotp(ctx, v, clientOf(req), b.code);
    return {};
  });
  app.post('/api/account/two-step/codes', async (req) => {
    const v = await holder(ctx, req);
    const b = parse(withCode, req.body);
    await accounts.requirePassword(ctx, v, b.currentPassword);
    return { backupCodes: await accounts.replaceBackupCodes(ctx, v, b.code, clientOf(req)) };
  });
  app.post('/api/account/two-step/keep', async (req) => { await accounts.keepTwoStep(ctx, await holder(ctx, req), clientOf(req)); return {}; });

  app.get('/api/account/sessions', async (req) => {
    const v = await holder(ctx, req);
    const rows = await ctx.db.query('select id, user_agent, ip, created_at, last_seen_at from sessions where user_id = $1 and expires_at > now() order by last_seen_at desc', [v.id]);
    return rows.map((s) => ({ id: s.id, device: accounts.describeDevice(s.user_agent), ip: s.ip, createdAt: s.created_at, lastSeenAt: s.last_seen_at, current: s.id === v.session_id }));
  });
  app.delete('/api/account/sessions/:id', async (req) => {
    const v = await holder(ctx, req);
    await ctx.db.query('delete from sessions where id = $1 and user_id = $2', [parse(id, req.params).id, v.id]);
    return {};
  });
  app.delete('/api/account/sessions', async (req) => {
    const v = await holder(ctx, req);
    await ctx.db.query('delete from sessions where user_id = $1 and id <> $2', [v.id, v.session_id]);
    return {};
  });
  app.get('/api/account/activity', async (req) => {
    const v = await holder(ctx, req);
    const rows = await ctx.db.query('select id, kind, detail, ip, user_agent, created_at from security_events where user_id = $1 order by id desc limit 50', [v.id]);
    return rows.map((e) => ({ id: e.id, kind: e.kind, detail: e.detail, ip: e.ip, device: accounts.describeDevice(e.user_agent), at: e.created_at }));
  });

  app.get('/api/account/storage', async (req) => mail.storageBreakdown(ctx, await viewer(ctx, req)));
  app.post('/api/account/close', async (req, reply) => {
    if (config.personal) throw new AppError(404, 'not_available', 'An account can’t be closed here yet.');
    const v = await holder(ctx, req);
    await accounts.requirePassword(ctx, v, parse(confirm, req.body).currentPassword);
    await accounts.closeAccount(ctx, v, clientOf(req));
    await closeSession(ctx, req, reply);
    return { days: accounts.CLOSE_DAYS };
  });
};
