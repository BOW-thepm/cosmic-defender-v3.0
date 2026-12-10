// Pairing flows over the relay (docs/PHASE2_1_PLAN.md §4.2). UI-agnostic: the desktop
// panel and the phone page drive these and render their events.
import { b64url } from './crypto.js';
import * as P from './pairingProtocol.js';
import { RelaySocket } from './relayClient.js';

function emitter(o) { return (type, data) => { if (o.onEvent) o.onEvent(type, data); }; }

/** Desktop: open an offer, show its code, verify the phone, confirm, store. */
export class DesktopPairing {
  constructor({ identity, store, name, platform, onEvent }) {
    Object.assign(this, { identity, store, name, platform, onEvent });
    this.emit = emitter(this);
    this.done = false;
  }

  /** Opens an offer. typed=true uses a 10-character typed code instead of the QR code. */
  async start({ typed = false } = {}) {
    this.code = typed ? P.newTypedCode() : P.newQrCode();
    this.oid = await P.offerIdOf(this.code);
    this.sock = await RelaySocket.open(`/v1/offer/${this.oid}`, { identity: this.identity, scope: `offer:${this.oid}`, extra: { role: 'desktop' } });
    const s = this.sock;
    s.on('peer', m => {
      if (m.gone) { this.reset(); this.emit('phone-left', { failures: m.failures }); }
      else this.emit('claimed', { deviceId: m.deviceId });
    });
    s.on('msg', m => this.onMsg(m.body).catch(() => this.fail()));
    s.on('paired', m => this.finish(m.pairingId));
    s.on('error', m => { if (!this.done) this.emit('ended', m.code); });
    s.onClose = () => { if (!this.done) this.emit('ended', s.lastError || 'closed'); };
    return {
      expires: s.ready.expires,
      qrText: typed ? null : `${location.origin}/controller.html#p=${b64url(this.code)}`,
      typed: typed ? P.formatTypedCode(this.code) : null,
    };
  }

  reset() { this.c1 = this.d2 = this.session = this.phoneConfirmed = this.deskConfirmed = null; }

  fail() { this.reset(); this.sock.send({ t: 'fail' }); this.emit('rejected'); }

  async onMsg(body) {
    if (!body || typeof body !== 'object') return;
    if (body.m1 && !this.c1) {
      const c1 = await P.desktopCheckM1({ code: this.code, m1: body.m1 });
      if (!c1) return this.fail();
      this.c1 = c1;
      this.d2 = await P.desktopM2({ code: this.code, t1h: c1.t1h, identity: this.identity, name: this.name, platform: this.platform });
      this.session = await P.pairingSession({ code: this.code, myEph: this.d2.state.eph, peerEph: c1.phone.eph, t2h: this.d2.state.t2h });
      this.sock.send({ t: 'msg', body: { m2: this.d2.m2 } });
      this.phone = { ...c1.phone, ...(await P.describeDevice(c1.phone)) };
      this.emit('verify', { sas: this.session.sas, phone: this.phone });
    } else if (body.confirm && this.session) {
      if (!P.confirmEquals(body.confirm, this.session.confirmPhone)) return this.fail();
      this.phoneConfirmed = true;
      this.emit('phone-confirmed');
      if (this.deskConfirmed) await this.sendRecord();
    } else if (body.sigP && this.record) {
      if (!(await P.checkRecord(this.record, this.sigD, body.sigP))) return this.fail();
      this.sigP = body.sigP;
      this.sock.send({ t: 'complete', record: this.record, sigD: this.sigD, sigP: body.sigP });
    }
  }

  /** The player checked the number and pressed LINK PHONE. */
  async confirm() {
    if (!this.session || this.deskConfirmed) return;
    this.deskConfirmed = true;
    if (this.phoneConfirmed) await this.sendRecord();
  }

  async sendRecord() {
    this.record = P.makeRecord({
      pairingId: this.session.pairingId, created: this.d2.m2.created,
      desktop: { pub: b64url(this.identity.pub), name: this.name, platform: this.platform },
      phone: this.c1.phone,
    });
    this.sigD = await P.signRecord(this.identity, this.record);
    this.sock.send({ t: 'msg', body: { confirmD: this.session.confirmDesktop, record: this.record, sigD: this.sigD } });
  }

  async finish(pairingId) {
    if (!this.record || pairingId !== this.record.pairingId) return;
    this.done = true;
    const p = { ...this.record, role: 'desktop', peer: this.phone, sigD: this.sigD, sigP: this.sigP };
    await this.store.savePairing(p);
    this.emit('paired', p);
  }

  cancel() { if (this.done) return; this.done = true; if (this.sock) { this.sock.send({ t: 'cancel' }); setTimeout(() => this.sock.close(), 50); } }
}

/** Phone: redeem a code, verify the computer, confirm, store. */
export class PhonePairing {
  constructor({ identity, store, name, platform, onEvent }) {
    Object.assign(this, { identity, store, name, platform, onEvent });
    this.emit = emitter(this);
    this.done = false;
  }

  async start(code) {
    this.code = code;
    this.oid = await P.offerIdOf(code);
    this.sock = await RelaySocket.open(`/v1/offer/${this.oid}`, { identity: this.identity, scope: `offer:${this.oid}`, extra: { role: 'phone' } });
    const s = this.sock;
    s.on('msg', m => this.onMsg(m.body).catch(() => this.abort('failed')));
    s.on('paired', m => this.finish(m.pairingId));
    s.on('error', m => { if (!this.done) this.emit('ended', m.code); });
    s.onClose = () => { if (!this.done) this.emit('ended', s.lastError || 'closed'); };
    this.p1 = await P.phoneM1({ code, identity: this.identity, name: this.name, platform: this.platform });
    s.send({ t: 'msg', body: { m1: this.p1.m1 } });
  }

  abort(why) { if (this.done) return; this.done = true; this.sock.send({ t: 'cancel' }); setTimeout(() => this.sock.close(), 50); this.emit('ended', why); }

  async onMsg(body) {
    if (!body || typeof body !== 'object') return;
    if (body.m2 && !this.c2) {
      const c2 = await P.phoneCheckM2({ code: this.code, t1h: this.p1.state.t1h, m2: body.m2 });
      if (!c2) return this.abort('bad-computer');
      this.c2 = c2;
      this.session = await P.pairingSession({ code: this.code, myEph: this.p1.state.eph, peerEph: c2.desktop.eph, t2h: c2.t2h });
      this.desktop = { ...c2.desktop, ...(await P.describeDevice(c2.desktop)) };
      this.emit('verify', { sas: this.session.sas, desktop: this.desktop });
    } else if (body.confirmD && this.confirmed) {
      const r = body.record;
      const me = b64url(this.identity.pub);
      const ok = P.confirmEquals(body.confirmD, this.session.confirmDesktop)
        && r && r.pairingId === this.session.pairingId && r.created === this.c2.created
        && r.desktop.pub === this.desktop.pub && r.desktop.name === this.desktop.name && r.desktop.platform === this.desktop.platform
        && r.phone.pub === me && r.phone.name === P.cleanName(this.name) && r.phone.platform === P.cleanName(this.platform)
        && (await P.checkRecord(r, body.sigD, await P.signRecord(this.identity, r)));
      if (!ok) return this.abort('bad-record');
      this.record = P.makeRecord(r);
      this.sigD = body.sigD;
      this.sigP = await P.signRecord(this.identity, this.record);
      this.sock.send({ t: 'msg', body: { sigP: this.sigP } });
    }
  }

  /** The player checked that both screens show the same number. */
  confirm() {
    if (!this.session || this.confirmed) return;
    this.confirmed = true;
    this.sock.send({ t: 'msg', body: { confirm: this.session.confirmPhone } });
  }

  async finish(pairingId) {
    if (!this.record || pairingId !== this.record.pairingId) return;
    this.done = true;
    const p = { ...this.record, role: 'phone', peer: this.desktop, sigD: this.sigD, sigP: this.sigP };
    await this.store.savePairing(p);
    this.emit('paired', p);
  }

  cancel() { this.abort('cancelled'); }
}
