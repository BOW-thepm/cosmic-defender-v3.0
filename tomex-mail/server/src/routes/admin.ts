import { z } from 'zod';
import { config } from '../config.ts';
import type { Viewer } from '../context.ts';
import type { Queryable, Row } from '../db/index.ts';
import { addressOf } from '../lib/address.ts';
import { csv } from '../lib/csv.ts';
import { AppError, notFound } from '../lib/errors.ts';
import { limit } from '../lib/ratelimit.ts';
import { describeDevice, LIMIT_NAMES, requirePassword } from '../services/accounts.ts';
import { checkDns, components, expectedRecords } from '../services/infrastructure.ts';
import * as boxes from '../services/mailboxes.ts';
import { mailStatus } from '../services/status.ts';
import { cleanPattern } from '../services/trusted.ts';
import { id, may, parse, staff, type Permission, type Routes } from './http.ts';

const as = (v: Viewer): boxes.Actor => ({ id: v.id, name: addressOf(v.username) });
const audit = (q: Queryable, actor: Viewer, action: string, target: string, detail = '') => boxes.audit(q, as(actor), action, target, detail);

const STATUSES = ['active', 'suspended', 'deactivated', 'archived', 'closing'] as const;
const line = (label: string, max: number) => z.string().trim().min(3, `Enter ${label}.`).max(max, `Shorten this to ${max} characters.`).refine((v) => !/[<>\r\n]/.test(v), 'Remove line breaks and angle brackets.');
const reason = line('a reason. It is kept in the activity log', 300);
const holder = z.object({
  holderName: line('the holder’s full name', 100), holderContact: z.string().trim().min(1, 'Enter an email address the holder can already open.').max(254),
  purpose: line('what this mailbox is for', 300), displayName: z.string().trim().max(100).refine((v) => !/[<>"\r\n]/.test(v), 'Remove symbols from this name.').optional(),
});
/** Typed again for changes that could open someone's mailbox or hand over Tomex, so an unattended or stolen session isn't enough. */
const confirmed = { currentPassword: z.string().max(200).default('') };
/** Staff need the other side of a message only when something went wrong with it. */
const hidden = (address: string) => (address.includes('@') ? `…${address.slice(address.lastIndexOf('@'))}` : address);

const PAGE = 50;

/** Staff see accounts and metadata. No route here can return the contents of anyone's mailbox. */
export const adminRoutes: Routes = (app, ctx) => {
  const db = ctx.db;

  app.get('/api/admin/overview', async (req) => {
    const actor = await staff(ctx, req, 'users.read');
    const [[m], volume, [inbound], deliveries, [queues], [reports], status] = await Promise.all([
      db.query(`select count(*)::int as total, ${STATUSES.map((s) => `(count(*) filter (where status = '${s}'))::int as ${s}`).join(', ')},
                  (count(*) filter (where setup_pending is not null and status = 'active'))::int as "awaitingSetup",
                  (count(*) filter (where totp_enabled_at is not null and status = 'active'))::int as "twoStep",
                  (count(*) filter (where recovery_email_verified_at is null and status = 'active'))::int as "noRecovery",
                  coalesce(sum(storage_used), 0)::bigint as storage, max(last_received_at) as "lastReceivedAt", max(last_sent_at) as "lastSentAt" from users`),
      db.query(`select to_char(d, 'YYYY-MM-DD') as day,
                  (select count(*)::int from deliveries x where x.created_at >= d and x.created_at < d + interval '1 day' and x.message_id is not null) as sent
                from generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') d order by d`),
      db.query(`select ${['delivered', 'spam', 'rejected', 'deferred'].map((o) => `coalesce(sum(times) filter (where outcome = '${o}'), 0)::int as ${o}`).join(', ')} from inbound_log where last_at > now() - interval '14 days'`),
      db.query(`select status, count(*)::int as n from deliveries where created_at > now() - interval '14 days' group by status`),
      db.query(`select (select count(*)::int from inbound_queue where status = 'queued') as "inboundWaiting", (select count(*)::int from inbound_queue where status = 'failed') as "inboundFailed",
                       (select count(*)::int from attachments where scan_status in ('pending','failed')) as "filesWaiting", (select count(*)::int from quarantine) as quarantined, (select count(distinct storage_key)::int from attachments where scan_status = 'damaged') as damaged,
                       (select count(*)::int from deliveries where status in ('queued','deferred')) as "outgoingWaiting"`),
      db.query(`select count(*)::int as open from abuse_reports where status = 'open'`),
      mailStatus(db),
    ]);
    return {
      mailboxes: { ...m, storage: Number(m!.storage) }, volume, inbound, deliveries, queues, openReports: reports!.open,
      ownership: may(actor.role, 'mailboxes.handover') ? await boxes.ownerReadiness(db) : null,
      health: components(ctx, status).filter((c) => ['Mail host', 'Database', 'File storage', 'Virus scanning', 'Incoming mail from other providers', 'Outgoing mail to other providers'].includes(c.name)),
    };
  });

  const search = z.object({
    q: z.string().max(100).default(''), status: z.enum(STATUSES).optional(), need: z.enum(['setup', 'two_step', 'recovery']).optional(),
    sort: z.enum(['newest', 'storage', 'name']).default('newest'), page: z.coerce.number().int().min(0).max(100000).default(0),
  });
  const NEED = { setup: 'u.setup_pending is not null', two_step: 'u.totp_enabled_at is null', recovery: 'u.recovery_email_verified_at is null' };
  const like = (text: string) => `%${text.trim().toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
  /** Mailboxes with who holds them and how they are doing. Nothing about what is in them. */
  async function listMailboxes(p: z.infer<typeof search>, size: number) {
    const rows = await db.query(
      `select u.id, u.username, u.first_name, u.last_name, u.status, u.setup_pending, u.role, u.plan_id, u.storage_used, u.created_at, u.last_login_at, u.last_received_at, u.last_sent_at,
              u.totp_enabled_at, u.recovery_email_verified_at, a.holder_name, a.purpose, a.assigned_at, (count(*) over ())::int as total,
              (select coalesce(sum(times), 0)::int from inbound_log i where i.mailbox_id = u.id and i.outcome in ('rejected','deferred') and i.last_at > now() - interval '30 days') as refused,
              (select count(*)::int from inbound_log i where i.mailbox_id = u.id and i.outcome = 'spam' and i.created_at > now() - interval '30 days') as spam
       from users u left join mailbox_assignments a on a.mailbox_id = u.id and a.ended_at is null
       where (u.username ilike $1 or u.first_name || ' ' || u.last_name ilike $1 or a.holder_name ilike $1 or a.purpose ilike $1) and ($2::text is null or u.status = $2)
         ${p.need ? `and u.status = 'active' and ${NEED[p.need]}` : ''}
       order by ${{ storage: 'u.storage_used desc', newest: 'u.created_at desc', name: 'u.username' }[p.sort]}, u.id limit ${size} offset $3`, [like(p.q.toLowerCase().replace(`@${config.mailDomain}`, '')), p.status ?? null, p.page * size]);
    return {
      total: (rows[0]?.total ?? 0) as number, pageSize: size,
      users: rows.map((u) => ({
        id: u.id, name: `${u.first_name} ${u.last_name}`.trim(), address: addressOf(u.username), status: u.status, setupPending: u.setup_pending, role: u.role, plan: u.plan_id, storage: Number(u.storage_used),
        holder: u.holder_name, purpose: u.purpose, assignedAt: u.assigned_at, twoStep: Boolean(u.totp_enabled_at), recoveryConfirmed: Boolean(u.recovery_email_verified_at),
        createdAt: u.created_at, lastLoginAt: u.last_login_at, lastReceivedAt: u.last_received_at, lastSentAt: u.last_sent_at, refusedMonth: u.refused, spamMonth: u.spam,
      })),
    };
  }
  app.get('/api/admin/users', async (req) => {
    await staff(ctx, req, 'users.read');
    return listMailboxes(parse(search, req.query), PAGE);
  });
  const MAX_EXPORT = 10_000;
  app.post('/api/admin/users/export', async (req) => {
    const actor = await staff(ctx, req, 'audit.read');
    const { users: list, total } = await listMailboxes({ ...parse(search, req.body), page: 0 }, MAX_EXPORT);
    await audit(db, actor, 'Exported mailbox list', '', `${list.length} of ${total} mailboxes`);
    return { rows: list.length, total, csv: csv([
      ['Address', 'Status', 'Holder', 'Purpose', 'Assigned', 'Role', 'Two-step sign-in', 'Recovery confirmed', 'Storage (bytes)', 'Created', 'Last sign-in', 'Last received', 'Last sent', 'Refused in 30 days', 'Spam in 30 days'],
      ...list.map((u) => [u.address, u.setupPending && u.status === 'active' ? 'active, waiting for setup' : u.status, u.holder, u.purpose, u.assignedAt, u.role, u.twoStep ? 'on' : 'off', u.recoveryConfirmed ? 'yes' : 'no', u.storage, u.createdAt, u.lastLoginAt, u.lastReceivedAt, u.lastSentAt, u.refusedMonth, u.spamMonth]),
    ]) };
  });

  app.post('/api/admin/users', async (req) => {
    const actor = await staff(ctx, req, 'mailboxes.manage');
    await limit(db, `create:${actor.id}`, 60, 3600, 'Many mailboxes were created in the last hour.');
    return boxes.createMailbox(ctx, as(actor), parse(holder.extend({ username: z.string().max(100) }), req.body), (q) => stillAllowed(q, actor, 'mailboxes.manage'));
  });

  app.get('/api/admin/users/:id', async (req) => {
    await staff(ctx, req, 'users.read');
    const target = parse(id, req.params).id;
    const [u] = await db.query(`select u.*, p.storage_bytes, p.name as plan_name, before.id as before_id, before.username as before_name, after.id as after_id, after.username as after_name
       from users u join plans p on p.id = u.plan_id left join users before on before.id = u.previous_mailbox_id left join users after on after.previous_mailbox_id = u.id where u.id = $1 limit 1`, [target]);
    if (!u) throw notFound('That account');
    const [history, [setup], refused, events, [sent], [reports], [sessions]] = await Promise.all([
      db.query('select * from mailbox_assignments where mailbox_id = $1 order by assigned_at desc', [target]),
      db.query(`select d.status, d.detail, d.updated_at from deliveries d where d.user_id = $1 and d.system_mail->>'kind' = 'mailbox_setup' order by d.created_at desc limit 1`, [target]),
      db.query(`select id, sender, outcome, detail, times, last_at from inbound_log where mailbox_id = $1 and outcome in ('rejected','deferred') order by last_at desc limit 10`, [target]),
      db.query('select id, kind, ip, user_agent, created_at from security_events where user_id = $1 order by id desc limit 15', [target]),
      db.query(`select count(*)::int as total, (count(*) filter (where status = 'bounced'))::int as bounced from deliveries where user_id = $1 and message_id is not null and created_at > now() - interval '7 days'`, [target]),
      db.query('select count(*)::int as n from abuse_reports where sender = $1 and created_at >= $2', [addressOf(u.username), u.created_at]), // an earlier holder's reports stay with their archive
      db.query('select count(*)::int as n from sessions where user_id = $1 and expires_at > now()', [target]),
    ]);
    return {
      id: u.id, name: `${u.first_name} ${u.last_name}`.trim(), address: addressOf(u.username), status: u.status, statusReason: u.status_reason, statusChangedAt: u.status_changed_at, role: u.role, plan: u.plan_id,
      planName: config.publicService ? u.plan_name : LIMIT_NAMES[u.plan_id],
      setupPending: u.setup_pending, setupMail: u.setup_pending && setup ? { status: setup.status, detail: setup.detail, at: setup.updated_at } : null,
      history: history.map((a) => ({ id: a.id, holder: a.holder_name, contact: a.holder_contact, purpose: a.purpose, from: a.assigned_at, by: a.assigned_by, to: a.ended_at, endedBy: a.ended_by, reason: a.end_reason })),
      refused: refused.map((x) => ({ id: x.id, sender: x.sender, outcome: x.outcome, detail: x.detail, times: x.times, at: x.last_at })),
      earlier: u.before_id && { id: u.before_id, address: addressOf(u.before_name) }, replacedBy: u.after_id && { id: u.after_id, address: addressOf(u.after_name) },
      lastReceivedAt: u.last_received_at, lastSentAt: u.last_sent_at,
      storage: { used: Number(u.storage_used), limit: Number(u.storage_bytes) }, twoStep: Boolean(u.totp_enabled_at), recoveryEmailVerified: Boolean(u.recovery_email_verified_at),
      createdAt: u.created_at, lastLoginAt: u.last_login_at, sentWeek: sent!.total, bouncedWeek: sent!.bounced, reportsAgainst: reports!.n, sessions: sessions!.n,
      events: events.map((e) => ({ id: e.id, kind: e.kind, ip: e.ip, device: describeDevice(e.user_agent), at: e.created_at })),
    };
  });

  /** Loads the mailbox being changed, refusing changes to your own and, unless you're an owner, to other staff. */
  async function targetOf(q: Queryable, actor: Viewer, target: string): Promise<Row> {
    const u = await boxes.loadForChange(q, target);
    if (u.id === actor.id) throw new AppError(409, 'self', "You can't change your own mailbox here. Ask another administrator.");
    if (u.role !== 'member' && actor.role !== 'owner') throw new AppError(403, 'forbidden', 'Only an owner can change staff accounts.');
    return u;
  }
  /** Checks again, once it is this change's turn, that the administrator still has the session and the role they had when they clicked. */
  async function stillAllowed(q: Queryable, actor: Viewer, permission: Permission) {
    await boxes.lockChanges(q);
    const [now] = await q.query(`select u.role from users u join sessions s on s.user_id = u.id where u.id = $1 and s.id = $2 and u.status = 'active'`, [actor.id, actor.session_id]);
    if (!now || !may(now.role, permission)) throw new AppError(403, 'forbidden', 'Your own access was just changed, so nothing was done. Reload the page.');
    actor.role = now.role;
  }
  const allowed = <T>(actor: Viewer, permission: Permission, work: (q: Queryable) => Promise<T>) => db.tx(async (q) => { await stillAllowed(q, actor, permission); return work(q); });
  const change = <T>(actor: Viewer, permission: Permission, req: { params: unknown }, work: (q: Queryable, u: Row) => Promise<T>) =>
    allowed(actor, permission, async (q) => work(q, await targetOf(q, actor, parse(id, req.params).id)));

  app.post('/api/admin/users/:id/status', async (req) => {
    const b = parse(z.object({ status: z.enum(['active', 'suspended', 'deactivated', 'archived']), reason, currentPassword: z.string().max(200).optional() }), req.body);
    const permission = b.status === 'suspended' ? 'users.suspend' : 'mailboxes.manage';
    const actor = await staff(ctx, req, permission);
    if (b.currentPassword !== undefined) await requirePassword(ctx, actor, b.currentPassword);
    await change(actor, permission, req, (q, u) => {
      if (u.role === 'owner' && b.currentPassword === undefined) throw new AppError(403, 'bad_password', 'Type your own password to change another owner.', 'currentPassword');
      return boxes.changeStatus(q, as(actor), u, b.status, b.reason);
    });
    return {};
  });
  app.post('/api/admin/users/:id/suspend', async (req) => {
    const actor = await staff(ctx, req, 'users.suspend');
    const b = parse(z.object({ reason }), req.body);
    await change(actor, 'users.suspend', req, (q, u) => {
      if (u.role === 'owner') throw new AppError(403, 'bad_password', 'Type your own password to change another owner.', 'currentPassword');
      return boxes.changeStatus(q, as(actor), u, 'suspended', b.reason);
    });
    return {};
  });
  app.post('/api/admin/users/:id/restore', async (req) => {
    const actor = await staff(ctx, req, 'users.suspend');
    await change(actor, 'users.suspend', req, (q, u) => {
      if (u.role === 'owner') throw new AppError(403, 'bad_password', 'Type your own password to change another owner.', 'currentPassword');
      if (u.status !== 'suspended') throw new AppError(409, 'not_suspended', "This mailbox isn't suspended.");
      return boxes.changeStatus(q, as(actor), u, 'active', '');
    });
    return {};
  });
  app.post('/api/admin/users/:id/reassign', async (req) => {
    const actor = await staff(ctx, req, 'mailboxes.handover');
    const b = parse(z.object({
      history: z.enum(['transfer', 'fresh'], 'Choose what happens to the mail already in this mailbox.'), // no default: someone has to decide
      confirmAddress: z.string().max(254).optional(), ...holder.shape, reason, ...confirmed,
    }), req.body);
    await requirePassword(ctx, actor, b.currentPassword);
    return change(actor, 'mailboxes.handover', req, (q, u) => boxes.reassign(q, as(actor), u, b));
  });
  app.post('/api/admin/users/:id/reset-access', async (req) => {
    const actor = await staff(ctx, req, 'mailboxes.handover');
    const b = parse(z.object({ twoStep: z.boolean(), reason, ...confirmed }), req.body);
    await requirePassword(ctx, actor, b.currentPassword);
    await change(actor, 'mailboxes.handover', req, (q, u) => boxes.resetAccess(q, as(actor), u, b));
    return {};
  });
  app.post('/api/admin/users/:id/setup-link', async (req) => {
    const actor = await staff(ctx, req, 'mailboxes.manage');
    await limit(db, `setup-link:${parse(id, req.params).id}`, 5, 3600, 'Several links were just made for this mailbox.');
    return change(actor, 'mailboxes.manage', req, (q, u) => {
      // After a handover the mailbox can hold someone else's old mail, so making a link again needs the same right as the handover.
      if (u.setup_pending !== 'created' && actor.role !== 'owner') throw new AppError(403, 'forbidden', 'Only an owner can send this link again.');
      return boxes.resendSetup(q, as(actor), u);
    });
  });
  app.put('/api/admin/users/:id/purpose', async (req) => {
    const actor = await staff(ctx, req, 'mailboxes.manage');
    const b = parse(z.object({ purpose: line('what this mailbox is for', 300) }), req.body);
    await change(actor, 'mailboxes.manage', req, (q, u) => boxes.updateDetails(q, as(actor), u, b.purpose));
    return {};
  });
  app.post('/api/admin/users/:id/plan', async (req) => {
    const actor = await staff(ctx, req, 'users.plan');
    const { plan } = parse(z.object({ plan: z.enum(['free', 'premium']) }), req.body);
    await change(actor, 'users.plan', req, async (q, u) => {
      await q.query('update users set plan_id = $2 where id = $1', [u.id, plan]);
      await audit(q, actor, config.publicService ? 'Changed plan' : 'Changed limits', addressOf(u.username), config.publicService ? `Set to ${plan}, no payment taken` : `Set to ${LIMIT_NAMES[plan]}`);
    });
    return {};
  });
  app.post('/api/admin/users/:id/role', async (req) => {
    const actor = await staff(ctx, req, 'users.role');
    const { role, currentPassword } = parse(z.object({ role: z.enum(['member', 'support', 'operator', 'owner']), ...confirmed }), req.body);
    await requirePassword(ctx, actor, currentPassword);
    await change(actor, 'users.role', req, (q, u) => boxes.changeRole(q, as(actor), u, role));
    return {};
  });

  app.get('/api/admin/delivery', async (req) => {
    await staff(ctx, req, 'delivery.read');
    const { status, incoming: incomingOnly } = parse(z.object({ status: z.enum(['queued', 'held', 'deferred', 'delivered', 'accepted', 'bounced']).optional(), incoming: z.enum(['delivered', 'spam', 'rejected', 'deferred']).optional() }), req.query);
    const [outgoing, incoming, [totals], mail, [queues], quarantine] = await Promise.all([
      db.query(`select d.id, u.username, d.recipient, d.route, d.status, d.attempts, d.detail, d.updated_at from deliveries d left join users u on u.id = d.user_id
                where $1::text is null or d.status = $1 order by d.updated_at desc limit 100`, [status ?? null]),
      db.query(`select id, sender, recipient, outcome, detail, times, last_at from inbound_log where $1::text is null or outcome = $1 order by last_at desc limit 100`, [incomingOnly ?? null]),
      db.query(`select (count(*) filter (where status in ('queued','deferred')))::int as waiting, (count(*) filter (where status = 'held'))::int as held from deliveries`),
      mailStatus(db),
      db.query(`select (select count(*)::int from inbound_queue where status = 'queued') as "inboundWaiting", (select count(*)::int from inbound_queue where status = 'failed') as "inboundFailed",
                       (select count(*)::int from attachments where scan_status in ('pending','failed')) as "filesWaiting"`),
      db.query('select x.*, u.username from quarantine x left join users u on u.id = x.user_id order by x.created_at desc limit 50'),
    ]);
    return {
      outboundOn: mail.outbound, inboundOn: mail.inbound, worker: mail.worker, smtp: mail.smtp, lastSeen: mail.lastSeen ? new Date(mail.lastSeen * 1000) : null, ...totals, ...queues,
      quarantine: quarantine.map((x) => ({ id: x.id, signature: x.signature, size: x.size_bytes, direction: x.direction, account: x.username ? addressOf(x.username) : null, at: x.created_at })),
      outgoing: outgoing.map((d) => ({ id: d.id, sender: d.username ? addressOf(d.username) : 'Closed account', recipient: ['delivered', 'accepted'].includes(d.status) ? hidden(d.recipient) : d.recipient, route: d.route, status: d.status, attempts: d.attempts, detail: d.detail, at: d.updated_at })),
      incoming: incoming.map((d) => ({ id: d.id, sender: ['rejected', 'deferred'].includes(d.outcome) ? d.sender : hidden(d.sender), recipient: d.recipient, outcome: d.outcome, detail: d.detail, times: d.times, at: d.last_at })),
    };
  });

  app.get('/api/admin/domain', async (req) => {
    await staff(ctx, req, 'domain.read');
    return { domain: config.mailDomain, components: components(ctx, await mailStatus(db)), records: expectedRecords(await mailStatus(db)) };
  });
  app.post('/api/admin/domain/check', async (req) => { await staff(ctx, req, 'domain.read'); return checkDns(await mailStatus(db)); });

  app.get('/api/admin/reports', async (req) => {
    await staff(ctx, req, 'reports.manage');
    const { status } = parse(z.object({ status: z.enum(['open', 'actioned', 'dismissed']).default('open') }), req.query);
    const rows = await db.query(
      `select r.*, u.username as reporter, (select s.id from users s where s.username || '@' || $2 = r.sender and s.created_at <= r.created_at) as sender_id,
              (select count(*)::int from abuse_reports o where o.sender = r.sender) as sender_reports
       from abuse_reports r left join users u on u.id = r.reporter_id where r.status = $1 order by r.created_at desc limit 100`, [status, config.mailDomain]);
    return rows.map((r) => ({ id: r.id, sender: r.sender, senderId: r.sender_id, senderReports: r.sender_reports, subject: r.excerpt === null ? '' : r.subject, reason: r.reason, note: r.note, excerpt: r.excerpt, reporter: r.reporter ? addressOf(r.reporter) : 'Closed account', createdAt: r.created_at, status: r.status }));
  });
  app.post('/api/admin/reports/:id', async (req) => {
    const actor = await staff(ctx, req, 'reports.manage');
    const { status } = parse(z.object({ status: z.enum(['open', 'actioned', 'dismissed']) }), req.body);
    await allowed(actor, 'reports.manage', async (q) => {
      const [r] = await q.query(`update abuse_reports set status = $2, resolved_by = $3, resolved_at = now() where id = $1 returning sender`, [parse(id, req.params).id, status, actor.id]);
      if (!r) throw notFound('That report');
      await audit(q, actor, `Marked report ${status}`, r.sender);
    });
    return {};
  });

  app.get('/api/admin/settings', async (req) => {
    const v = await staff(ctx, req, 'settings.manage');
    return {
      canEdit: v.role === 'owner' || v.role === 'operator',
      settings: Object.fromEntries((await db.query('select key, value from settings')).map((s) => [s.key, s.value])),
      plans: (await db.query('select * from plans order by storage_bytes')).map((p) => ({ ...p, storage_bytes: Number(p.storage_bytes) })),
    };
  });
  app.put('/api/admin/settings', async (req) => {
    const actor = await staff(ctx, req, 'settings.manage');
    const { registration_open, ...rest } = parse(z.object({ registration_open: z.boolean(), new_account_daily_limit: z.number().int().min(1).max(10000), spam_threshold: z.number().min(1).max(20), deactivated_grace_days: z.number().int().min(0).max(365),
      setup_link_hours: z.number().int().min(1, 'Choose between 1 and 72 hours.').max(72, 'Choose between 1 and 72 hours.') }), req.body);
    // Public sign-up also needs PUBLIC_SERVICE, so it can't be opened from here on a company installation.
    const b = config.publicService ? { registration_open, ...rest } : rest;
    await allowed(actor, 'settings.manage', async (q) => {
      for (const [k, v] of Object.entries(b)) await q.query('update settings set value = $2::jsonb where key = $1', [k, JSON.stringify(v)]);
      await audit(q, actor, 'Changed platform settings', '', JSON.stringify(b));
    });
    return {};
  });
  app.put('/api/admin/plans/:plan', async (req) => {
    const actor = await staff(ctx, req, 'settings.manage');
    const { plan } = parse(z.object({ plan: z.enum(['free', 'premium']) }), req.params);
    const n = (max: number) => z.number().int().min(1).max(max);
    const b = parse(z.object({ storage_bytes: n(10 * 1024 ** 4), daily_send_limit: n(100_000), max_labels: n(10_000), max_rules: n(10_000) }), req.body);
    await allowed(actor, 'settings.manage', async (q) => {
      await q.query('update plans set storage_bytes = $2, daily_send_limit = $3, max_labels = $4, max_rules = $5 where id = $1', [plan, b.storage_bytes, b.daily_send_limit, b.max_labels, b.max_rules]);
      await audit(q, actor, 'Changed plan limits', plan, JSON.stringify(b));
    });
    return {};
  });
  app.get('/api/admin/trusted-senders', async (req) => {
    await staff(ctx, req, 'settings.manage');
    return (await db.query('select * from trusted_senders order by pattern')).map((t) => ({ id: t.id, pattern: t.pattern, note: t.note, addedBy: t.added_by, at: t.created_at }));
  });
  app.post('/api/admin/trusted-senders', async (req) => {
    const actor = await staff(ctx, req, 'settings.manage');
    const b = parse(z.object({ pattern: z.string().max(254), note: line('why you trust this sender', 200) }), req.body);
    const pattern = cleanPattern(b.pattern);
    await allowed(actor, 'settings.manage', async (q) => {
      const [added] = await q.query('insert into trusted_senders (pattern, note, added_by) values ($1,$2,$3) on conflict do nothing returning id', [pattern, b.note, addressOf(actor.username)]);
      if (!added) throw new AppError(409, 'duplicate', `${pattern} is already on the list.`, 'pattern');
      await audit(q, actor, 'Trusted a sender', pattern, b.note);
    });
    return {};
  });
  app.delete('/api/admin/trusted-senders/:id', async (req) => {
    const actor = await staff(ctx, req, 'settings.manage');
    await allowed(actor, 'settings.manage', async (q) => {
      const [gone] = await q.query('delete from trusted_senders where id = $1 returning pattern', [parse(id, req.params).id]);
      if (!gone) throw notFound('That sender');
      await audit(q, actor, 'Stopped trusting a sender', gone.pattern);
    });
    return {};
  });

  const day = z.iso.date('Enter a date like 2026-01-31.').optional();
  const auditSearch = z.object({ q: z.string().max(100).default(''), from: day, to: day, page: z.coerce.number().int().min(0).max(100000).default(0) });
  async function searchAudit(p: z.infer<typeof auditSearch>, size: number) {
    const rows = await db.query(
      `select id, actor_name, action, target, detail, created_at, (count(*) over ())::int as total from audit_log
       where (actor_name ilike $1 or action ilike $1 or target ilike $1 or detail ilike $1) and ($2::date is null or created_at >= $2::date) and ($3::date is null or created_at < $3::date + 1)
       order by id desc limit ${size} offset $4`, [like(p.q), p.from ?? null, p.to ?? null, p.page * size]);
    return { total: (rows[0]?.total ?? 0) as number, pageSize: size, entries: rows.map((r) => ({ id: r.id, actor: r.actor_name, action: r.action, target: r.target, detail: r.detail, at: r.created_at })) };
  }
  app.get('/api/admin/audit', async (req) => {
    await staff(ctx, req, 'audit.read');
    return searchAudit(parse(auditSearch, req.query), PAGE);
  });
  app.post('/api/admin/audit/export', async (req) => {
    const actor = await staff(ctx, req, 'audit.read');
    const p = parse(auditSearch, req.body);
    const { entries, total } = await searchAudit({ ...p, page: 0 }, MAX_EXPORT);
    await audit(db, actor, 'Exported activity log', '', `${entries.length} of ${total} entries${p.q ? `, matching "${p.q}"` : ''}${p.from ? `, from ${p.from}` : ''}${p.to ? `, to ${p.to}` : ''}`);
    return { rows: entries.length, total, csv: csv([['Time (UTC)', 'Who', 'Action', 'Target', 'Detail'], ...entries.map((e) => [e.at, e.actor, e.action, e.target, e.detail])]) };
  });
};
