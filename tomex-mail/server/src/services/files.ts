/** Files in connected mailboxes. They stay at the provider until someone asks for one, and are looked at every time before they are handed over. */
import type { ImapFlow } from 'imapflow';
import { config } from '../config.ts';
import type { Ctx } from '../context.ts';
import type { Row } from '../db/index.ts';
import { scan } from '../lib/clamav.ts';
import { AppError, notFound } from '../lib/errors.ts';
import { imageType, judgeFile } from '../lib/inspect.ts';
import { fault } from '../lib/log.ts';
import { ProviderError } from '../lib/provider.ts';
import { readChecked, sha256 } from '../lib/storage.ts';
import { withImap } from './mailboxes.ts';

export interface Verdict { status: 'clean' | 'not_scanned' | 'blocked' | 'infected'; note: string }

/** "clean" is only ever said by the virus scanner. Without one the best a file can be is "not_scanned". */
export async function vet(data: Buffer, name: string): Promise<Verdict> {
  const found = judgeFile(data, name);
  if (found?.level === 'danger') return { status: 'blocked', note: found.reason };
  if (config.clamd) {
    const verdict = await scan(data).catch((err) => { fault('scanner', err); throw new AppError(503, 'scanner_away', `${name} can’t be checked for viruses right now, so it stays locked. Try again in a few minutes.`); });
    return verdict.infected ? { status: 'infected', note: verdict.signature } : { status: 'clean', note: '' };
  }
  return found ? { status: 'blocked', note: found.reason } : { status: 'not_scanned', note: '' };
}

export async function collect(client: ImapFlow, uid: number, part: string | undefined, max: number): Promise<Buffer | null> {
  const got = await client.download(String(uid), part, { uid: true, maxBytes: max, decodeText: false });
  if (!got.content) return null;
  const pieces: Buffer[] = [];
  for await (const c of got.content) pieces.push(c as Buffer);
  return Buffer.concat(pieces);
}

const away = (err: unknown): never => {
  if (err instanceof ProviderError) throw new AppError(503, 'provider_away', `${err.message}`);
  throw err;
};
const movedOn = () => new AppError(409, 'moved', 'This message was just moved or changed. Refresh, then try again.');

/** Bytes from the provider: one part of a message, or all of it when no part is named. */
export async function fromProvider(ctx: Ctx, userId: string, messageId: string, part?: string): Promise<Buffer> {
  const [m] = await ctx.db.query(
    `select m.imap_uid, f.path, f.uid_validity from messages m join mailbox_folders f on f.user_id = m.user_id and f.folder = m.imap_folder where m.id = $1 and m.user_id = $2 and m.imap_uid is not null`, [messageId, userId]);
  if (!m) throw movedOn();
  const data = await withImap(ctx, userId, 'files', async (client) => {
    const lock = await client.getMailboxLock(m.path);
    try {
      if (String((client.mailbox as any)?.uidValidity) !== m.uid_validity) return null;
      return await collect(client, Number(m.imap_uid), part, 60_000_000);
    } finally { lock.release(); }
  }).catch(away);
  if (!data) throw movedOn();
  return data;
}

const settle = (ctx: Ctx, id: string, v: Verdict, data: Buffer) => ctx.db.query(
  `update attachments set scan_status = $2, note = $3, sha256 = $4, size_bytes = $5, storage_key = case when $2 = 'infected' then null else storage_key end where id = $1`, [id, v.status, v.note, sha256(data), data.length]);

const refusal = (f: Row, v: { status: string; note: string }) => v.status === 'infected'
  ? new AppError(410, 'infected', `${f.filename} contains a virus, so Tomex won’t open it.`)
  : new AppError(403, 'blocked', `${f.filename} is blocked. ${v.note} If you are certain it is safe, you can still reach it in ${config.personal!.provider}’s own webmail.`);

/** Reads one file and judges it. Throws unless it may be handed over, with the reason. */
async function readAndVet(ctx: Ctx, f: Row): Promise<{ data: Buffer; status: string }> {
  if (f.scan_status === 'blocked' || f.scan_status === 'infected') {
    // A scanner added since may be able to clear what Tomex couldn't look into. Everything else stays blocked.
    if (f.scan_status === 'infected' || !config.clamd) throw refusal(f, { status: f.scan_status, note: f.note });
  }
  const data = f.storage_key ? await readChecked(ctx.blobs, f.storage_key, f.sha256) : await fromProvider(ctx, f.user_id, f.message_id, f.part);
  const hash = sha256(data);
  if (f.scan_status === 'clean' && f.sha256 === hash && !config.clamd) return { data, status: 'clean' };
  const v = await vet(data, f.filename);
  if (v.status !== f.scan_status || hash !== f.sha256 || v.note !== f.note) await settle(ctx, f.id, v, data);
  if (v.status === 'blocked' || v.status === 'infected') throw refusal(f, v);
  return { data, status: v.status };
}

export type Wish = 'picture' | 'accept' | 'ask';

/** accept: the person has been told the file wasn't checked for viruses and wants it. Without that, such a file isn't given out. */
export async function openFile(ctx: Ctx, userId: string, id: string, wish: Wish) {
  const [f] = await ctx.db.query('select * from attachments where id = $1 and user_id = $2', [id, userId]);
  if (!f) throw notFound('That file');
  const unchecked = () => new AppError(428, 'not_scanned', `${f.filename} hasn’t been checked for viruses. Only download it if you trust the sender and were expecting it.`);
  if (wish === 'ask' && f.scan_status === 'not_scanned' && !config.clamd) throw unchecked();
  const { data, status } = await readAndVet(ctx, f);
  if (wish === 'ask' && status === 'not_scanned') throw unchecked();
  const picture = imageType(data);
  if (wish === 'picture' && !picture) throw new AppError(415, 'not_a_picture', `${f.filename} isn’t a picture that Tomex can show.`);
  return { filename: f.filename as string, contentType: wish === 'picture' ? picture! : f.content_type as string, sha256: sha256(data), data };
}

/** Brings a message's files into Tomex, because they are about to be sent or saved again. Throws when one may not be passed on. */
export async function materialise(ctx: Ctx, messageId: string) {
  for (const f of await ctx.db.query('select * from attachments where message_id = $1 and storage_key is null and part is not null', [messageId])) {
    const { data } = await readAndVet(ctx, f);
    const key = await ctx.blobs.put('blob', data);
    await ctx.db.query('update attachments set storage_key = $2, sha256 = $3, size_bytes = $4 where id = $1', [f.id, key, sha256(data), data.length]);
  }
}

/** Copies of a message's files for a draft that forwards it. Files that may not be passed on are left out and named. */
export async function filesToForward(ctx: Ctx, userId: string, messageId: string) {
  const files: Row[] = [], left: string[] = [];
  let room = config.maxMessageBytes;
  for (const f of await ctx.db.query('select * from attachments where message_id = $1 and user_id = $2 order by filename', [messageId, userId])) {
    try {
      const { data, status } = await readAndVet(ctx, f);
      if ((room -= data.length) < 0) { left.push(f.filename); continue; }
      files.push({ ...f, scan_status: status, storage_key: await ctx.blobs.put('blob', data), sha256: sha256(data), size_bytes: data.length });
    } catch (err) {
      if (!(err instanceof AppError) || !['blocked', 'infected'].includes(err.code)) throw err;
      left.push(f.filename);
    }
  }
  return { files, left };
}
