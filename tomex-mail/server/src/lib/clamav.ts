import { connect } from 'node:net';
import { config } from '../config.ts';

function ask(command: string, data?: Buffer): Promise<string> {
  const { host, port } = config.clamd!;
  return new Promise<string>((ok, fail) => {
    const socket = connect(port, host);
    let out = '';
    socket.setTimeout(60_000, () => socket.destroy(new Error('clamd timed out')));
    socket.on('connect', () => {
      socket.write(`z${command}\0`);
      if (!data) return;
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
    socket.on('end', () => ok(out.replace(/\0/g, '').trim()));
    socket.on('error', fail);
  });
}

/** Scans with clamd. Anything but a plain yes or no throws, so a fault is never mistaken for a pass. */
export async function scan(data: Buffer): Promise<{ infected: false } | { infected: true; signature: string }> {
  const reply = await ask('INSTREAM', data);
  const found = /^stream: (.+) FOUND$/.exec(reply);
  if (found) return { infected: true, signature: found[1]!.slice(0, 200) };
  if (reply === 'stream: OK') return { infected: false };
  throw new Error(`Unexpected clamd reply: ${reply.slice(0, 80)}`);
}

/** Engine and definitions, such as "ClamAV 1.5.5/27863/Wed Dec 23 09:25:37 2026". Throws when it can't be reached. */
export const scannerVersion = () => ask('VERSION');

const BLOCKED = /\.(exe|scr|com|bat|cmd|pif|msi|msp|jar|js|jse|vbs|vbe|wsf|wsh|hta|ps1|cpl|reg|lnk|iso|img|dll|apk)$/i;
/** Executable file types are refused whether or not a scanner is running. */
export const isBlockedFile = (filename: string) => BLOCKED.test(filename.trim().replace(/[. ]+$/, ''));
