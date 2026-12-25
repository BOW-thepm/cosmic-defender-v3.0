import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../config.ts';
import type { Client, Ctx, Role, Viewer } from '../context.ts';
import { isEmail } from '../lib/address.ts';
import { AppError } from '../lib/errors.ts';
import { viewerFor } from '../services/accounts.ts';

export type Routes = (app: FastifyInstance, ctx: Ctx) => void;

export const COOKIE = config.production ? '__Host-tomex' : 'tomex';
export const setSession = (reply: FastifyReply, token: string) =>
  reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: config.production, maxAge: 30 * 86400 });

export const clientOf = (req: FastifyRequest): Client => ({ ip: req.ip, userAgent: String(req.headers['user-agent'] ?? '') });

/** Someone signed in, who may still have to set up two-step sign-in. Only the routes that do that should use this. */
export async function signedIn(ctx: Ctx, req: FastifyRequest): Promise<Viewer> {
  const v = await viewerFor(ctx.db, req.cookies[COOKIE]);
  if (!v) throw new AppError(401, 'signed_out', 'Sign in to continue.');
  return v;
}

/** Someone allowed to use their mailbox. */
export async function viewer(ctx: Ctx, req: FastifyRequest): Promise<Viewer> {
  const v = await signedIn(ctx, req);
  if (config.requireTwoStep && !v.totp_enabled_at) throw new AppError(403, 'two_step_required', 'Set up two-step sign-in to open your mailbox.');
  return v;
}

/** Kept for a public service, and answered as if it didn't exist on a company one. */
export function publicOnly() {
  if (!config.publicService) throw new AppError(404, 'not_found', 'Nothing here.');
}

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  throw new AppError(400, 'invalid', issue.message, issue.path.join('.') || undefined);
}
export const id = z.object({ id: z.uuid('That link is not valid.') });
export const optionalEmail = z.string().trim().toLowerCase().refine((v) => v === '' || isEmail(v), 'Enter a complete email address, like name@example.com.').optional();
export const optionalPhone = z.string().trim().refine((v) => v === '' || /^\+[1-9][\d ()-]{6,20}$/.test(v), 'Start with the country code, like +234 801 234 5678.').optional();

const PERMISSIONS = {
  'users.read': ['support', 'operator', 'owner'],
  'users.suspend': ['support', 'operator', 'owner'],
  'mailboxes.manage': ['operator', 'owner'],
  'mailboxes.handover': ['owner'],
  'users.plan': ['operator', 'owner'],
  'users.role': ['owner'],
  'reports.manage': ['support', 'operator', 'owner'],
  'delivery.read': ['support', 'operator', 'owner'],
  'domain.read': ['operator', 'owner'],
  'settings.manage': ['operator', 'owner'],
  'audit.read': ['operator', 'owner'],
} satisfies Record<string, Role[]>;
export type Permission = keyof typeof PERMISSIONS;
export const may = (role: Role, p: Permission) => (PERMISSIONS[p] as Role[]).includes(role);
export const permissionsOf = (role: Role) => (Object.keys(PERMISSIONS) as Permission[]).filter((p) => may(role, p));

export async function staff(ctx: Ctx, req: FastifyRequest, permission: Permission): Promise<Viewer> {
  const v = await viewer(ctx, req);
  if (!may(v.role, permission)) throw new AppError(403, 'forbidden', "Your account doesn't have access to this.");
  if (config.requireAdmin2fa && !v.totp_enabled_at) throw new AppError(403, 'two_step_required', 'Turn on two-step sign-in for your account to use the control panel.');
  return v;
}
