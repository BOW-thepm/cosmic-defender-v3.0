import { connect } from 'node:net';
import { config } from '../config.ts';

/**
 * Scans with clamd's INSTREAM command when CLAMD_HOST is set. Without a scanner the result is
 * "not_scanned", which the interface shows, rather than a pass nobody earned.
 */
export async function scan(data: Buffer): Promise<'clean' | 'infected' | 'not_scanned'> {
  const target = config.clamd;
  if (!target) return 'not_scanned';
  const reply = await new Promise<string>((ok, fail) => {
    const socket = connect(target.port, target.host);
    let out = '';
    socket.setTimeout(30_000, () => socket.destroy(new Error('clamd timed out')));
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      for (let i = 0; i < data.length; i += 65536) {
        const chunk = data.subarray(i, i + 65536);
        const size = Buffer.alloc(4);
        size.writeUInt32BE(chunk.length);
        socket.write(size);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
    socket.on('data', (d) => (out += d));
    socket.on('end', () => ok(out));
    socket.on('error', fail);
  });
  if (/\bFOUND\b/.test(reply)) return 'infected';
  if (/\bOK\b/.test(reply)) return 'clean';
  throw new Error(`Unexpected clamd reply: ${reply.slice(0, 80)}`);
}

const BLOCKED = /\.(exe|scr|com|bat|cmd|pif|msi|msp|jar|js|jse|vbs|vbe|wsf|wsh|hta|ps1|cpl|reg|lnk|iso|img|dll|apk)$/i;
/** Executable file types are refused whether or not a scanner is running. */
export const isBlockedFile = (filename: string) => BLOCKED.test(filename.trim().replace(/[. ]+$/, ''));
