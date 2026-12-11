// Relay WebSocket client (docs/PHASE2_1_PLAN.md §6.1–6.2), shared by the desktop and
// the phone controller. One socket = one endpoint (`/v1/offer/<oid>` or
// `/v1/pair/<pairingId>`), authenticated by signing the relay's nonce.
import { relayAuth, PROTOCOL } from './pairingProtocol.js';

export const RELAY_URL = (import.meta.env && import.meta.env.VITE_RELAY_URL) || '';
/** The WebSocket form of a relay URL: https → wss, http → ws (older browsers reject http(s) here). */
export const wsUrl = url => url.replace(/^http(s?):/i, 'ws$1:');
export const relayAvailable = () => !!RELAY_URL && typeof WebSocket !== 'undefined';

const PING_MS = 30000;

export class RelayError extends Error {
  constructor(code, closeCode) { super(code); this.code = code; this.closeCode = closeCode; }
}

export class RelaySocket {
  /**
   * Open and authenticate. Resolves with the socket once the relay says `ready`.
   * @param {string} path  e.g. `/v1/pair/<id>`
   * @param {{identity, scope:string, extra?:object, timeoutMs?:number, url?:string}} o
   */
  static open(path, { identity, scope, extra = {}, timeoutMs = 5000, url = RELAY_URL }) {
    return new Promise((resolve, reject) => {
      if (!url) { reject(new RelayError('unavailable')); return; }
      const s = new RelaySocket(wsUrl(url).replace(/\/$/, '') + path);
      let settled = false;
      const done = (err, v) => { if (settled) return; settled = true; clearTimeout(t); err ? (s.close(), reject(err)) : resolve(v); };
      const t = setTimeout(() => done(new RelayError('timeout')), timeoutMs);
      s.on('challenge', async m => {
        try { s.send({ ...(await relayAuth(identity, scope, m.nonce)), ...extra }); } catch (e) { done(new RelayError('auth-failed')); }
      });
      s.on('ready', m => { s.ready = m; done(null, s); });
      s.on('error', m => done(new RelayError(m.code)));
      s.onClose = ev => done(new RelayError(s.lastError || 'closed', ev && ev.code));
    });
  }

  constructor(url) {
    this.handlers = new Map();
    this.onBinary = null;
    this.onClose = null;
    this.closed = false;
    this.lastError = null;
    this.stats = { sent: 0, sentBin: 0, recv: 0, recvBin: 0 };
    this.ws = new WebSocket(url);
    this.ws.binaryType = 'arraybuffer';
    this.ws.onmessage = ev => this._message(ev.data);
    this.ws.onclose = ev => { this.closed = true; clearInterval(this.pinger); if (this.onClose) this.onClose(ev); };
    this.ws.onerror = () => {};
    this.pinger = setInterval(() => { try { if (this.ws.readyState === 1) this.ws.send('ping'); } catch { /* closing */ } }, PING_MS);
  }

  _message(data) {
    if (typeof data !== 'string') { this.stats.recvBin++; if (this.onBinary) this.onBinary(new Uint8Array(data)); return; }
    if (data === 'pong') return;
    let m; try { m = JSON.parse(data); } catch { return; }
    this.stats.recv++;
    if (m.t === 'error') this.lastError = m.code;
    const fns = this.handlers.get(m.t);
    if (fns) for (const fn of fns) fn(m);
  }

  on(type, fn) { if (!this.handlers.has(type)) this.handlers.set(type, []); this.handlers.get(type).push(fn); return this; }

  send(obj) {
    if (this.ws.readyState !== 1) return false;
    this.ws.send(JSON.stringify({ v: PROTOCOL, ...obj }));
    this.stats.sent++;
    return true;
  }

  sendBinary(bytes) {
    if (this.ws.readyState !== 1) return false;
    this.ws.send(bytes);
    this.stats.sentBin++;
    return true;
  }

  close(code = 1000) { clearInterval(this.pinger); try { this.ws.close(code); } catch { /* closed */ } this.closed = true; }
}
