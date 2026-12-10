# Phase 2.1a–2.1e report: phone controller (local implementation)

**Status:** implemented and tested **locally only**. No Cloudflare account, Worker, Durable Object, TURN service or other infrastructure has been created, and nothing has been deployed or charged. The relay ran under `wrangler dev --local` on this machine for every test. The desktop is the only simulation authority. Mission handoff and phone-as-main-screen are **not** implemented.

Plan: `PHASE2_1_PLAN.md` (revision 2, approved with clarifications P1–P7). Branch: `feature/cosmic-defender-upgrade`; `main` untouched.

## 1. What was built

| Step | Delivered |
|---|---|
| 2.1a | `src/net/crypto.js`, `pairingProtocol.js`, `linkFrames.js`, `identity.js`; input protocol 2 (`src/input/remoteProtocol.js`, `RemoteSource`) |
| 2.1b | `relay/`: Worker with OfferDO, PairingDO and RateDO (hibernation API, Origin allowlist, limits), local-only `wrangler.toml` |
| 2.1c | `src/net/link.js`: WebRTC DataChannels (`input`, `status`, `control`), signed offer/answer, relay-frame fallback, reconnect with backoff |
| 2.1d | `controller.html` + `src/controller/`: phone page (pairing, stick, FIRE/EMP/BOLT/PAUSE, status bar, unpair); offline-aware |
| 2.1e | Desktop: Settings row PHONE CONTROLLER, `#phone-ov` panel (QR, typed code, check number, device list, UNPAIR), HUD chip, pause-panel line and CONTINUE WITHOUT PHONE, input lease, auto-pause; CSP on both pages |

Network code is loaded only when the player opens the phone panel or already has a paired phone; an unpaired player downloads none of it (T35a). Builds without a relay address show "Not available in this build" and change nothing else (T35d).

## 2. Results summary

| Suite | Result |
|---|---|
| Unit tests (`npm test`) | 57 / 57 pass (13 new in `tests/unit/net.test.js`) |
| Relay protocol tests (`cd relay && npm test`) | 8 / 8 groups pass |
| Phone end-to-end (`node tests/e2e/phone.mjs`, T29–T35, T20p) | **40 / 40 pass** |
| Existing QA (`qa.mjs build`, includes T25 restore, T26 offline, T28 edges, T20 responsive, T27 standalone) | **65 / 65 pass** |
| Original game (`qa.mjs legacy`) | 20 pass, 23 expected deviations, 0 fail |

## 3. Security tests

### 3.1 Pairing: authenticated key exchange (unit, `net.test.js`)
| Test | Result |
|---|---|
| Both sides derive the same 6-digit check number, key confirmations and pairing id | PASS |
| A wrong code is refused by the desktop (the phone cannot prove the code) | PASS |
| An attacker who swaps the identity key or the ephemeral key is refused | PASS |
| A desktop reply bound to another transcript is refused | PASS |
| A relay that substitutes ephemeral keys cannot produce matching check numbers | PASS |
| Typed codes: normalised, look-alike characters fixed, junk refused, same offer id as the QR | PASS |
| Relay authentication: proof of key possession bound to scope and nonce | PASS |
| Pairing record: stored only with both signatures; any change breaks it | PASS |
| Device description: name cleaned, fingerprint stable (12 hex digits) | PASS |
| Link handshake: signed offer/answer, fresh keys per link, old offers refused | PASS |
| Fallback frames: authenticated, ordered, replay-proof, bound to one link and one direction | PASS |
| Fallback frames: out-of-order arrival keeps only newer frames; status codec | PASS |
| Identity: one non-extractable key per device; pairings saved, touched and removed | PASS |

### 3.2 Relay (`relay/test/relay.test.js`, real Worker under `wrangler dev`)
| Test | Result |
|---|---|
| Health, unknown paths, non-WebSocket and foreign Origins refused | PASS |
| Pairing through the relay, then remembered join, signalling, frames, ICE | PASS |
| Revocation is immediate: both sockets closed, pairing refused afterwards | PASS |
| Refusals: non-members, bad signatures, wrong scope, unknown pairing, wrong version | PASS |
| Offers: single use, one claimant at a time, 3 claims, 3 failures, desktop leaving, cancel | PASS |
| Offers expire | PASS |
| The relay stores a pairing only with both genuine signatures | PASS |
| Limits: offers per desktop key, redeems per IP, message flood, oversize messages | PASS |

### 3.3 In the browser (T29–T30, two real Chromium pages through the local relay)
| ID | Check | Result |
|---|---|---|
| T29a | QR opens the controller; both screens show the same check number (e.g. 499 791 / 499 791) | PASS |
| T29c | The pairing code is removed from the phone's address bar | PASS |
| T29d / e | Each side shows the other's name, platform and key fingerprint (e.g. `16C6-8AD6-3AB4`) | PASS |
| T29g | Cancel after the check number stores nothing on either device | PASS |
| T30a | A used QR code is refused ("already been used") | PASS |
| T30b | A wrong code is refused ("not found") | PASS |
| T30c | Malformed, protocol-1, old-sequence, reserved-bit and out-of-range packets dropped (6 of 6); state stays neutral | PASS |
| T30d | A second paired phone sees "in use" and cannot steer (FIRE held → desktop buttons 0) | PASS |
| T30f | Revocation: desktop drops control in **175 ms**, phone told and forgets the pairing in **180 ms** | PASS |
| T30g | A revoked phone cannot reconnect (needs a new QR) | PASS |
| T30h | A page on another origin cannot open the relay | PASS |
| T30i | CSP on both pages; an injected inline script is blocked | PASS |
| T30j | Fallback path: tampered and counter-rewritten frames refused (2), old-link frame refused (1), no input applied | PASS |

Epoch rollover cannot reactivate stale packets (plan §6.4): packets carry no epoch; validity is bound to the link, whose signed offer contains a fresh nonce from the phone, and the sequence number never wraps within a link. T30c (old sequence) and T30j (old-link frames) exercise this.

## 4. Connection tests

| ID | Check | Result |
|---|---|---|
| T29b | Confirming on both devices links and connects | PASS, direct |
| T29f | Remembered pairing reconnects after reloading both pages, no QR | PASS, direct |
| T29h | Typed code (lower case, with a space) pairs and connects | PASS, direct |
| T30e | When the controlling phone leaves, control passes to the other paired phone | PASS |
| T31a | Stick in 8 directions matches the Phase 1 joystick curve | PASS, max error 0.001 (int8 resolution) |
| T31b | Phone input gives the **same simulation hash over 180 ticks** as the same local controls (5 scenarios) | PASS, all equal |
| T31c | FIRE, EMP, BOLT and PAUSE/RESUME act on the live mission | PASS |
| T31d | Desktop keyboard still steers while a phone is connected | PASS |
| T32a | Only the desktop advances the simulation | PASS, desktop +95 ticks in 2 s; phone has no game state |
| T32b | The controller loads no simulation or three.js code | PASS, 4 of 7 JS files (controller, settings, link, pairing) |
| T35a | Not paired: no network code loaded at startup | PASS |
| T35b | Relay down: remembered pairing never blocks play; panel explains | PASS, game ran 118 ticks in 2.9 s |
| T35c | Controller page opened offline loads from the cache and says "No connection" | PASS |
| T35d | Build without a relay: feature says unavailable | PASS |
| T20p | Settings row, phone panel and QR view fit at all 15 viewports, buttons ≥ 44 px | PASS, QR 144–240 px |
| T35x | No page errors on desktop or phone during the whole run | PASS |

## 5. Input latency

Measured in the test machine: both pages in one headless Chromium on a shared CPU without a GPU, relay on loopback. "Send→receive" is from the phone sending a packet to the desktop applying it; "send→frame" adds the wait for the next rendered frame.

| Path | Samples | Send→receive median | p95 | Send→frame median | p95 |
|---|---|---|---|---|---|
| Direct (WebRTC DataChannel) | 372 / 169 | **10.2 ms** | 183.6 ms | **24.2 ms** | 57.9 ms |
| Relay fallback (authenticated frames, coalesced) | 92 / 91 | **12.3 ms** | 31.1 ms | **20.6 ms** | 41.5 ms |

Over earlier runs the direct median ranged 10–16 ms and send→frame 24–42 ms. The direct path's high p95 comes from the desktop page's render loop sharing the CPU with the phone page in this container (it varied 26–184 ms between runs); real devices on separate hardware are expected to be lower, and 2.1f will measure them on staging. The fallback adds up to 50 ms on stick changes by design (20 Hz cap); buttons are sent at once.

## 6. Disconnect and reconnect

| ID | Check | Result |
|---|---|---|
| T33a | Phone closes mid-mission: controls neutral ≤ 0.5 s, auto-pause ≤ 1.5 s | PASS, neutral **7 ms**, paused **152 ms** (phone says goodbye; without it the 0.5 s / 1.5 s timeouts apply) |
| T33b | CONTINUE WITHOUT PHONE resumes at once and does not re-pause | PASS |
| T33c | Reconnect with FIRE held: ignored until released, then works | PASS |
| T33d | After reconnecting the game stays paused until resumed | PASS |
| T33e | Disconnect in the menu only changes the status chip | PASS, chip "waiting" |
| T33f | Relay restart mid-session: the direct link keeps steering; signalling reconnects | PASS |

## 7. Relay usage and cost estimates (updated with measurements)

Measured message rates through the relay (T34b, T34d):

| Path / activity | Phone → relay | Desktop → relay | **Incoming messages per hour** | Plan estimate |
|---|---|---|---|---|
| Direct, during play | 0 /s | 0 /s | **0** (plus about 250 for set-up and 30 s pings) | about 250 |
| Fallback, idle | 3.9 /s | 3.3 /s | **25,904** | — |
| Fallback, typical play | 10.97 /s | 3.29 /s | **51,352** | 70,600 |
| Fallback, stick always moving | 15.57 /s | 3.39 /s | **68,270** | 93,600 |
| *(rejected: fallback at 60 Hz input + 10 Hz status)* | | | *252,000* | |

Coalescing cuts fallback traffic by **73–80 %** compared with 60 Hz.

What one hour costs, using Cloudflare's published Durable Objects pricing (plan §10.2; to be rechecked against the account before any deployment):

| Path | Free plan, counted 1:1 | Workers Paid, 20:1 | Duration (upper bound) |
|---|---|---|---|
| Direct | about 250 requests | about 13 billed | about 0 (objects hibernate) |
| Fallback, typical | 51,352 | about 2,570 billed | up to 460.8 GB-s |
| Fallback, worst | 68,270 | about 3,410 billed | up to 460.8 GB-s |

- **Free plan, all players together, per day (100,000 requests):** direct play about 400 player-hours; fallback about **1.5–1.9 hours** (was 1–1.4 h in the plan; 24 minutes at 60 Hz). If Cloudflare applies 20:1 on the free plan too, the 13,000 GB-s duration limit (about 28 fallback hours) becomes the cap.
- **Workers Paid, per fallback hour:** about $0.0005 in requests and up to $0.0058 in duration: **under one cent an hour**.
- **Monthly:** development and staging on the free plan **$0**. Public launch on Workers Paid (only with your separate approval) **$5/month** minimum. Heavy example (2,000 fallback hours + 50,000 TURN hours a month): requests about 7.5 M billed → about $0.97 over the included 1 M; duration about $6.50; TURN about $12.50; **about $25/month**, essentially unchanged because duration and TURN dominate.

No charges were incurred. TURN (P2) is not configured.

## 8. Regression

| Suite | Result |
|---|---|
| `npm test` | 57 / 57 |
| `cd relay && npm test` | 8 / 8 |
| `node tests/e2e/qa.mjs build` | **65 pass, 0 fail** (`docs/qa/phase2.1-build.json`): includes T25 restore F1–F6, T26 offline cache, T28 edges and corners, T20 responsive at 15 viewports, T27 standalone with every outside host blocked |
| `node tests/e2e/qa.mjs legacy` | 20 pass, 23 expected deviations, 0 fail (original game; deviations are the defects later phases fixed) |

Gameplay, HUD layout, ship bounds and balance code were not changed in Phase 2.1; the game's only additions are the hidden HUD chip, the pause-panel line and button, and the Settings row.

**One intermittent result.** In the first full build run, T20e reported one defect at the `short-1280x500` viewport (ship touching the left HUD panel in the top-left corner). It did not recur in 4 standalone T20 runs or in the second full run (65 / 65). No ship-bounds or HUD code changed in this phase, so it looks like a measurement timing issue on a loaded machine; I will keep an eye on it and investigate if it appears again.

The first full run also counted T27's probe as a runtime error: the new Content-Security-Policy now refuses the probe to an outside host as well as the network block, and logs that. The suite now treats that message as expected (`fe8d5af`).

## 9. Fixes made while testing

- **Service worker, `Vary: Origin`.** Some servers (the Vite preview server here) send `Vary: Origin`; module scripts carry an `Origin` header, so cached files did not match and the controller page could not start offline. The cache lookup now uses `ignoreVary` (safe: the cache only ever holds the build's own static files). Found by T35c.
- **Faster disconnect.** The phone sends `bye` when its page is closed, so the desktop marks it gone at once instead of waiting for the connection timeout (T33e).
- **Relay, local development only.** `wrangler dev` reports the loopback address as the client IP, so the dev-only allowance for the browser tests did not apply and the real limit (10 linking attempts per IP per 10 minutes) stopped T20p after 10 viewports. Loopback now counts as the local test client **only when `DEV_TRUST_TEST_IP = "1"`**, which is set for local development and `"0"` for staging and production. Production limits are unchanged.
- **T20p scope.** The 44 px rule is checked on the new phone UI only; the approved Phase 1 Settings screen (its ✓ DONE button) is not restyled.
- Wrangler telemetry is switched off for test runs.

## 10. Known limitations and next steps

- Latency figures come from one machine; real phones and Wi-Fi will differ. Step 2.1f (staging, after your authorisation) measures them on real devices.
- The production Origin in `relay/wrangler.toml` is a placeholder until the production address is confirmed.
- TURN is not configured (P2); phones on networks that block direct connections use the relay fallback.
- **Awaiting your authorisation:** creating the free Cloudflare account resources (staging Worker on `workers.dev`, P1/P3/P5) and the deployment credentials (P6). Nothing will be created until you say so.

## 11. How to run

```bash
npm test
cd relay && npm install && npm test
NODE_PATH=$(npm root -g) node tests/e2e/phone.mjs      # builds dist-net and dist-std, starts the local relay
```

`PHONE_ONLY=T33` runs one group. Results go to `tests/e2e/artifacts/phone/results.json`.
