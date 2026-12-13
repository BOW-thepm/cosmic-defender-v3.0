// The game's only link to communications (Phase 2.3c-5). Small and always present; the
// communications module itself is loaded later, on its own. Every call is guarded: before it has
// loaded, when it is switched off, or after any error, a call does nothing, and the first error
// switches communications off for the rest of the session. The game never waits on it.
let api = null, dead = false, err = null;

export const comms = {
  attach(a) { if (!dead) api = a; },
  call(fn, ...args) {
    if (!api || dead) return undefined;
    try { return api[fn](...args); } catch (e) {
      dead = true; err = String((e && e.message) || e);
      try { api.shutdown(); } catch { /* already broken */ }
      api = null;
      console.warn('Communications switched off after an error:', err);
      return undefined;
    }
  },
  status: () => ({ loaded: !!api, dead, err }),
};
