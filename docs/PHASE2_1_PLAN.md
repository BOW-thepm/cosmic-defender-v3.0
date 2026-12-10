# Phase 2.1 execution plan: QR pairing and phone-as-controller

**Status: plan for review.** Nothing in this document has been implemented, and no infrastructure or account has been created. It builds on the approved architecture (`PHASE2_ARCHITECTURE.md` revision 2: §4 ownership, §5 communication, §5.3 pairing, §8 relay, §12 standalone) and refines it where implementation detail was needed. Every change from the architecture is marked **(refined)**.

## 1. Scope

**In scope (as authorised):**
1. Secure QR-based pairing of a phone with a desktop.
2. Desktop-to-phone communication: WebRTC peer-to-peer, with a relay for signalling and as a last-resort fallback.
3. A phone controller page built from the existing joystick, FIRE, EMP, BOLT (Heavy Bolt) and pause controls.
4. Only the authorised, paired phone can send gameplay input.
5. The desktop stays the only simulation authority.
6. Connection status, disconnect handling and safe reconnection.
7. Full keyboard, mouse and gamepad play whenever pairing is unavailable.

**Out of scope (explicitly not built in 2.1):**
- mission handoff;
- phone-as-main-screen takeover;
- cloud-authoritative simulation;
- result sharing between devices.

The epoch field exists in the protocol but stays fixed at 1. Handoff (2.2) is what will increment it.

**Unchanged:**
- gameplay balance, speeds and the fixed 60 Hz simulation;
- the Phase 1 menu layout (pairing lives in the existing Settings panel);
- standalone and offline play.

## 2. Decisions needed from you before infrastructure

Everything up to the final deployment step can be built and tested **locally, with no account and no cost** (§11.1). These decisions are only needed before deployment:

| # | Decision | Recommendation |
|---|---|---|
| P1 | Cloudflare account for the relay: who creates it, and which plan. | You create a free account. Start on the **Workers Free plan ($0)**, which now includes SQLite-backed Durable Objects. Move to **Workers Paid ($5/month)** before a public launch, or earlier if the free daily limits are reached (§10). |
| P2 | TURN service: create a Cloudflare Realtime TURN key. | Yes. The first 1,000 GB a month is free; there is no charge unless that is exceeded. Cloudflare may ask for a payment method when the key is created; I'll confirm that with you at that step. |
| P3 | Relay address. | The free `*.workers.dev` address to start (`cosmic-relay.<your-subdomain>.workers.dev`). A custom domain is optional and can come later. |
| P4 | QR code generator. | Add the small MIT-licensed `qrcode-generator` package (no dependencies, about 20 KB minified). It is loaded only when the pairing panel opens, never at startup. The alternative is a self-written encoder of about 400 lines. |
| P5 | Relays for preview builds. | Two Workers: **staging** (used by Vercel preview deployments and the tests) and **production**. Both fit in the free plan. |
| P6 | How deployment credentials are handled. | You either run one deploy command yourself after logging in to Wrangler, or save a scoped Cloudflare API token as an environment secret through the secure form. Secrets are never pasted into chat. |
| P7 | Add a Content-Security-Policy header to the game. | Yes (§5.6). It limits where the page may connect and what scripts can run, which protects the device keys from injected script. |

## 3. Components

```
 Desktop browser (AUTHORITY)                    Cloudflare (relay, no game logic)           Phone browser (CONTROLLER)
┌───────────────────────────────┐             ┌────────────────────────────────────┐    ┌───────────────────────────┐
│ game (unchanged sim, 60 Hz)   │             │ Worker  /v1/ws  (Origin-checked)   │    │ controller.html           │
│ InputManager                  │             │  ├ OfferDO  (per pairing code,     │    │  (no three.js, no sim)    │
│  ├ keyboard / mouse / gamepad │             │  │           120 s, single use)    │    │  joystick FIRE EMP BOLT ⏸ │
│  └ RemoteSource ◄── lease ──┐ │             │  ├ PairingDO (per pairing: record, │    │  status bar, Wake Lock    │
│ session-link (lazy-loaded)  │ │◄─ wss ─────►│  │   both sockets, signalling,     │◄──►│ session-link (same module)│
│  ├ device key (IndexedDB)   │ │  signalling │  │   lease, WS fallback forwarding)│wss │  ├ device key (IndexedDB) │
│  ├ relay client             │ │             │  ├ DeviceDO (per device: list of   │    │  ├ relay client           │
│  └ WebRTC peer ─────────────┼─┼─────────────┼──┼─ pairings, "unpair all")        │    │  └ WebRTC peer            │
│      'input'  (8-byte pkts) ◄┘ │  DataChannels (DTLS, peer-to-peer or via TURN)   │    │                           │
│      'control' (JSON)          │◄────────────────────────────────────────────────────►│                           │
└───────────────────────────────┘             │ TURN credentials (10-min, minted   │    └───────────────────────────┘
                                              │  with a server-side key)           │
                                              └────────────────────────────────────┘
```

- **Game (desktop).** Unchanged simulation. A phone is one more input source (`RemoteSource`, which already exists with its 8-byte packet format and 500 ms staleness guard). It enters the simulation through the same per-frame `TickInput` sampling as the keyboard, so input timing obeys the D5 rules.
- **`session-link` module.** All network code, in one lazily loaded chunk. The game boots, plays and saves without it (§9).
- **`controller.html` (refined).** A separate, lightweight page for the phone: the existing touch-control module, the packet encoder and `session-link`, with no three.js and no simulation code. The architecture had the phone load the full game. A separate page loads faster on mobile data and makes "the phone never simulates" true by construction. Pairing keys live on the same origin, so 2.2 can reuse the pairing from the full game.
- **Relay.** One Cloudflare Worker with three Durable Object classes. It only authenticates, routes and stores pairing records; it never sees or runs gameplay. Its code lives in a new `relay/` folder in this repository.

## 4. Pairing flow

### 4.1 First pairing
```
Desktop (game, Settings → Phone controller → LINK PHONE)       Relay                          Phone
1. Lazy-load session-link; create/load device key.
2. Generate pairing code C = 16 random bytes (WebCrypto).
   Send to relay only H = SHA-256(C), plus the desktop's
   public key, device id and name, signed with the device key.
                                                  3. OfferDO[H]: store {desktop key, id, name},
                                                     expiry alarm in 120 s, state "open".
4. Show QR:  https://<game>/controller.html#p=<C, base64url>
   with a 120 s countdown, plus "Scan with your phone's
   camera". C is in the URL fragment: browsers never send
   it to any server, and it is not in referrers or logs.
                                                                                   ◄── 5. Phone camera opens the URL.
                                                                                       Page loads, creates/loads its
                                                                                       device key, computes H from C.
                                                  ◄── 6. redeem {H, phone key, id, name}, signed.
                                                  7. OfferDO[H]: open, unexpired, attempts < 5?
                                                     → state "claimed" (single use: a second
                                                     redeem is refused), forward the phone's
                                                     key to the desktop and the desktop's key
                                                     to the phone.
8. Both devices compute the check number independently:
   SAS = first 4 decimal digits of SHA-256("cd-sas-v1" ‖ C ‖ desktopKey ‖ phoneKey)
   Desktop: "Link 'Phone (Safari)'? Your phone shows 4821."   [CONFIRM] [CANCEL]        Phone: "Check number 4821 —
                                                                                         confirm on your computer"
9. Player confirms on the desktop. Desktop signs
   {pairing: H, desktopKey, phoneKey} ──►       10. Create PairingDO with record
                                                    {pairingId, desktop key/id/name, phone key/id/name,
                                                     created, lastUsed, revoked:false};
                                                    add to both DeviceDOs; OfferDO deleted.
                                                                                   ──► 11. "Linked". Controller UI opens;
                                                                                       WebRTC connection starts (§5.3).
```
- **Cancel, timeout or wrong number.** The offer is deleted and nothing is stored on either side. A new QR has a new code.
- **(Refined) The code never reaches the relay.** The relay stores and matches only SHA-256(C). The check number is computed on the devices from C and both public keys. Even a compromised relay cannot pair itself in: it would have to substitute keys so that both check numbers still match, and without C it cannot search for such keys.
- **No camera available.** The phone page also accepts a 10-character code typed by hand, shown under the QR (Crockford base32, 50 bits). It is protected by the same 120 s expiry, single use and attempt limit, and by the check number.

### 4.2 Remembered pairing (no QR)
- The phone page can be bookmarked or added to the home screen. When it opens, it authenticates to the relay with its device key (§5.2) and joins its PairingDO.
- The desktop does the same when the game starts and a pairing exists. This happens only **after the menu is shown**, never blocking startup.
- When both are present in the PairingDO, the desktop starts the WebRTC connection. The phone shows "Connected to 'Desktop'"; the desktop shows a small 📱 status chip.

### 4.3 Unpairing
- **Settings → Phone controller → Paired devices** lists name, date paired and last used, each with **UNPAIR**, plus **UNPAIR ALL**. The phone page has the same list.
- Unpair, on either device, deletes the local pairing at once and asks the relay to revoke it. The PairingDO marks the record revoked, closes both sockets and refuses everything for that pairing from then on.
- Offline unpairing is remembered locally and sent when next online. The local key material for that pairing is gone immediately.
- Pairings unused for 90 days expire at the relay (DO alarm).

## 5. Security model

### 5.1 Identities
- **Device key.** Each browser creates an ECDSA P-256 key pair with WebCrypto on first use of a network feature. The private key is **non-extractable** and stored in IndexedDB. Page script can sign with it but can never read or export it.
- The public key, a random `deviceId` and an editable name ("Desktop", "Phone (Safari)") form the identity. No account, e-mail or personal data is involved.

### 5.2 Authentication to the relay
1. On connect, the relay sends a random 32-byte nonce.
2. The device returns `sign(nonce ‖ relayOrigin ‖ deviceId)`.
3. The relay verifies the signature against the public key in the pairing record (or, for a new offer, the key supplied with it).
- The authenticated socket gets an in-memory session ticket (10 minutes, renewed while connected). It is **never written to storage**. There are no bearer tokens in `localStorage`.

### 5.3 Binding the peer-to-peer link to the paired phone
- WebRTC encrypts the DataChannels with DTLS. Each side's DTLS certificate fingerprint is inside its SDP.
- **(Refined) Every SDP offer and answer is signed with the sender's device key.** The receiver verifies the signature against the public key it accepted during pairing (confirmed by the check number) before applying it. The encrypted channel is therefore bound end to end to the paired phone's key. A relay that tampered with signalling would break the connection, not take it over.
- ICE candidates are not signed. A forged candidate can only point the connection somewhere that cannot complete the DTLS handshake with the pinned fingerprint.

### 5.4 Only the authorised phone can steer
The desktop accepts gameplay input only when all of these hold:
1. It arrives on the `input` DataChannel of the connection whose SDP was signed by the paired phone (or, in the WebSocket fallback, carries a valid MAC, §6.4).
2. That phone currently holds the **control lease**. There is one lease per desktop session; the first authenticated phone gets it. A second paired phone connects as "In use by 'Phone A'" and cannot steer until the desktop switches the lease in Settings.
3. The packet decodes as a well-formed input packet (8 bytes, type 1, epoch = current), is newer than the last one by sequence number, and its values are clamped to −1…1. Anything else is dropped and counted.
4. After any (re)connection, held buttons are ignored until the phone has sent one neutral packet (stick centred, no buttons), so a reconnect can never resume a stuck FIRE.

Also:
- The phone can send only the 8-byte input packet and a short list of control messages (§6.3). It has no way to reach menus, quit, settings, upgrades or saves.
- The desktop's own keyboard, mouse and gamepad stay active alongside the phone, as the architecture specifies.

### 5.5 Threats and mitigations

| Threat | Mitigation |
|---|---|
| Someone photographs or later reuses the QR | Single use, 120 s expiry, consumed on first redeem. After pairing it is worthless. |
| Someone scans the QR before the player's phone does | The desktop must confirm the 4-digit check number. The attacker's phone shows a number the player never sees; the player's phone then fails to redeem ("Code already used") and the player cancels. |
| Guessing pairing codes | 128-bit codes (50-bit typed codes, 120 s, at most 5 attempts per offer), plus per-IP rate limits on redeem. |
| Compromised or malicious relay | Can deny service and see metadata (pairing ids, timing). Cannot learn the code, pair itself in (§4.1), take over the peer-to-peer link (§5.3) or inject fallback input (§6.4). |
| Stolen or lost phone | Unpair from the desktop. Revocation is immediate at the relay, and the live connection is closed. |
| Replay of input packets | DTLS prevents replay on the peer-to-peer path. Fallback packets carry a 32-bit counter under the MAC. |
| Another website talks to the relay | The Worker accepts WebSockets only from the game's origins (production, staging and preview pattern). Every operation also needs a device-key signature. |
| Injected script on the game page | No secrets are readable (non-extractable keys, no stored tokens). A Content-Security-Policy (P7) restricts scripts and connections. |
| Phone's local IP address exposure | Browsers replace local IPs with mDNS names in candidates. Signalling is forwarded only between the two paired devices and is never stored or logged. |
| Old cached client with a different protocol | Every relay and control message carries `v` (protocol version). A mismatch gives "Update available" rather than a broken session. |

### 5.6 Data held by the relay
- **Stored:** pairing records (public keys, random device ids, device names, created and last-used dates, revoked flag).
- **Transient:** open offers (120 s), per-IP rate-limit counters (minutes).
- **Never stored:** pairing codes (only their hash, for 120 s), SDP, ICE candidates, input, game state or IP addresses beyond the rate-limit window. Worker logs exclude message bodies.

## 6. Communication protocol

### 6.1 Relay WebSocket (`wss://<relay>/v1/ws`)
JSON messages, each with `v: 1` and a type `t`. Client → relay:

| `t` | Fields | Purpose |
|---|---|---|
| `auth` | `deviceId, sig` | Answer to the nonce challenge |
| `offer.create` | `h, pub, name, sig` | Desktop opens a pairing offer (`h` = SHA-256 of the code) |
| `offer.redeem` | `h, pub, name, sig` | Phone claims an offer |
| `offer.confirm` / `offer.cancel` | `h, phoneKey, sig` | Desktop accepts or rejects after the check number |
| `join` | `pairingId` | Attach to the pairing's PairingDO |
| `signal` | `pairingId, kind: sdp\|ice\|restart, body, sig?` | Forwarded to the other device only (SDP signed) |
| `turn` | `pairingId` | Request 10-minute TURN credentials |
| `fwd` | `pairingId, data` (base64, ≤ 64 B) | WebSocket-fallback input and control (§6.4) |
| `lease` | `pairingId, holder` | Desktop assigns the control lease |
| `unpair` / `unpair.all` / `list` | `pairingId?` | Manage pairings |

Relay → client: `challenge {nonce}`, `ok`, `error {code}`, `offer.claimed {phoneKey, name}`, `offer.done {pairingId}`, `peer {present}`, `signal`, `fwd`, `turn {iceServers, ttl}`, `revoked`, `pairings [...]`.

- Keep-alive uses WebSocket protocol pings answered automatically by the Durable Object's hibernation auto-response, which costs nothing and keeps the object hibernated.

### 6.2 DataChannel `input` (unordered, `maxRetransmits: 0`)
The existing `src/input/remoteProtocol.js` packet, with the reserved bytes now used for the epoch:

| Bytes | Field |
|---|---|
| 0 | type = 1 |
| 1–2 | seq, uint16 LE, wraps; only newer packets are applied |
| 3 | stickX, int8 −127…127 |
| 4 | stickY, int8 −127…127, up positive |
| 5 | buttons: bit0 FIRE, bit1 EMP, bit2 PAUSE, bit3 BOLT |
| 6–7 | **(refined)** epoch, uint16 LE (always 1 in 2.1; was reserved) |

- **Rate.** 60 packets a second while a control is touched; 10 a second when idle. Every packet doubles as a keep-alive.
- **Mapping.** The phone's stick uses the same `stickVector` curve, radius, dead zone and sensitivity setting as the Phase 1 on-screen joystick, so movement feels identical and balance is unchanged.
- **Discrete controls.** FIRE hold, EMP, BOLT and PAUSE are edge-detected by `RemoteSource` exactly as now. PAUSE toggles pause and resume, like Esc and P.

### 6.3 DataChannel `control` (ordered, reliable), JSON

| Direction | `t` | Content |
|---|---|---|
| both | `hello` | `v, deviceId, role` (first message; checked against the pairing) |
| both | `hb` | heartbeat counter, once a second |
| desktop → phone | `status` | 10 Hz, read-only mirror for the controller display: health, shield, energy, EMP charge, ammo/reload, BOLT ready, phase (menu, playing, paused, levelUp, gameOver), lease holder |
| desktop → phone | `lease` | you are in control / in use by another phone |
| phone → desktop | `bye` | phone closing the page normally |

The `status` mirror only updates the phone's display (for example the EMP charge ring). It never feeds back into the simulation.

### 6.4 Fallback ladder and the WebSocket fallback
Tried automatically, as in architecture §5.2:
1. direct same-network;
2. STUN across the internet;
3. TURN (UDP, then TCP, then TLS on 443);
4. WebSocket forwarding through the PairingDO.
- **(Refined)** On step 4 the packets pass through the relay, so they are authenticated end to end with a MAC. During the signed SDP exchange each side also includes an ephemeral ECDH P-256 public key. Both derive an HMAC-SHA-256 key from that exchange (HKDF). Each fallback packet is the 8-byte input plus a 32-bit counter plus a 64-bit truncated MAC (16 bytes in all). The desktop drops any packet with a bad MAC or an old counter. The relay therefore cannot inject or replay input even on this path.
- The fallback sends input at 30 Hz plus on every change, to keep relay requests and latency bursts down.

### 6.5 Timeouts and heartbeats
- `RemoteSource` returns to neutral after **0.5 s** without a packet (existing behaviour).
- Heartbeat on `control` every 1 s. The link is **down** after 3 missed heartbeats, or when ICE reports `failed`, or `disconnected` for more than 2 s.

## 7. The phone controller page

- **Layout.** The Phase 1 touch layout and styles: floating joystick on the left; FIRE, EMP and BOLT on the right; a pause button at the top. The controller always uses the joystick (drag-to-steer needs to see the ship, which is on the other screen).
- **Status bar.** Connection state (Connected · direct / via TURN / via relay, round-trip time; Reconnecting…; Disconnected), the desktop's name, and a compact readout from `status` (health and shield bars, EMP charge ring, BOLT ready, ammo/reload).
- **Screen and orientation.** The Screen Wake Lock keeps the phone awake while connected. Landscape is recommended, with a rotate hint in portrait; the layout works in both. Full screen on the first tap where the browser allows it.
- **Haptics.** A short vibration on FIRE and BOLT where supported (Android). Cosmetic only.
- **States.** First pairing (check number) → connecting → in control / in use by another phone → paused (big RESUME button) → disconnected (RECONNECT button and what to check).
- **Offline.** `controller.html` and its files are added to the service-worker precache. Offline it opens and shows "No connection" instead of a browser error.

## 8. Desktop integration and disconnect handling

### 8.1 What is added to the existing UI (no menu redesign)
- **Settings panel.** One new row, **PHONE CONTROLLER**, with LINK PHONE (or the linked phone's name and state) and the paired-devices list. Settings is already reachable from the main menu and the pause menu.
- **Link panel.** An overlay in the same style as Settings: QR, countdown, typed code, then the check-number confirmation.
- **HUD.** A small 📱 status chip in the existing top-right button group, shown only while a pairing exists: green connected, amber reconnecting, grey not connected. T20 checks it at all 15 viewports.
- **Pause panel.** One extra status line when the pause was caused by a disconnect, plus **CONTINUE WITHOUT PHONE**.

### 8.2 Authority
- The simulation runs only on the desktop, which is the only page that loads the simulation code. The controller page's bundle contains no simulation or three.js; a build test asserts this.
- At runtime, the phone page never advances a tick: there is no stepper and no game state on that page.
- The phone's input reaches the simulation only through `RemoteSource` → `InputManager` → the per-frame `TickInput`. There are no other entry points.

### 8.3 Connection state machine (desktop)
```
 NOT_PAIRED ──LINK PHONE──► PAIRING ──confirm──► CONNECTING ──channels open──► CONNECTED
                                                    ▲                              │
                     retry (ICE restart, then       │      no packet 0.5 s:        │
                     full re-signal, backoff        │      phone input neutral     ▼
                     1, 2, 4, 8, 15, 30 s)          │                           STALLED
                                                    │      no packet 1.5 s during │
                              RECONNECTING ◄── link down (3 s / ICE failed) ── play: AUTO-PAUSE
                                    │
                         2 minutes without success
                                    ▼
                              DISCONNECTED (pairing kept; RECONNECT on either device)
```
- **During a mission.** Phone input goes neutral at 0.5 s. The game pauses at 1.5 s through the existing pause (timers, ticks and the fixed-step accumulator freeze as they already do). The pause panel says "Phone controller disconnected — reconnecting…".
- **The player can always continue.** CONTINUE WITHOUT PHONE resumes immediately with keyboard, mouse or gamepad. Reconnection continues in the background, and a reconnected phone takes the lease again.
- **Safe reconnection.**
  - The phone must authenticate again; signed SDP is required again.
  - It gets the lease back only if it is the same paired phone and nobody else holds it.
  - Held buttons are ignored until it sends a neutral packet (§5.4).
  - The game **stays paused** until the player resumes, from either device. A reconnect never resumes play by itself.
- **In menus.** A disconnect only changes the status chip; nothing is paused.
- **Desktop tab hidden.** The existing auto-pause applies (T22g). The phone shows "Paused on computer".

## 9. Standalone and offline guarantees

- `session-link` is never loaded at startup.
  - With no pairing, it loads only when the player opens LINK PHONE.
  - With a remembered pairing, it loads after the menu is visible.
- Every relay attempt times out after 5 s and backs off silently. There are no error dialogs and no console errors.
- **Offline or relay unreachable.** The game is exactly Phase 1/2.0. The Settings row shows "Phone controller unavailable offline", and LINK PHONE is disabled with that reason.
- **Service worker.** The relay origin is cross-origin and is never cached (the existing rule). The controller page is precached.
- **The existing suite (T01–T28) also runs with the relay blocked (T27).** It must give identical results with no added startup time.

## 10. Hosting requirements and costs

### 10.1 What is needed

| Item | Where | Cost |
|---|---|---|
| Game hosting | Vercel, unchanged (the new `controller.html` is a static file in the same build) | No change |
| Relay Worker + 3 Durable Object classes | Cloudflare account; `relay/` folder deployed with Wrangler; staging and production Workers | Free plan: $0. Paid plan: $5/month (P1) |
| TURN/STUN | Cloudflare Realtime: one TURN key; secret stored as a Worker secret | STUN free; TURN free up to 1,000 GB/month |
| Relay address | `*.workers.dev` (P3) | Free |
| Game configuration | Vercel environment variable `VITE_RELAY_URL` (production and preview values) | Free |
| Development tools | `wrangler` as a dev dependency (local relay for tests); `qrcode-generator` runtime dependency (P4) | Free |

### 10.2 Usage estimates
- **Signalling per session:** about 1 connection plus 30–60 messages per device: authentication, join, SDP and a handful of ICE candidates. Pairing adds about 10.
- **Keep-alive:** WebSocket protocol pings, which are free and don't wake the object.
- **Peer-to-peer input (steps 1–3):** never touches the relay.
- **TURN (step 3):** about 25 MB per hour of play (architecture §5.2). 1,000 GB covers about 40,000 relayed hours a month.
- **WebSocket fallback (step 4):** at 30 Hz, about 108,000 incoming messages per hour of play.

### 10.3 Estimated monthly cost

| Scenario | Workers / Durable Objects | TURN | Total |
|---|---|---|---|
| Development and local testing | none (local `workerd`) | none | **$0** |
| Staging + early use on the **free plan** (up to about 1,000 controller sessions a day, little fallback traffic) | within 100,000 requests/day and 13,000 GB-s/day | within free 1,000 GB | **$0** |
| Public launch on **Workers Paid** (recommended) | 1 M requests and 400,000 GB-s included; WebSocket messages billed 20:1, so one hour of fallback ≈ 5,400 billed requests | within free 1,000 GB for about 40,000 relayed hours | **$5/month** |
| Heavy growth example: 2,000 hours of fallback play and 50,000 TURN hours a month | about 11 M billed requests → about $1.50 over the included 1 M; duration up to about $6.50 (see caveats) | 1,250 GB, about 250 GB over the free tier → about $12.50 | **about $19–26/month** |

Caveats:
- **Duration while forwarding fallback traffic.** Cloudflare doesn't bill a Durable Object for duration while it is idle and eligible to hibernate. With packets arriving 30 times a second, it may count as active the whole time. As an upper bound: 128 MB × 1 hour ≈ 460 GB-s per hour of fallback play. That gives about $6.50 in the heavy example (about 920,000 GB-s, minus 400,000 included, at $12.50 per million). On the free plan it means at most about 28 hours of fallback play a day before the 13,000 GB-s daily limit. Step 2.1f will measure the real figure.
- On the free plan, the daily limit is the constraint. Heavy use of the WebSocket fallback could reach it, after which new relay requests fail for the rest of the day. The game itself is unaffected; the controller would report it can't connect. This is the main reason to recommend the $5 plan before a public launch.
- Prices are from Cloudflare's current pricing pages ([Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/), [Workers](https://developers.cloudflare.com/workers/platform/pricing/), [Realtime TURN](https://developers.cloudflare.com/realtime/turn/faq/)) and should be rechecked when the account is created.
- Nothing is charged by Vercel beyond the existing plan.
- I won't create accounts, keys or paid plans; each needs your go-ahead (P1–P2).

## 11. Delivery steps and tests

### 11.1 Steps
All of steps 2.1a–2.1e run locally, with no account. Step 2.1f is the only one that needs infrastructure.

| Step | Work | Exit criterion |
|---|---|---|
| 2.1a | Device keys, signing, check number, protocol messages and packet epoch; client relay interface (`connect`, `authenticate`, `send`, `onMessage`) | Unit tests for codes, hashing, SAS, signatures, packet encoding, MAC and counter |
| 2.1b | Relay Worker: OfferDO, PairingDO, DeviceDO, Origin check, auth, rate limits, revocation, 90-day expiry, signalling and fallback forwarding; TURN-credential endpoint (mocked locally) | Protocol tests against the local relay (`wrangler dev`/Miniflare), including every refusal path |
| 2.1c | WebRTC link: DataChannels, signed SDP, ICE restart, fallback ladder, heartbeats, state machine | Two-page tests: connect, drop, restart, fall back to WebSocket |
| 2.1d | `controller.html`: touch controls, status bar, Wake Lock, all states; precache | Controller tests at phone viewports; bundle has no sim or three.js |
| 2.1e | Desktop: Settings row, link panel, paired devices, HUD chip, lease, disconnect pause, CONTINUE WITHOUT PHONE, CSP header | Full suite + new tests below, 0 failures; report to you |
| 2.1f | **After your approval of P1–P7:** create the Worker(s) and the TURN key, deploy staging, set `VITE_RELAY_URL`, run the tests against staging, then production | TURN path verified on real infrastructure; real-device checklist |

### 11.2 New automated tests
Playwright with two or three browser contexts, the desktop and emulated phones, and a local relay:

| Test | Checks |
|---|---|
| T29 Pairing | QR URL opens the controller; check numbers match on both; confirm creates the pairing; cancel and timeout store nothing; typed-code path; remembered pairing reconnects after reloading both pages with no QR |
| T30 Security refusals | Expired code; reused code; 6th attempt; unconfirmed pairing cannot connect or send; wrong-origin socket refused; unsigned or wrongly signed SDP refused; revoked phone refused and disconnected at once; a second paired phone cannot steer without the lease; malformed, old-sequence and wrong-epoch packets dropped; fallback packets with a bad MAC or replayed counter dropped; old protocol version gets "Update available" |
| T31 Controls | Stick in 8 directions, FIRE hold, EMP, BOLT and PAUSE from the phone produce the same simulation effect as the same input from the local touch controls (compared by state hash over fixed ticks); desktop keyboard still works alongside |
| T32 Authority | The phone page has no simulation (no ticks, no game state) during a whole mission; only the desktop advances ticks |
| T33 Disconnects | Closing the phone page, taking it offline, or killing the relay: neutral within 0.5 s, auto-pause within 1.5 s, CONTINUE WITHOUT PHONE works, reconnection restores control without stuck FIRE, the game stays paused until resumed; relay restart mid-session |
| T34 Fallback ladder | Forced relay-only ICE (TURN, after deployment) and forced WebSocket fallback (locally) both deliver input; the measured input-to-tick latency is reported for each path |
| T35 Standalone | T27 extended: relay blocked, the menu shows "unavailable", no startup delay, no console errors; offline controller page shows "No connection" |
| T20 additions | New Settings row, link panel and HUD chip fit at all 15 viewports, contrast and touch-size rules included |

The existing T01–T28, all six restoration scenarios and the offline tests are rerun unchanged.

### 11.3 Real-device checklist (added to the Phase 1 acceptance list)
- An iPhone (Safari) and an Android phone (Chrome) as controllers on the same Wi-Fi, and on mobile data (exercises STUN/TURN).
- Screen lock and app switching on the phone mid-mission: auto-pause and reconnect.
- Perceived input delay on each path.
- Unpairing from each side.

## 12. Risks and limitations

1. **iOS storage cap.** Safari may delete a site's script-written storage, IndexedDB included, after 7 days without a visit, unless the page was added to the home screen. A phone not used for a week may therefore need to scan a new QR. The desktop then shows the old pairing as "not seen recently" with UNPAIR.
2. **Networks that block everything but HTTPS.** TURN over TLS on 443 usually passes. If even that fails, the WebSocket fallback adds about 20–80 ms. If the relay is unreachable, the phone controller is unavailable, and the game is unaffected.
3. **Latency** is not suitable for competitive precision on the fallback paths. The status bar shows the path and round-trip time so the player understands why.
4. **TURN is verified only after deployment.** The local tests cover direct and WebSocket paths; TURN needs the real service (step 2.1f).
5. **Preview deployments share the staging relay** (P5). The protocol version keeps mismatched builds apart.
6. **One controlling phone per desktop session** in 2.1. A second phone sees "in use". Co-op is out of scope.
7. **Desktop keys are per browser profile.** Clearing site data or switching browser needs a new pairing.

## 13. Order of work after approval
1. You review this plan.
2. I implement steps 2.1a–2.1e locally and report the results, with no account and no cost.
3. With your go-ahead on P1–P7, you create the Cloudflare account and the TURN key (or approve my creating them through a token you provide securely). I then deploy staging, run the infrastructure tests (2.1f), and report again before production.
