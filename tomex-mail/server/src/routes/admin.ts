import { z } from 'zod';
import { config } from '../config.ts';
import type { Viewer } from '../context.ts';
import type { Queryable } from '../db/index.ts';
import { addressOf } from '../lib/address.ts';
import { AppError, notFound } from '../lib/errors.ts';
import { describeDevice } from '../services/accounts.ts';
import { checkDns, components, expectedRecords } from '../services/infrastructure.ts';
import { mailStatus } from '../services/status.ts';
import { id, parse, staff, type Routes } from './http.ts';

const audit = (q: Queryable, actor: Viewer, action: string, target: string, detail = '') =>
  q.query('insert into audit_log (actor_id, actor_name, action, target, detail) values ($1,$2,$3,$4,$5)', [actor.id, addressOf(actor.username), action, target, detail]);

const PAGE = 50;

/** Staff see accounts and metadata. No route here can return the contents of anyone's mailbox. */
export const adminRoutes: Routes = (app, ctx) => {
  const db = ctx.db;

  app.get('/api/admin/overview', async (req) => {
    await staff(ctx, req, 'users.read');
    const [[users], volume, deliveries, plans, [reports]] = await Promise.all([
      db.query(`select count(*)::int as total, (count(*) filter (where status = 'suspended'))::int as suspended,
                  (count(*) filter (where last_login_at > now() - interval '7 days'))::int as active,
                  (count(*) filter (where created_at > now() - interval '7 days'))::int as joined, coalesce(sum(storage_used), 0)::bigint as storage from users`),
      db.query(`select to_char(d, 'YYYY-MM-DD') as day, (select count(*)::int from deliveries x where x.created_at >= d and x.created_at < d + interval '1 day' and x.message_id is not null) as sent
                from generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') d order by d`),
      db.query(`select status, count(*)::int as n from deliveries where created_at > now() - interval '14 days' group by status`),
      db.query('select p.name, count(u.id)::int as n, (count(u.premium_interest_at))::int as interested from plans p left join users u on u.plan_id = p.id group by p.id order by p.storage_bytes'),
      db.query(`select count(*)::int as open from abuse_reports where status = 'open'`),
    ]);
    return { users: { ...users, storage: Number(users!.storage) }, volume, deliveries, plans, openReports: reports!.open };
  });

  app.get('/api/admin/users', async (req) => {
    await staff(ctx, req, 'users.read');
    const p = parse(z.object({ q: z.string().max(100).default(''), status: z.enum(['active', 'suspended', 'closing']).optional(), sort: z.enum(['newest', 'storage']).default('newest'), page: z.coerce.number().int().min(0).max(100000).default(0) }), req.query);
    const text = p.q.trim().toLowerCase().replace(`@${config.mailDomain}`, '').replace(/[\\%_]/g, '\\$&');
    const rows = await db.query(
      `select id, username, first_name, last_name, status, role, plan_id, storage_used, created_at, last_login_at, (count(*) over ())::int as total from users
       where (username ilike $1 or first_name || ' ' || last_name ilike $1) and ($2::text is null or status = $2)
       order by ${p.sort === 'storage' ? 'storage_used desc' : 'created_at desc'}, id limit ${PAGE} offset $3`, [`%${text}%`, p.status ?? null, p.page * PAGE]);
    return {
      total: rows[0]?.total ?? 0, pageSize: PAGE,
      users: rows.map((u) => ({ id: u.id, name: `${u.first_name} ${u.last_name}`, address: addressOf(u.username), status: u.status, role: u.role, plan: u.plan_id, storage: Number(u.storage_used), createdAt: u.created_at, lastLoginAt: u.last_login_at })),
    };
  });

  app.get('/api/admin/users/:id', async (req) => {
    await staff(ctx, req, 'users.read');
    const target = parse(id, req.params).id;
    const [u] = await db.query('select u.*, p.storage_bytes, p.name as plan_name from users u join plans p on p.id = u.plan_id where u.id = $1', [target]);
    if (!u) throw notFound('That account');
    const [events, [sent], [reports], [sessions]] = await Promise.all([
      db.query('select id, kind, ip, user_agent, created_at from security_events where user_id = $1 order by id desc limit 15', [target]),
      db.query(`select count(*)::int as total, (count(*) filter (where status = 'bounced'))::int as bounced from deliveries where user_id = $1 and message_id is not null and created_at > now() - interval '7 days'`, [target]),
      db.query('select count(*)::int as n from abuse_reports where sender = $1', [addressOf(u.username)]),
      db.query('select count(*)::int as n from sessions where user_id = $1 and expires_at > now()', [target]),
    ]);
    return {
      id: u.id, name: `${u.first_name} ${u.last_name}`, address: addressOf(u.username), status: u.status, statusReason: u.status_reason, role: u.role, plan: u.plan_id, planName: u.plan_name,
      storage: { used: Number(u.storage_used), limit: Number(u.storage_bytes) }, twoStep: Boolean(u.totp_enabled_at), recoveryEmailVerified: Boolean(u.recovery_email_verified_at),
      createdAt: u.created_at, lastLoginAt: u.last_login_at, sentWeek: sent!.total, bouncedWeek: sent!.bounced, reportsAgainst: reports!.n, sessions: sessions!.n,
      events: events.map((e) => ({ id: e.id, kind: e.kind, ip: e.ip, device: describeDevice(e.user_agent), at: e.created_at })),
    };
  });

  /** Loads the account being changed, refusing changes to yourself and, unless you're an owner, to other staff. */
  async function targetOf(q: Queryable, actor: Viewer, target: string) {
    const [u] = await q.query('select id, username, role, status from users where id = $1 for update', [target]);
    if (!u) throw notFound('That account');
    if (u.id === actor.id) throw new AppError(409, 'self', "You can't change your own account here.");
    if (u.role !== 'member' && actor.role !== 'owner') throw new AppError(403, 'forbidden', 'Only an owner can change staff accounts.');
    return u;
  }

  app.post('/api/admin/users/:id/suspend', async (req) => {
    const actor = await staff(ctx, req, 'users.suspend');
    const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'Give a reason. It is kept in the audit log.').max(300) }), req.body);
    await db.tx(async (q) => {
      const u = await targetOf(q, actor, parse(id, req.params).id);
      await q.query(`update users set status = 'suspended', status_reason = $2 where id = $1`, [u.id, reason]);
      await q.query('delete from sessions where user_id = $1', [u.id]);
      await audit(q, actor, 'Suspended account', addressOf(u.username), reason);
    });
    return {};
  });
  app.post('/api/admin/users/:id/restore', async (req) => {
    const actor = await staff(ctx, req, 'users.suspend');
    await db.tx(async (q) => {
      const u = await targetOf(q, actor, parse(id, req.params).id);
      if (u.status !== 'suspended') throw new AppError(409, 'not_suspended', "This account isn't suspended.");
      await q.query(`update users set status = 'active', status_reason = null where id = $1`, [u.id]);
      await audit(q, actor, 'Restored account', addressOf(u.username));
    });
    return {};
  });
  app.post('/api/admin/users/:id/plan', async (req) => {
    const actor = await staff(ctx, req, 'users.plan');
    const { plan } = parse(z.object({ plan: z.enum(['free', 'premium']) }), req.body);
    await db.tx(async (q) => {
      const [u] = await q.query('update users set plan_id = $2 where id = $1 returning username', [parse(id, req.params).id, plan]);
      if (!u) throw notFound('That account');
      await audit(q, actor, 'Changed plan', addressOf(u.username), `Set to ${plan}, no payment taken`);
    });
    return {};
  });
  app.post('/api/admin/users/:id/role', async (req) => {
    const actor = await staff(ctx, req, 'users.role');
    const { role } = parse(z.object({ role: z.enum(['member', 'support', 'operator', 'owner']) }), req.body);
    await db.tx(async (q) => {
      const u = await targetOf(q, actor, parse(id, req.params).id);
      await q.query('update users set role = $2 where id = $1', [u.id, role]);
      await audit(q, actor, 'Changed role', addressOf(u.username), `${u.role} to ${role}`);
    });
    return {};
  });

  app.get('/api/admin/delivery', async (req) => {
    await staff(ctx, req, 'delivery.read');
    const { status } = parse(z.object({ status: z.enum(['queued', 'held', 'deferred', 'delivered', 'accepted', 'bounced']).optional() }), req.query);
    const [outgoing, incoming, [totals], mail, [queues], quarantine] = await Promise.all([
      db.query(`select d.id, u.username, d.recipient, d.route, d.status, d.attempts, d.detail, d.updated_at from deliveries d left join users u on u.id = d.user_id
                where $1::text is null or d.status = $1 order by d.updated_at desc limit 100`, [status ?? null]),
      db.query('select id, sender, recipient, outcome, detail, created_at from inbound_log order by id desc limit 50'),
      db.query(`select (count(*) filter (where status in ('queued','deferred')))::int as waiting, (count(*) filter (where status = 'held'))::int as held from deliveries`),
      mailStatus(db),
      db.query(`select (select count(*)::int from inbound_queue where status = 'queued') as "inboundWaiting", (select count(*)::int from inbound_queue where status = 'failed') as "inboundFailed",
                       (select count(*)::int from attachments where scan_status in ('pending','failed')) as "filesWaiting"`),
      db.query('select x.*, u.username from quarantine x left join users u on u.id = x.user_id order by x.created_at desc limit 50'),
    ]);
    return {
      outboundOn: mail.outbound, inboundOn: mail.inbound, worker: mail.worker, smtp: mail.smtp, lastSeen: mail.lastSeen ? new Date(mail.lastSeen * 1000) : null, ...totals, ...queues,
      quarantine: quarantine.map((x) => ({ id: x.id, signature: x.signature, size: x.size_bytes, direction: x.direction, account: x.username ? addressOf(x.username) : null, at: x.created_at })),
      outgoing: outgoing.map((d) => ({ id: d.id, sender: d.username ? addressOf(d.username) : 'Closed account', recipient: d.recipient, route: d.route, status: d.status, attempts: d.attempts, detail: d.detail, at: d.updated_at })),
      incoming: incoming.map((d) => ({ id: d.id, sender: d.sender, recipient: d.recipient, outcome: d.outcome, detail: d.detail, at: d.created_at })),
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
      `select r.*, u.username as reporter, (select s.id from users s where s.username || '@' || $2 = r.sender) as sender_id,
              (select count(*)::int from abuse_reports o where o.sender = r.sender) as sender_reports
       from abuse_reports r left join users u on u.id = r.reporter_id where r.status = $1 order by r.created_at desc limit 100`, [status, config.mailDomain]);
    return rows.map((r) => ({ id: r.id, sender: r.sender, senderId: r.sender_id, senderReports: r.sender_reports, subject: r.subject, reason: r.reason, note: r.note, excerpt: r.excerpt, reporter: r.reporter ? addressOf(r.reporter) : 'Closed account', createdAt: r.created_at, status: r.status }));
  });
  app.post('/api/admin/reports/:id', async (req) => {
    const actor = await staff(ctx, req, 'reports.manage');
    const { status } = parse(z.object({ status: z.enum(['open', 'actioned', 'dismissed']) }), req.body);
    await db.tx(async (q) => {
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
    const b = parse(z.object({ registration_open: z.boolean(), new_account_daily_limit: z.number().int().min(1).max(10000), spam_threshold: z.number().min(1).max(20) }), req.body);
    await db.tx(async (q) => {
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
    await db.tx(async (q) => {
      await q.query('update plans set storage_bytes = $2, daily_send_limit = $3, max_labels = $4, max_rules = $5 where id = $1', [plan, b.storage_bytes, b.daily_send_limit, b.max_labels, b.max_rules]);
      await audit(q, actor, 'Changed plan limits', plan, JSON.stringify(b));
    });
    return {};
  });
  app.get('/api/admin/audit', async (req) => {
    await staff(ctx, req, 'audit.read');
    const rows = await db.query('select id, actor_name, action, target, detail, created_at from audit_log order by id desc limit 200');
    return rows.map((r) => ({ id: r.id, actor: r.actor_name, action: r.action, target: r.target, detail: r.detail, at: r.created_at }));
  });
};
