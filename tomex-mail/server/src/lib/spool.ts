import { mkdir, open, unlink, type FileHandle } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { config } from '../config.ts';
import { Budget } from './budget.ts';

/** Small messages never touch the disk. */
const IN_MEMORY = 128 * 1024;
export const spoolRoom = new Budget(config.inbound.spoolBytes);
export class SpoolFull extends Error { constructor() { super('Too much mail is arriving at once'); } }

/**
 * Holds one message while a stranger is still sending it. It waits on disk, so many slow senders can't fill memory,
 * and the total is limited, so they can't fill the disk either. The file has no name once open: a crash leaves nothing behind.
 */
export class Spool {
  size = 0;
  private who: string;
  private room: Budget;
  private chunks: Buffer[] = [];
  private file?: FileHandle;
  private closed = false;
  constructor(who: string, room = spoolRoom) { this.who = who; this.room = room; }

  async write(chunk: Buffer) {
    if (!this.room.tryTake(chunk.length, this.who)) throw new SpoolFull();
    this.size += chunk.length;
    this.chunks.push(chunk);
    if (this.size < IN_MEMORY && !this.file) return;
    if (!this.file) {
      await mkdir(config.inbound.spoolDir, { recursive: true, mode: 0o700 });
      const path = join(config.inbound.spoolDir, randomUUID());
      this.file = await open(path, 'wx+', 0o600);
      await unlink(path);
    }
    const data = Buffer.concat(this.chunks); this.chunks = [];
    for (let at = 0; at < data.length;) at += (await this.file.write(data, at)).bytesWritten;
  }
  async read(): Promise<Buffer> {
    if (!this.file) return Buffer.concat(this.chunks);
    const data = Buffer.allocUnsafe(this.size);
    for (let at = 0; at < this.size;) {
      const { bytesRead } = await this.file.read(data, at, this.size - at, at);
      if (!bytesRead) throw new Error('The waiting message is shorter than what arrived');
      at += bytesRead;
    }
    return data;
  }
  async close() {
    if (this.closed) return;
    this.closed = true; this.chunks = [];
    this.room.give(this.size, this.who);
    await this.file?.close().catch(() => {});
  }
}
