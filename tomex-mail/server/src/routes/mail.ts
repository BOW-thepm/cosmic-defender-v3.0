import { Readable } from 'node:stream';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { config } from '../config.ts';
import { AppError } from '../lib/errors.ts';
import { limit } from '../lib/ratelimit.ts';
import * as mail from '../services/mail.ts';
import { downloadMessage, exportPart, exportParts, pieces } from '../services/originals.ts';
import { sha256 } from '../lib/storage.ts';
import { id, parse, viewer, type Routes } from './http.ts';

const people = z.array(z.object({ name: z.string().max(200).transform((s) => s.replace(/[\r\n<>"]/g, '')), address: z.string().trim().max(254) })).max(100, 'Send to 100 people or fewer at a time.');
const flag = z.enum(['0', '1']).optional().transform((v) => v === '1');
const labelBody = z.object({ name: z.string().trim().min(1, 'Name the label.').max(40, 'Use 40 characters or fewer.'), color: z.enum(mail.LABEL_COLORS) });
/** Types a browser may show inline. Anything else is always a download. */
const INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/** A file for the person to keep. Never shown inside the page, and never kept by the browser. */
const asDownload = (reply: FastifyReply, filename: string, type: string) => reply.type(type)
  .header('content-disposition', `attachment; filename*=UTF-8''${encoded(filename)}`).header('content-security-policy', "default-src 'none'; sandbox").header('cache-control', 'private, no-store');
/** Brackets, quotes and stars are legal in a name but not in this header's encoding. */
const encoded = (name: string) => encodeURIComponent(name.replace(/\p{Cs}/gu, '')).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const cleanName = (name: string) => name.replace(/[\r\n\0/\\]/g, '_').slice(0, 200);

export const mailRoutes: Routes = (app, ctx) => {
  app.get('/api/mail/counts', async (req) => mail.counts(ctx, await viewer(ctx, req)));
  app.get('/api/mail/messages', async (req) => {
    const v = await viewer(ctx, req);
    return mail.listMessages(ctx, v, parse(z.object({
      folder: z.enum(mail.FOLDERS).optional(), view: z.enum(['starred', 'important', 'social', 'primary']).optional(), label: z.uuid().optional(),
      q: z.string().max(300).optional(), unread: flag, attachments: flag, cursor: z.string().max(80).optional(),
    }), req.query));
  });
  app.get('/api/mail/messages/:id', async (req) => mail.getMessage(ctx, await viewer(ctx, req), parse(id, req.params).id));
  app.post('/api/mail/act', async (req) => {
    const v = await viewer(ctx, req);
    const b = parse(z.object({ ids: z.array(z.uuid()).min(1).max(500), action: z.enum(mail.ACTIONS), labelId: z.uuid().optional() }), req.body);
    return mail.act(ctx, v, b.ids, b.action, b.labelId);
  });
  app.post('/api/mail/empty', async (req) => mail.emptyFolder(ctx, await viewer(ctx, req), parse(z.object({ folder: z.enum(['trash', 'spam']) }), req.body).folder));

  app.post('/api/mail/drafts', async (req) => {
    const v = await viewer(ctx, req);
    const b = parse(z.object({ mode: z.enum(['new', 'reply', 'reply_all', 'forward']), sourceId: z.uuid().optional(), to: people.optional() }), req.body);
    return mail.createDraft(ctx, v, b.mode, b.sourceId, b.to);
  });
  app.put('/api/mail/drafts/:id', async (req) => {
    const v = await viewer(ctx, req);
    const b = parse(z.object({ to: people, cc: people, bcc: people, subject: z.string().max(998).transform((s) => s.replace(/[\r\n]+/g, ' ')), html: z.string().max(2_000_000, 'This message is too long to send.'), keepQuote: z.boolean().optional() }), req.body);
    await mail.saveDraft(ctx, v, parse(id, req.params).id, b);
    return {};
  });
  app.post('/api/mail/drafts/:id/send', async (req) => {
    const v = await viewer(ctx, req);
    await limit(ctx.db, `send:${v.id}`, 30, 60, 'You are sending very quickly.');
    const { sendAt } = parse(z.object({ sendAt: z.iso.datetime({ offset: true }).optional() }), req.body);
    return mail.sendDraft(ctx, v, parse(id, req.params).id, sendAt ? new Date(sendAt) : undefined);
  });
  app.post('/api/mail/messages/:id/unsend', async (req) => { await mail.unsend(ctx, await viewer(ctx, req), parse(id, req.params).id); return {}; });
  app.post('/api/mail/messages/:id/retry', async (req) => {
    const v = await viewer(ctx, req);
    await limit(ctx.db, `retry:${v.id}`, 20, 3600, 'You have tried again many times in the last hour.');
    return mail.retryDelivery(ctx, v, parse(id, req.params).id);
  });
  app.post('/api/mail/messages/:id/report', async (req) => {
    const v = await viewer(ctx, req);
    const b = parse(z.object({ reason: z.enum(['spam', 'phishing', 'harassment', 'malware', 'other']), note: z.string().max(1000).default(''), shareExcerpt: z.boolean() }), req.body);
    await limit(ctx.db, `report:${v.id}`, 30, 3600);
    await mail.reportMessage(ctx, v, parse(id, req.params).id, b.reason, b.note, b.shareExcerpt);
    return {};
  });

  app.post('/api/mail/drafts/:id/attachments', async (req) => {
    const v = await viewer(ctx, req);
    const draftId = parse(id, req.params).id;
    const file = await req.file({ limits: { fileSize: config.maxAttachmentBytes } });
    if (!file) throw new AppError(400, 'invalid', 'Choose a file to attach.');
    const data = await file.toBuffer().catch(() => { throw new AppError(413, 'too_large', `${file.filename} is over ${config.maxAttachmentBytes / 1024 / 1024} MB. Share a link to it instead.`); });
    const filename = cleanName(file.filename || 'attachment');
    return mail.addAttachment(ctx, v, draftId, { filename, contentType: file.mimetype, data });
  });
  app.post('/api/mail/drafts/:id/uploads', async (req) => {
    const v = await viewer(ctx, req);
    await limit(ctx.db, `upload:${v.id}`, 200, 3600, 'You have attached a lot of files in the last hour.');
    const file = parse(z.object({
      filename: z.string().min(1).max(400).transform(cleanName), size: z.number().int().min(1, 'That file is empty.'),
      contentType: z.string().max(120).regex(/^[\w.+-]+\/[\w.+-]+$/).catch('application/octet-stream'),
    }), req.body);
    return mail.beginUpload(ctx, v, parse(id, req.params).id, file);
  });
  app.post('/api/mail/drafts/:id/attachments/:file/uploaded', async (req) => {
    const v = await viewer(ctx, req);
    const p = parse(id.extend({ file: z.uuid() }), req.params);
    return mail.finishUpload(ctx, v, p.id, p.file);
  });
  app.get('/api/mail/messages/:id/files', async (req) => mail.fileStates(ctx, await viewer(ctx, req), parse(id, req.params).id));
  app.delete('/api/mail/drafts/:id/attachments/:file', async (req) => {
    const v = await viewer(ctx, req);
    const p = parse(id.extend({ file: z.uuid() }), req.params);
    await mail.removeAttachment(ctx, v, p.id, p.file);
    return {};
  });
  app.get('/api/mail/attachments/:id', async (req, reply) => {
    const v = await viewer(ctx, req);
    const q = parse(z.object({ inline: flag, accept: z.literal('unscanned').optional() }), req.query);
    const file = await mail.getAttachment(ctx, v, parse(id, req.params).id, q.inline ? 'picture' : q.accept ? 'accept' : 'ask');
    const inline = INLINE.has(file.contentType) && q.inline;
    const type = inline ? file.contentType : 'application/octet-stream';
    const disposition = `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encoded(file.filename)}`;
    return reply
      .type(type)
      .header('content-disposition', disposition)
      .header('content-security-policy', "default-src 'none'; sandbox")
      // Not kept by the browser, so signing out leaves nothing behind on a shared computer.
      .header('cache-control', 'private, no-store')
      .header('content-length', file.data.length) // a transfer that is cut short fails instead of looking complete
      .header('repr-digest', `sha-256=:${Buffer.from(file.sha256, 'hex').toString('base64')}:`)
      .send(Readable.from(pieces(file.data), { objectMode: false }));
  });

  app.get('/api/mail/messages/:id/original', async (req, reply) => {
    const v = await viewer(ctx, req);
    await limit(ctx.db, `original:${v.id}`, 300, 3600, 'You have downloaded a lot of messages in the last hour.');
    const file = await downloadMessage(ctx, v, parse(id, req.params).id);
    return asDownload(reply, file.filename, 'message/rfc822').header('content-length', file.data.length).header('x-tomex-original', file.exact ? 'as-received' : 'rebuilt')
      .header('repr-digest', `sha-256=:${Buffer.from(sha256(file.data), 'hex').toString('base64')}:`).send(Readable.from(pieces(file.data), { objectMode: false }));
  });
  app.get('/api/mail/export', async (req) => exportParts(ctx, await viewer(ctx, req)));
  app.get('/api/mail/export/part', async (req, reply) => {
    const v = await viewer(ctx, req);
    await limit(ctx.db, `export:${v.id}`, 100, 3600, 'You have downloaded a lot in the last hour.');
    const { from, to } = parse(z.object({ from: z.coerce.number().int().min(1), to: z.coerce.number().int().min(1) }), req.query);
    return asDownload(reply, `tomex-${v.username}-${from}-${to}.mbox`, 'application/mbox').send(Readable.from(exportPart(ctx, v, from, to), { objectMode: false }));
  });

  app.get('/api/mail/contacts', async (req) => mail.contacts(ctx, await viewer(ctx, req), parse(z.object({ q: z.string().min(1).max(100) }), req.query).q));

  app.post('/api/mail/labels', async (req) => { const v = await viewer(ctx, req); const b = parse(labelBody, req.body); return mail.createLabel(ctx, v, b.name, b.color); });
  app.put('/api/mail/labels/:id', async (req) => { const v = await viewer(ctx, req); const b = parse(labelBody, req.body); return mail.updateLabel(ctx, v, parse(id, req.params).id, b.name, b.color); });
  app.delete('/api/mail/labels/:id', async (req) => { await mail.deleteLabel(ctx, await viewer(ctx, req), parse(id, req.params).id); return {}; });
  app.get('/api/mail/rules', async (req) => mail.listRules(ctx, await viewer(ctx, req)));
  app.post('/api/mail/rules', async (req) => {
    const v = await viewer(ctx, req);
    await mail.createRule(ctx, v, parse(z.object({
      field: z.enum(['from', 'to', 'subject', 'body']), contains: z.string().trim().min(1, 'Enter the text to look for.').max(200),
      action: z.enum(['label', 'archive', 'star', 'important', 'read', 'trash']), labelId: z.uuid().optional(),
    }), req.body));
    return {};
  });
  app.delete('/api/mail/rules/:id', async (req) => { await mail.deleteRule(ctx, await viewer(ctx, req), parse(id, req.params).id); return {}; });
};
