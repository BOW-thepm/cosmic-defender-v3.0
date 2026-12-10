// Vite plugin: Content-Security-Policy <meta> for every page (docs/PHASE2_1_PLAN.md §8.4).
// Scripts only from the game's own origin; connections only to the game and the relay.
// 'unsafe-inline' is for styles only (the markup uses style= attributes).
export function cspPolicy(relayUrl = '') {
  let relay = '';
  try { if (relayUrl) { const u = new URL(relayUrl); relay = ' ' + u.origin; } } catch { /* no relay */ }
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    `connect-src 'self'${relay}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

export function csp(relayUrl) {
  const policy = cspPolicy(relayUrl);
  return {
    name: 'cd-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: html => html.replace(/<head>/i, `<head>\n<meta http-equiv="Content-Security-Policy" content="${policy}">`),
    },
  };
}
