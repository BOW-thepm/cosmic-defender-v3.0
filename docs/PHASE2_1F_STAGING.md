# Phase 2.1f: staging relay and real-device testing

**Status:** staging relay deployed on Cloudflare's **free plan**; the Vercel preview of
`feature/cosmic-defender-upgrade` is connected to it. No production relay exists. Production on
Vercel, `main`, and Vercel's deployment protection are unchanged. Real-device results are
recorded in §5 once the phone tests have been run.

## 1. What is deployed

| Item | Value |
|---|---|
| Relay (staging) | `https://cosmic-relay-staging.oyeyemi8899.workers.dev` (Worker `cosmic-relay-staging`, workers.dev, free plan) |
| Durable Objects | OfferDO, PairingDO, RateDO, SQLite-backed (free plan type) |
| Relay settings | STUN `stun.cloudflare.com:3478`; no TURN (P2); `DEV_TRUST_TEST_IP = "0"` |
| Allowed origins | `https://cosmic-defender-v3-0-*-bow-projects.vercel.app` (`*` = one deployment-hash token) and the branch preview `https://cosmic-defender-v3-0-git-feature-cosmic-def-e5b7a4-bow-projects.vercel.app` |
| Game build variable | `VITE_RELAY_URL` = the relay address, Vercel project env, **Preview, branch `feature/cosmic-defender-upgrade` only** |
| Credentials | Cloudflare API token stored as a network secret in the cloud environment used for this repository; never in the repository, logs or chat |

Deploy the relay again (staging only): `cd relay && npx wrangler deploy --env staging`.
Smoke test: `cd relay && RELAY_URL=<staging address> node --test test/staging.smoke.mjs`
(add `NODE_USE_ENV_PROXY=1` on a machine whose HTTPS goes through a proxy).
Preview pairing check (browser, real staging relay, game served under the preview origin):
build with the same `VITE_RELAY_URL`, compare asset hashes with the Vercel build log, then
`node tests/e2e/staging-preview.mjs <dist dir>`.

Fix found while connecting the preview: the page CSP listed only `https://<relay>`, but the
client connects with `wss://`, and a CSP `https:` source does not cover `wss:`. Pairing was
blocked in the first preview build. The CSP now lists both forms, and the client converts the
relay URL to `wss:` itself (older Safari rejects `https:` in `new WebSocket`).

## 2. Before testing

- **Computer:** a desktop browser (Chrome, Edge, Firefox or Safari), signed in to Vercel, because
  previews require Vercel login.
- **Phone:** Android (Chrome) or iPhone (Safari), **signed in to Vercel in the same browser** you
  will use for the controller page (open `vercel.com` and log in once). Otherwise the QR code opens
  a Vercel login page instead of the controller.
- Both on the **same Wi-Fi** for the first tests; mobile data later.
- Open the game at the branch preview:
  `https://cosmic-defender-v3-0-git-feature-cosmic-def-e5b7a4-bow-projects.vercel.app`

## 3. Phone test script

Each step says what to do and what you should see. Use **CONNECTION TEST** (phone: ☰ → CONNECTION
TEST) to measure. Start it once with **START · WI-FI** or **START · MOBILE DATA** (the network
must be named: Safari cannot report it). While it runs, press **NOW ON WI-FI** / **NOW ON MOBILE
DATA** whenever the phone changes network. On the relay path round trips are measured only while
the test runs; before START the panel says so instead of showing results.

### A. QR pairing (Wi-Fi)
1. Computer: Settings → PHONE CONTROLLER → MANAGE → LINK PHONE. A QR code and a countdown appear.
2. Phone: scan it with the camera app and open the link.
   *Expect:* the controller page opens, the address bar shows no code, and both screens show the
   **same 6-digit number** and each other's device name and key fingerprint.
3. Press IT MATCHES on the phone, then LINK PHONE on the computer.
   *Expect:* phone bar "Connected · direct", a round trip in ms; computer: HUD chip connected.

### B. Play and measure latency (Wi-Fi)
4. Start a mission on the computer. Steer, FIRE, EMP, BOLT and ⏸ from the phone for **2 minutes**.
   *Expect:* the ship responds; pause/resume works from the phone.
5. ☰ → CONNECTION TEST: note the line `direct · wifi: … round trip median … input→screen ≈ …`.

### C. Remembered pairing
6. Close the controller tab on the phone, reopen the preview's `/controller.html`
   (or the browser history entry).
   *Expect:* it reconnects on its own (no QR) within a few seconds.

### D. Phone page closed and browser backgrounded (mid-mission)
7. During a mission, close the controller tab.
   *Expect:* the computer pauses within about 1.5 s and offers CONTINUE WITHOUT PHONE.
8. Reopen it, then switch to another app for 10 s and come back.
   *Expect:* the computer pauses as soon as the phone page is hidden (the phone releases every
   control and ends the link); on return the phone rejoins straight away (about 1–2 s direct,
   about 3–4 s when only the relay works); the game stays paused until you resume. The recovery
   is listed as `background → back in … s`, timed from your return.

### E. Network switching
9. During a mission on Wi-Fi, turn Wi-Fi **off** on the phone (mobile data on).
   *Expect:* the computer pauses; the phone shows Reconnecting… then Connected on mobile data.
   Note the recovery time shown in CONNECTION TEST ("Recoveries").
10. Press NOW ON MOBILE DATA, play 2 minutes, then turn Wi-Fi back **on** and repeat the note.

### F. Mobile data latency
11. With the phone on mobile data (computer on its normal connection), play 2 minutes.
    The route will usually show `srflx` (through NAT). If it shows "via relay", note that too.

### G. Relay fallback
12. CONNECTION TEST → FORCE RELAY PATH (the page reloads). *Expect:* "Connected · via relay".
13. Play 1–2 minutes on Wi-Fi, then on mobile data. Then USE DIRECT PATH to return.

### H. Revocation
14. Computer: Settings → PHONE CONTROLLER → MANAGE → UNPAIR the phone, and confirm.
    *Expect:* within about a second the phone says UNPAIRED and stops controlling; scanning an old
    QR or reopening the page does not reconnect (a new QR is needed).

### I. Results
15. Phone: ☰ → CONNECTION TEST → **COPY RESULTS**, and paste the text into the chat. It contains
    round-trip statistics, routes, recoveries and page/network events; no keys or pairing ids.
    Also note anything that looked wrong, with the step number, phone model and browser.

## 4. Free-plan usage

The relay counts every incoming WebSocket message. Direct play uses about 250 messages an hour;
relay fallback 26,000–68,000 an hour (52,000 typical), and the connection test adds about 7,200
an hour on the relay path while it runs. The free plan allows 100,000 a day for the whole account,
so keep relay-path tests (step G) to a few minutes. If the daily limit is reached the relay stops
answering until the next day; the game itself is unaffected.

## 5. Results

### 5.1 First iPhone run (iOS 17.3.1, Safari) and fixes

Reported: paired via the staging relay, all controls worked (move, FIRE, EMP, BOLT, pause).
Connected **via relay**; after `page-hidden` the link timed out; recovery 10,586 ms after returning;
0 samples, empty summary, network "unlabelled".

Diagnosis:
1. **Recovery (defect).** The phone did nothing when hidden, so Safari froze it with the link up.
   On return the link timed out (3 s rule), and the phone waited for the computer to offer a new
   link, but the computer only offers one when the phone joins the relay again. If the relay
   socket survived the freeze, nothing ever happened (reproduced: still down after 30 s). On the
   iPhone the socket had died, so the 1 s backoff rejoined, and the new link then spent the full
   8 s waiting for a direct path that this phone/network never gets before using the relay:
   ≈ 1 s + gathering + 8 s ≈ 10.6 s.
2. **Relay race (defect, found while fixing 1).** When a phone socket was replaced, the old
   socket's close told the computer "phone gone", which could end the link just started for the
   new socket. The relay now reports absence only when no socket of that role remains.
3. **0 samples (test design).** On the relay path round trips are measured only while a test
   runs; START TEST had not been pressed (no `test-start` event). The panel now says so, and the
   copied report includes `testRunning` and notes.
4. **"unlabelled" (expected on iPhone, made explicit).** Safari has no Network Information API,
   so only the tester's label exists. Starting a test now requires choosing Wi-Fi or mobile data.
5. **Desktop safety.** It was safe on the iPhone (pause within 1.5 s of silence; reconnect never
   resumes play), but a hidden page that keeps running (Android) could keep sending a held FIRE
   or stick. The phone now releases all controls, sends neutral and ends the link when hidden.

Fixes (client and relay only; no protocol or architecture change): end the link when hidden and
rejoin at once when visible; rejoin after a link timeout if no new link starts within 0.3 s; one
relay connection attempt at a time; after direct has failed once in a session, wait 2.5 s (not
8 s) for direct before using the relay; relay absence fix; connection-test labelling and notes.
Tests: T36a–d (phone.mjs), T34f, relay replaced-socket test.

Relay fix deployed to **staging only**: version `ed1aa3d0-36f7-47b6-8113-faeb22ba53bc`. Staging
smoke test now also checks that a phone rejoining replaces the old socket, that the old socket's
late close does not report the phone as gone, and that the new connection still signals. The
first-link 8 s direct-path wait is unchanged by decision; no network-path preference is stored.
