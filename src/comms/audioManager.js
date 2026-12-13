// Communications audio (Phase 2.3c-5): loading, offline store, decoding and playback of the
// Captain's transmissions. Uses the game's existing WebAudio context; no audio library.
//
// Failure never reaches the game: a missing manifest, a missing, damaged or undecodable file, a
// blocked or suspended audio context all end in "no voice for this line" (the subtitle still
// shows). A file that failed is not retried in this session.
//
// Memory: compressed clips of the current mission only (cleared on reset), decoded just in time
// for one transmission and released when it ends. At most one transmission plays at a time.
import { createStore, sha256 } from './store.js';

const READY_WITHIN = 1500;   // ms: a line not loaded and decoded by then goes out as a caption alone, never played late
const GAP = .08;             // s between the callsign and the line
const MANIFEST_TIMEOUT = 4000, FILE_TIMEOUT = 8000;

function withTimeout(p, ms, what) {
  let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(what + ' timeout')), ms); })]).finally(() => clearTimeout(t));
}
async function fetchBuf(fetchFn, url, ms, fresh = false) {
  const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const r = await withTimeout(fetchFn(url, ac ? { signal: ac.signal, ...(fresh ? { cache: 'no-cache' } : {}) } : undefined), ms, url).catch(e => { if (ac) ac.abort(); throw e; });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return withTimeout(r.arrayBuffer(), ms, url);
}

export function createAudioManager({ getCtx, library, base = '/comms/', duck = () => {}, fetchFn = (...a) => fetch(...a), note = () => {} }) {
  let status = 'idle', manifest = null, fmt = null, store = null, initP = null;
  const mem = new Map(), loading = new Map(), failed = new Set();
  const stats = { net: 0, cache: 0, netBytes: 0, failed: 0, decodes: 0, decodeMs: 0, liveDecoded: 0, peakDecoded: 0 };
  let chain = null, chainCtx = null, vol = .8, click = null;
  const dir = base + library + '/';

  function pickFormat() {
    try {
      const a = document.createElement('audio');
      for (const f of ['opus', 'aac']) if (manifest.formats[f] && a.canPlayType(manifest.formats[f].mime)) return f;
    } catch { /* no media element */ }
    return null;
  }

  /** Fetch the manifest (once). Resolves to true when voice files can be used. */
  function init() {
    if (initP) return initP;
    status = 'loading';
    initP = (async () => {
      try {
        const buf = await fetchBuf(fetchFn, dir + 'manifest.json', MANIFEST_TIMEOUT, true); // always the current manifest; clip files are content-hashed
        manifest = JSON.parse(new TextDecoder().decode(buf));
        if (!manifest || !manifest.clips || !manifest.formats) throw new Error('bad manifest');
        fmt = pickFormat();
        if (!fmt) throw new Error('no playable format');
        store = createStore(library, manifest.version); store.prune();
        status = 'ready'; return true;
      } catch (e) { status = 'unavailable'; note('audio', 'unavailable', String(e.message || e)); return false; }
    })();
    return initP;
  }

  const clipOf = key => manifest && manifest.clips[key];

  /** The compressed bytes of a clip: memory, then the offline store, then the network (verified). */
  function load(key) {
    if (mem.has(key)) return Promise.resolve(mem.get(key));
    if (failed.has(key)) return Promise.resolve(null);
    if (loading.has(key)) return loading.get(key);
    const p = (async () => {
      if (!(await init())) return null;
      const c = clipOf(key), e = c && c[fmt];
      if (!e) throw new Error('no clip ' + key);
      const url = dir + e.file;
      let buf = await store.get(url);
      if (buf && buf.byteLength === e.bytes) stats.cache++;
      else {
        buf = await fetchBuf(fetchFn, url, FILE_TIMEOUT);
        if (buf.byteLength !== e.bytes) throw new Error(`${key}: ${buf.byteLength} B, expected ${e.bytes}`);
        const h = await sha256(buf);
        if (h && h !== e.sha256) throw new Error(`${key}: checksum mismatch`);
        stats.net++; stats.netBytes += buf.byteLength;
        if (h) store.put(url, buf, manifest.formats[fmt].mime); // only verified files are kept offline (written in the background)
      }
      mem.set(key, buf);
      return buf;
    })().catch(err => { failed.add(key); stats.failed++; note(key, 'load failed', String(err.message || err)); return null; })
      .finally(() => loading.delete(key));
    loading.set(key, p);
    return p;
  }

  /** Fetch clips in the background, two at a time, without decoding them. */
  async function prefetch(keys) {
    const q = keys.filter(k => !mem.has(k) && !failed.has(k));
    const worker = async () => { while (q.length) await load(q.shift()); };
    await Promise.all([worker(), worker()]);
  }

  function decode(ctx, buf) {
    const t0 = performance.now();
    return new Promise((ok, no) => {
      const r = ctx.decodeAudioData(buf.slice(0), ok, no); // copy: decoding detaches its input
      if (r && r.then) r.then(ok, no);
    }).then(b => { stats.decodes++; stats.decodeMs += performance.now() - t0; return b; });
  }

  // Radio voice: band-limited (300 Hz - 3.6 kHz) with a little presence and light compression.
  function buildChain(ctx) {
    if (chain && chainCtx === ctx) return chain;
    const bus = ctx.createGain(); bus.gain.value = vol; bus.connect(ctx.destination);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 300; hp.Q.value = .7;
    const pk = ctx.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 2200; pk.gain.value = 3; pk.Q.value = .9;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3600; lp.Q.value = .7;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -20; comp.ratio.value = 3; comp.attack.value = .005; comp.release.value = .12;
    hp.connect(pk); pk.connect(lp); lp.connect(comp); comp.connect(bus);
    // Key-up/key-off: 50 ms of shaped noise, made once (no audio file).
    const n = Math.floor(ctx.sampleRate * .05); click = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = click.getChannelData(0); let s = 0x2545f491;
    for (let i = 0; i < n; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; d[i] = ((s >>> 0) / 4294967296 * 2 - 1) * Math.exp(-i / (n * .18)) * .35; }
    chain = { bus, fx: hp }; chainCtx = ctx;
    return chain;
  }

  /**
   * Play clips in order as one transmission. Returns { ready: Promise<{ ok, dur, placeholder, why }>, stop() }.
   * ok false: no voice (the caller shows the subtitle alone).
   */
  function play(keys, { fx = true } = {}) {
    let cancelled = false, live = null;
    const ctx = getCtx();
    const ready = (async () => {
      if (!ctx) return { ok: false, why: 'no audio context' };
      if (!(await withTimeout(init(), READY_WITHIN, 'manifest').catch(() => false))) return { ok: false, why: 'unavailable' };
      if (ctx.state !== 'running') return { ok: false, why: 'audio ' + ctx.state };
      let bufs; const T0 = performance.now(), tm = stats.lastPlay = { keys: keys.slice() };
      try { bufs = await withTimeout(Promise.all(keys.map(async k => { const b = await load(k); tm['load ' + k] = Math.round(performance.now() - T0); if (!b) throw new Error('missing ' + k); const d = await decode(ctx, b); tm['decode ' + k] = Math.round(performance.now() - T0); return d; })), READY_WITHIN, 'decode'); }
      catch (e) { return { ok: false, why: String(e.message || e) }; }
      if (cancelled) return { ok: false, why: 'cancelled' };
      const C = buildChain(ctx), out = ctx.createGain(); out.connect(fx ? C.fx : C.bus);
      const t0 = ctx.currentTime + .03; let t = t0; const srcs = [];
      const at = (b, when, gain = 1) => { const s = ctx.createBufferSource(); s.buffer = b; let n = s;
        if (gain !== 1) { const g = ctx.createGain(); g.gain.value = gain; s.connect(g); n = g; } n.connect(out); s.start(when); srcs.push(s); return s; };
      if (fx) { at(click, t, .6); t += .07; }
      for (let i = 0; i < bufs.length; i++) { at(bufs[i], t); t += bufs[i].duration + (i < bufs.length - 1 ? GAP : 0); }
      if (fx) { at(click, t + .02, .35); t += .07; }
      const bytes = bufs.reduce((a, b) => a + b.length * b.numberOfChannels * 4, 0);
      stats.liveDecoded += bytes; stats.peakDecoded = Math.max(stats.peakDecoded, stats.liveDecoded);
      duck(true);
      let done = false;
      const finish = () => { if (done) return; done = true; duck(false); stats.liveDecoded -= bytes; try { out.disconnect(); } catch { /* gone */ } srcs.length = 0; bufs = null; };
      srcs[srcs.length - 1].onended = finish;
      live = { out, srcs, finish };
      const placeholder = keys.some(k => clipOf(k) && clipOf(k).placeholder);
      return { ok: true, dur: t - t0, placeholder };
    })().catch(e => ({ ok: false, why: String(e.message || e) }));
    return {
      ready,
      stop() {
        cancelled = true;
        if (!live) return;
        const { out, srcs, finish } = live; live = null;
        try { const now = ctx.currentTime; out.gain.setValueAtTime(out.gain.value, now); out.gain.linearRampToValueAtTime(0, now + .08); for (const s of srcs) s.stop(now + .09); } catch { /* already stopped */ }
        setTimeout(finish, 120);
      },
    };
  }

  return {
    init, load, prefetch, play,
    setVolume(v) { vol = v; if (chain && chainCtx) chain.bus.gain.setTargetAtTime(v, chainCtx.currentTime, .05); },
    /** New mission: drop the previous mission's compressed clips. */
    release(keep = []) { for (const k of [...mem.keys()]) if (!keep.includes(k)) mem.delete(k); },
    has: key => mem.has(key),
    info: () => ({ status, format: fmt, version: manifest && manifest.version, store: store && store.name, inMemory: [...mem.keys()],
      memBytes: [...mem.values()].reduce((a, b) => a + b.byteLength, 0), failed: [...failed], ...stats }),
  };
}
