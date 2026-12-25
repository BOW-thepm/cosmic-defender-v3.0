import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createSecureContext } from 'node:tls';
import type { SMTPServer } from 'smtp-server';
import { config } from '../config.ts';
import { fault } from './log.ts';

export interface Certificate { cert: Buffer; key: Buffer }
/** The certificate as it is on disk now, or nothing when none is set. */
export function certificate(): Certificate | undefined {
  const { tlsCertFile, tlsKeyFile } = config.inbound;
  return tlsCertFile && tlsKeyFile ? { cert: readFileSync(tlsCertFile), key: readFileSync(tlsKeyFile) } : undefined;
}
/** Unix seconds, or null without a readable certificate. */
export function certificateExpires(): number | null {
  try { const c = certificate(); return c ? Math.floor(Date.parse(new X509Certificate(c.cert).validTo) / 1000) : null; } catch { return null; }
}
/** Picks up a renewed certificate. New connections use it at once. A file that can't be read or doesn't fit its key changes nothing. */
export function refreshCertificate(server: SMTPServer, current: Certificate | undefined): Certificate | undefined {
  try {
    const next = certificate();
    if (!next || !current || next.cert.equals(current.cert)) return current;
    createSecureContext(next); // throws when the two don't belong together, as they may not halfway through a renewal
    server.updateSecureContext({ cert: next.cert, key: next.key });
    return next;
  } catch (err) { fault('inbound', err, { note: 'The new certificate was not loaded' }); return current; }
}
