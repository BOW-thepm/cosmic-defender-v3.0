# Phase 2: Dual-Mode Play and Device Handoff (architecture)

**Revision 2, approved with D1–D6.** Step 2.0 (§14) is implemented and signed off, including the ship edge-clamp fix (`PHASE2_0_REPORT.md` §5.1). Step 2.1 is planned in `PHASE2_1_PLAN.md`, awaiting review. Steps 2.1–2.4 have not been implemented and no infrastructure has been created.
Revision 1 (`268cfd5`) was approved with decisions D1–D4 as recommended. This revision adds the refinements requested at that review:

| # | Refinement | Section |
|---|---|---|
| R1 | Compare Vercel WebSocket Functions with Cloudflare Workers + Durable Objects | §8 |
| R2 | WebRTC signalling, STUN, TURN, fallback and costs | §5.2 |
| R3 | Revocable pairing; QR codes carry no reusable secret; devices can be unpaired | §5.3 |
| R4 | Run IDs, duplicate protection, never overwriting a better record | §11 |
| R5 | The 2.0 restore test must restore a genuinely active mission | §10.1 |
| R6 | The game works normally offline and without the relay or the paired device | §12 |

Branch: `feature/cosmic-defender-upgrade`. `main` is unchanged.

Core principle: **the mission can move between screens without restarting, and only one device owns and simulates it at a time.**

## 1. Goals

| Goal | Meaning |
|---|---|
| Mode A: phone as controller | The desktop runs and shows the game. The phone pairs by QR code and shows a controller (joystick, FIRE, EMP, BOLT, PAUSE). |
| Mode B: phone as main screen | The phone runs the whole game itself, with the Phase 1 mobile interface. It is not limited to controller functions. |
| Handoff | A mission moves between desktop and phone, in either direction, without restarting. Everything in §6 is kept. |
| Failure scenario A | The monitor fails but the desktop keeps running. **First priority.** |
| Failure scenario B | The desktop crashes or shuts down. Checkpoint recovery (D2); cloud simulation only as a later prototype. |
| Standalone | Without the network, the relay or a paired device, the game is exactly the Phase 1 game (§12). |

## 2. Where the code is today (facts that shape the design)

- **Game state** is one mutable object `G` (`src/core/state.js`). Some state does not live in `G`:
  - Enemy, bullet and power-up positions live only in three.js mesh positions (`e.mesh.position`).
  - Timers are closures inside `GameClock` (`clock.after(1, () => showLvlUp(...))`), so they can't be serialised.
  - Randomness uses `Math.random()` with no seed. Run time uses `Date.now()`, which is wall-clock time.
  - The loop uses a variable time step (capped at 50 ms), so two runs fed the same input don't produce the same result.
- **Simulation and rendering are interleaved** in one loop (`src/game/loop.js`).
- **Input is already separated.** `InputManager` merges keyboard, mouse, touch, gamepad and a `RemoteSource`.
  - The 8-byte remote packet (`src/input/remoteProtocol.js`) has a sequence number, stick X/Y and FIRE, SPECIAL, PAUSE and SECONDARY bits.
  - Stale or out-of-order packets are dropped, and controls return to neutral after 500 ms of silence.
- **Saves** are per device (`localStorage`, key `cd_v3`). Lifetime kills and best wave are also saved when a run is quit (Phase 1, T22f).
- **Hosting:** the game is a static Vite build on Vercel.
  - three.js is bundled into the build; the only external request at startup is Google Fonts, which falls back to system fonts.
  - There is no server code today.

## 3. Layers

```
┌──────────────────────────────── one browser tab ────────────────────────────────┐
│                                                                                 │
│  Devices ──► Input sources ──► InputManager ──► Control arbiter ──► InputFrame  │
│  (keys, touch, pad, remote)                     (who may steer)        │        │
│                                                                        ▼        │
│                                   ┌──────────────── Session core ───────────┐   │
│                                   │ SessionState (plain data, serialisable) │   │
│                                   │ step(state, input): fixed 1/60 s ticks  │   │
│                                   │ named timers, seeded random numbers     │   │
│                                   │ snapshot() / restore(), no three.js     │   │
│                                   └───────────────┬─────────────────────────┘   │
│                                                   │ read only                   │
│                                  Presentation ◄───┘                             │
│                                  (three.js scene synced by entity id, HUD,      │
│                                   particles, audio: cosmetic only)              │
│                                                                                 │
│  Session link (optional, loaded on demand): pairing, input in, snapshots, handoff │
└─────────────────────────────────────────────────────────────────────────────────┘
```

1. **Session core.** `SessionState` holds every gameplay fact as plain data:
   - Player position and velocity, health, shield, energy, ammo, reload, special charge, bolt cooldown, upgrades and bonuses.
   - Enemies, bullets and power-ups, each with a stable id.
   - Wave, kill quota, spawn timer, score, combo, combo timer, multipliers and their timers, flawless flags, and medals earned this run.
   - Game time and pending timers, stored as named events (e.g. `{ kind: 'bossSpawn', at: 412.9 }`).
   - The random seed and generator state, the `runId`, and the UI phase: `playing`, `paused`, `levelUp` (with the three offered upgrades), `bossWarning` or `gameOver`.

   `step()` is the existing gameplay code, changed to read and write `SessionState` instead of meshes.
   - It runs at a **fixed 60 ticks a second**, so a restored copy behaves identically. Rendering interpolates between ticks so motion stays smooth on 90/120 Hz screens.
   - Gameplay rules and balance stay the same.
2. **Presentation.** Each frame it reads `SessionState`, keeps one mesh per entity id and copies positions across. Particles, hit flashes, camera shake and music are presentation-only and are never sent between devices.
3. **Input and control arbiter.** It decides which source may drive the player (§4). Only that source's input reaches `step()`.
4. **Session link.** All network code lives in a separate, lazily loaded module. The core never knows whether it is networked, and the game starts without it (§12).

Each device runs exactly one of three roles:

| Role | Simulates | Renders | Sends input | Used by |
|---|---|---|---|---|
| **AUTHORITY** | yes, the only one | yes | its own local input | desktop in Mode A; phone in Mode B; whichever device holds the mission after a handoff |
| **CONTROLLER** | no | controller interface only | yes, to the authority | phone in Mode A |
| **STANDBY** | no | a status screen ("Mission is running on your phone", with a *Take back* button) | no | the device that gave the mission away |

Mode B needs no network at all. The phone is simply the authority, exactly as in Phase 1.

## 4. Session ownership model

- **Session:** one mission run, with a random `sessionId` and a `runId` (§11), both created when the mission starts.
- **Authority and epoch:**
  - Exactly one device is the authority. It holds an **epoch number** that starts at 1 and goes up by one on every handoff or recovery.
  - Every network message carries `sessionId` and `epoch`.
  - The relay's session coordinator (§8) stores the current epoch and rejects anything older. A device that lost authority can therefore never act on the mission again, even if it reconnects late. This is called fencing.
- **Control lease:** exactly one input owner for the player.
  - In Mode A the lease belongs to the paired phone; otherwise to the authority's own local input.
  - A second phone becomes a **spectator** until the first gives up control.
  - The desktop's own keyboard and mouse stay usable alongside the phone in Mode A. They are merged by `InputManager` on the same authority; this is not two devices simulating.
  - Co-op and a second ship are out of scope.
- **Simulation runs only on the authority.** Controllers and standby devices never step the game.
- **Handoff is a two-phase commit** (§7). The coordinator switches the authority in one atomic step, and while it does so no device is simulating.

## 5. Communication

### 5.1 Channels

| Channel | Transport | Carries | Reliability |
|---|---|---|---|
| Signalling and coordination | WebSocket to the relay (§8) | pairing, authentication, WebRTC offer/answer and ICE candidates, epoch and lease changes, handoff commit, checkpoints, result mailbox | reliable |
| `input` | WebRTC DataChannel | 8-byte input packets, about 60 a second, each tagged with the epoch | unordered, no retransmit (a lost packet is replaced by the next) |
| `control` | WebRTC DataChannel | handoff PREPARE / SNAPSHOT / READY, heartbeats, run results | ordered, reliable |

- Snapshots are JSON, compressed in the browser (`CompressionStream`, gzip), about 5–30 KB.
- Heartbeats run every second on `control`. A link counts as down after 3 missed heartbeats, or when WebRTC reports the connection failed.

### 5.2 WebRTC connectivity: signalling, STUN, TURN and fallback (R2)

**Signalling.**
- WebRTC can't find its peer by itself. The two devices exchange an offer/answer (SDP) and ICE candidates through the relay WebSocket, using trickle ICE.
- The relay forwards signalling only between the two devices of an active, unrevoked pairing that have both authenticated (§5.3).
- The DTLS certificate fingerprints travel in the signed SDP, so the encrypted peer-to-peer link is bound to the paired devices.

**STUN.** It tells each device its public address, which enables direct links through most home routers.
- Cloudflare's STUN service is free and unlimited.
- On the same Wi-Fi, the devices usually connect over the local network without needing STUN at all.

**TURN.** When a direct link is impossible, a TURN server relays the packets. This happens with:
- symmetric or carrier-grade NAT, which is common on mobile data;
- networks that block UDP, such as corporate, hotel and some school networks;
- a VPN on one device.

Public estimates put this at roughly 10–20 % of connections, but it depends heavily on the audience. Phase 2.1 will measure our real rate.
- Proposed: **Cloudflare Realtime TURN**, on the same account as the relay.
  - The relay mints **short-lived TURN credentials** (10 minutes) through Cloudflare's API, only for authenticated paired devices.
  - The TURN API key stays server-side and never reaches the browser.
  - TURN is tried over UDP, then TCP, then TLS on port 443, which passes most firewalls.

**Fallback ladder** (each step tried automatically):

| Step | Path | Typical extra latency | Cost |
|---|---|---|---|
| 1 | Direct peer-to-peer, same network (host candidates) | ~1–10 ms | none |
| 2 | Direct peer-to-peer across the internet (STUN) | network RTT | none (STUN is free) |
| 3 | TURN relay (UDP → TCP → TLS 443) | +10–40 ms | Cloudflare: **$0.05 per GB** after **1,000 GB a month free** (shared with Cloudflare's SFU) |
| 4 | WebSocket relay through the session coordinator: the same packets, forwarded by the relay | +20–80 ms; ordered delivery can add bursts after loss | Durable Object requests and duration (§8.3) |
| 5 | No link: Mode A is unavailable | — | — |

**What step 5 means for the player.**
- The desktop shows "Phone controller can't connect on this network". Keyboard, mouse and gamepad keep working.
- The phone can still play its own game in Mode B. Handoff still works over the relay WebSocket (step 4), because a snapshot is a single message and doesn't need low latency.

**Cost estimate for TURN.**
- An input packet is 8 bytes of data. With UDP, IP, DTLS and SCTP overhead it is about 80–100 bytes, so 60 a second is about 6 KB/s.
- Including the small return traffic, one hour of Mode A play is roughly **25 MB through TURN**.
- The 1,000 GB free allowance therefore covers about 40,000 hours of TURN-relayed play a month.
- Beyond that, about **$0.0013 per relayed hour**. Handoff snapshots and heartbeats are negligible.
- If cost ever matters, input can be sent only when it changes, plus a 10 Hz keep-alive.

### 5.3 Pairing and its security (R3)

**Requirements:**
- A QR code never contains a reusable secret.
- A pairing can be revoked from either device and from the relay.
- Users can see and remove paired devices.

**Device identity.**
- On first use of a network feature, each browser creates an ECDSA P-256 key pair with WebCrypto. The private key is marked **non-extractable** and stored in IndexedDB, so page JavaScript can use it to sign but can never read or copy it out.
- The public key, a random `deviceId` and a user-editable device name ("Desktop", "Phone") are the device's identity.
- No account and no personal data are involved.

**Pairing flow (Mode A or *Link phone*):**
```
Desktop                                   Relay                                  Phone
1. "Link phone" ──► create pairing offer:
                    one-time code (128-bit random), expires in 120 s,
                    bound to the desktop's deviceId
2. shows QR: https://<game>/pair#<one-time code>
   (the code is in the URL fragment, which browsers never send to servers or put in referrers)
                                                                ◄── 3. phone scans; the full game loads;
                                                                    it sends {code, phone public key, name},
                                                                    signed with its key
                    4. code valid, unused and unexpired? → it is **consumed immediately**
5. ◄── "Pair 'Phone (Safari)'?" with a 4-digit check number
                                                                    ──► the same 4-digit check number
6. the player confirms on the desktop ──► pairing record stored:
                    {pairingId, desktop key, phone key, names, created, lastUsed, revoked:false}
```
- **What the QR holds:** a single-use code that expires after 2 minutes and is consumed on first use. A photo of the QR after pairing, or after 2 minutes, is worthless.
- **What it doesn't hold:** any session id, device credential or long-lived secret.
- **The check number** stops someone who scanned the code first from silently pairing in your place. You only confirm if the numbers match.
- **Brute force:** the relay rate-limits code redemption per IP address and per offer. Codes are 128-bit random, so guessing is not feasible.

**Authenticating later connections.**
- A remembered pairing is used by challenge and response:
  1. The relay sends a random nonce.
  2. The device signs it with its non-extractable key.
  3. The relay checks the signature against the pairing record and that the record is not revoked.
- No bearer token is ever stored in `localStorage`. The connection gets a short session ticket (10 minutes, renewed while connected) that is never written to storage.

**Revocation and unpairing.**
- **Settings → Paired devices**, on both devices, lists each pairing with its name, the date it was paired and when it was last used.
  - **Unpair** on either device asks the relay to revoke the record. The relay closes that pair's open sockets and refuses any further signalling, handoff or result delivery for it.
  - The other device shows "Unpaired" the next time it connects.
  - **Unpair all devices** is available too.
- **Offline unpairing:** a device that can't reach the relay forgets the pairing locally at once, and the revocation is sent when it is next online. Until then, the relay record is unusable from this device because its local key is deleted.
- **Expiry:** pairings unused for 90 days expire at the relay.
- **Clearing site data** on a device deletes its key, which ends the pairing from that side.
- **If a device is lost or stolen,** unpair it from the remaining device. The lost device can no longer take over missions or receive results.

**Trust decision (scenario A).**
- A paired device may request a handoff without a confirmation on the other screen. A broken monitor can't show a confirmation, so this is the point of pairing.
- Revocation is the safeguard. A handoff to a device also needs that device to be connected and authenticated at that moment.

## 6. What a handoff keeps

The snapshot is the complete `SessionState`. Each item below is asserted by the tests in §10.

| Required | Field(s) |
|---|---|
| Current wave | `wave`, `eLeft`, spawn timer, `bossSpawning`, `wTrans` |
| Player position | ship position and velocity (world units) |
| Health and shield | `hp`, `maxHp`, `shield`, `maxShield`, shield regeneration |
| Ammo and energy | `ammo`, `maxAmmo`, `reloading`, reload time left, `energy`, `maxEnergy` |
| Active weapons and abilities | ship type, `special` charge, bolt cooldown, rapid fire and its time left, pierce |
| Enemy positions and health | per enemy: id, type, position, health, speed, phase, shot timer, age, boss flag; also enemy bullets in flight |
| Score and combo | `score`, `combo`, `bestCombo`, combo timer, `sMult`, double score and its time left |
| Upgrades and power-ups | `fBonus`, `spdBonus`, `pierce`, `sRegen`, all upgrade effects; power-ups lying on the field, with type, position and age |
| Timers and mission progress | game time, pending named timers with their remaining time, the UI phase (including an open level-up choice with its three options), mission time played, medals already earned this run, `isDaily`, `runId`, random-generator state |

**Not kept,** because it is cosmetic: particles and explosions in flight, hit flashes, camera shake, and the music's playback position. Music restarts on the player's first tap on the new device, because browsers require a tap before audio can play.

## 7. Handoff protocol

### 7.1 Normal handoff (both devices working): desktop → phone, or phone → desktop
```
Old authority (epoch n)          Session coordinator (relay)         Target device (paired, authenticated)
                                              ◄── 1. REQUEST_HANDOFF (signed)
 2. PREPARE: freeze at tick T, ignore input, phase → paused
 3. SNAPSHOT {sessionId, epoch n, tick T, state, hash} ───────────────► (DataChannel, or relay WebSocket)
                                                                     4. load the full game if needed,
                                                                        restore(state), build meshes,
                                                                        recompute the hash
                                              ◄── 5. READY {hash}
 6. COMMIT(n → n+1) ──► atomically: authority = target, epoch = n+1; rejects anything tagged n
 7. → STANDBY ("Mission is running on your phone · Take back")
                                                                     8. AUTHORITY(n+1): 3-2-1 countdown, resume
```
- **One owner at every step.** Until step 6 the old device is the authority, but frozen. After step 6 only the target is. The commit is one operation inside the single-threaded session coordinator, so two commits can never both succeed.
- **Abort.** If READY doesn't arrive within 10 s, the hashes differ, or the commit is refused, the old authority resumes. Nothing is lost.
- **Duplicate input:**
  - Input is ignored everywhere during the freeze.
  - After the commit, old-epoch packets are dropped by the coordinator and by the new authority.
  - The new authority starts from neutral controls, so a button held during the switch is not replayed.
- **Who asks:**
  - The paired phone shows *Play on this phone* in its controller interface and on its standby screen.
  - The desktop has *Send to phone* in the pause menu and the `H` key.
  - Phone → desktop is the same flow in reverse.
- **Mode after the handoff.** After desktop → phone, the phone runs the full Phase 1 mobile game. After phone → desktop, the phone can return to being the controller.
- **Expected pause:** about 0.5–2 s on Wi-Fi, plus the countdown. Add download time if the phone has never loaded the game; after the first load it is cached (§12).

### 7.2 Scenario A: monitor fails, desktop still running (priority)
- **The phone must be paired before the failure,** because a dead screen can't show a QR code. It is either already the controller in Mode A, or remembered from earlier (§5.3) and connected now.
- **Phone-initiated.** *Play on this phone* runs the normal handoff. The desktop is still running, so the snapshot is exact and **nothing is lost**.
- **Desktop-initiated.** `H` works with the screen off. The phone vibrates and shows *Mission incoming — tap to continue*.
- **Auto-pause.** If the Mode A controller loses its link, the desktop pauses, the same rule as hiding the tab. The mission never runs on unattended.

### 7.3 Disconnection and recovery
| Event | Behaviour |
|---|---|
| Controller (Mode A) drops | Controls go neutral after 500 ms. The authority pauses after 1.5 s and shows "Controller disconnected — reconnect, or continue with keyboard/touch". The phone re-authenticates (§5.3), gets the lease back, and play resumes after a countdown. |
| Authority loses the relay but keeps running | The game continues locally; a local game never needs the network. Peers show "Desktop unreachable". It re-registers when the network returns, with the same epoch, so there is no conflict. |
| Link drops during a handoff, before COMMIT | Abort: the old authority resumes. |
| Link drops during a handoff, after COMMIT | The target is the authority and the old device stays in STANDBY. If the target never resumes, *Take back* recovers from the target's last checkpoint (§9). |
| Phone locks or the tab is backgrounded | As controller: the authority pauses. As authority: its own game pauses (Phase 1 behaviour). The controller page uses the Wake Lock API to keep the screen on while in use. |
| Relay WebSocket closes (restart, or a platform connection limit) | Live peer-to-peer links keep working. The client reconnects with backoff and re-authenticates; the session coordinator keeps the epoch in storage. |

## 8. Relay and coordination: Vercel WebSocket Functions vs Cloudflare Durable Objects (R1)

### 8.1 What the relay must do

1. **Paired sessions that persist.** Pairing records, revocations and the result mailbox must outlive any single connection.
2. **Connection lifecycle.** A desktop and a phone stay connected for whole missions (often 10–60 minutes) and must be routed to each other.
3. **Reconnection.** Clients reconnect after drops without losing the session's authority, epoch or lease.
4. **Coordination.** An atomic, serialised commit of authority, epoch and lease per session; this is the fencing in §4.
5. **Storage.** Checkpoints of 5–30 KB a second while playing (Scenario B), plus pairings and mailbox entries.
6. **Cost and operations** that make sense for a small game.

### 8.2 Comparison

| Requirement | Vercel WebSocket Functions (GA since 20 Oct 2026) | Cloudflare Workers + Durable Objects |
|---|---|---|
| Platform | Same project and domain as the game; preview deployments get the relay automatically; one dashboard. | A second platform and account. The relay deploys separately (Wrangler); previews need a shared staging relay or per-branch Workers. |
| Connection lifecycle | Each connection is a Function invocation and **closes when the function reaches its maximum duration** (Hobby 300 s; Pro/Enterprise up to 800 s generally available, with a longer option in beta). A 30-minute mission sees several forced reconnects per device. | A WebSocket attached to a Durable Object has no fixed time limit. With the **hibernation API** an idle object is evicted from memory and the socket stays open. |
| Routing two peers to each other | Vercel's docs warn that a reconnect may land on **a different instance**. The desktop's and phone's sockets can live in different instances, so every message between them needs an external pub/sub (e.g. Redis from the Vercel Marketplace). | Both sockets attach to **the same object** (one Durable Object per pairing/session), addressed by name, so forwarding is a local call. |
| Reconnection | Must be designed in from the start (Vercel recommends client backoff). Session state must live outside the function, e.g. in Redis. | Clients reconnect to the same named object; its state lives in the object's built-in storage. |
| Coordination and fencing | Needs atomic compare-and-set in the external store (Redis `WATCH`/`MULTI` or a Lua script). Correct, but it is extra code across two systems. | A Durable Object processes events one at a time, so the commit in §7.1 is an ordinary storage transaction in one place. Alarms handle pairing-code expiry and the 90-day cleanup. |
| Storage | External: Redis for live state, Blob or a database for checkpoints and the mailbox. | Built in (SQLite-backed storage per object). |
| Pricing (approximate, check before buying) | Same pricing as other Function invocations. Active CPU is billed only while processing messages, plus provisioned memory while instances are alive and invocation counts. **Plus the Redis provider's** per-command or monthly fee: input relayed through it at 60 Hz is about 216,000 publishes per device-hour. | Workers Paid is **$5 a month**, including 1 M Durable Object requests and 400,000 GB-s. Then $0.15 per million requests and $12.50 per million GB-s. Incoming WebSocket messages count 20:1 (60 Hz for one hour ≈ 10,800 billed requests). Outgoing messages and protocol pings are free. Hibernating objects aren't billed for duration. |
| Cost at our scale | Low, but split across two vendors; Redis cost grows with the WebSocket fallback (step 4). | Most likely within the $5 plan. Peer-to-peer traffic never touches the relay, which mostly sees signalling and heartbeats. |
| TURN | Separate provider (e.g. Cloudflare Realtime TURN anyway). | Same account: Cloudflare Realtime TURN and STUN. |
| Operations | One deploy pipeline and familiar dashboard, but three moving parts: functions, Redis and storage. | Two platforms, but the relay is one self-contained Worker with its own storage. |

### 8.3 Recommendation

**Cloudflare Workers + Durable Objects for the relay, with Cloudflare Realtime TURN/STUN. The game stays on Vercel.** The comparison supports this:
- Our hardest requirement is per-session coordination: one place that decides the authority and epoch atomically and sees both devices' sockets. A Durable Object *is* that place.
- On Vercel the same guarantee needs functions plus an external Redis plus external storage. Connections are also cut at the function's maximum duration several times per mission.
- The forced reconnects can be handled; our design reconnects anyway. But each one is a moment where coordination messages wait, and it adds load to Redis.

What Vercel would win:
- one platform, the same domain, and preview environments with no extra setup.

If you prefer a single platform, it is feasible: Vercel WebSocket Functions with Redis from the Marketplace for routing and fencing (`WATCH`/`MULTI` or Lua), and Vercel Blob for checkpoints. The client protocol in this document doesn't change; only the relay implementation does.

**Platform-independence.**
- The client talks to the relay through one small interface: `connect`, `authenticate`, `send`, `onMessage`, `commitAuthority`, `putCheckpoint`, `getMailbox`.
- The relay is covered by protocol-level tests, so it can be moved between platforms later.

## 9. Scenario B: desktop dies (checkpoint recovery, D2)

When the authority dies, everything since its last snapshot is gone. Losing nothing would need a second copy of the simulation running somewhere else.

| Option | Loss on failure | Cost and effort | Notes |
|---|---|---|---|
| **B1. Checkpoints to the paired phone** (chosen) | up to the interval: 1 s, plus at every wave change and level-up | low; reuses the snapshot code | Works if the phone is paired and connected at the time. |
| **B2. Checkpoints to the session coordinator** (chosen) | the same, about 1 s | low; Durable Object storage, with only the latest checkpoint kept | Recoverable from any paired device, even one offline at the time of the crash. |
| B3. Cloud-hosted simulation | none, while the server lives | high | Every input takes a network round trip (30–100 ms) and every running mission costs money. Prototype and measure only (step 2.4). |

**Detection.** If the authority's heartbeat stops and its relay socket closes, the paired device offers *Desktop lost — continue on this phone from the checkpoint (wave 6, 1 s ago)?*.

**Taking over.** Recovery commits a new epoch, so a desktop that comes back is fenced and goes to STANDBY with "This mission continued on your phone". The recovered mission keeps its `runId`, so results are counted once (§11).

## 10. Testing

### 10.1 Phase 2.0 acceptance: restoring a genuinely active mission (R5)

A player-only snapshot is not enough. The 2.0 restore test builds **real missions in progress**, using the existing QA hooks (fast-forward, spawn, collect, apply upgrade). It then checks that every live system survives the round trip.

**Fixtures:** each must be reached by real gameplay steps, not hand-written state.

| Fixture | Must contain at the moment of the snapshot |
|---|---|
| F1. Mid-wave combat | wave ≥ 3; ≥ 6 enemies of ≥ 2 types with different health; ≥ 5 player bullets and ≥ 3 enemy bullets in flight; ≥ 2 power-ups on the field; rapid fire active (time left), double score active (time left); combo ≥ 3 with its timer running; reload half-way; EMP partly charged; bolt on cooldown; ≥ 2 upgrades applied; shield regenerating after damage |
| F2. Boss warning pending | wave 5, the boss warning shown and the boss spawn timer pending (snapshot between the warning and the spawn) |
| F3. Boss fight | boss alive and damaged, boss bullets in flight, regular enemies present, nova power-up on the field |
| F4. Level-up choice open | wave cleared, the three offered upgrades on screen, the next wave's quota prepared |
| F5. Paused, and guide open from pause | the phase and the return path (Phase 1 T22b) |
| F6. Daily run | `isDaily`, the Viper, and an F1-like combat state |

**What is checked for each fixture:**
1. **Round trip.** `snapshot → JSON → reload the page → restore → snapshot` gives a **deep-equal** result, cosmetic fields excluded.
2. **Behaviour after restore.** Copy A is the original page, continuing. Copy B is a reloaded page restored from the snapshot. Copy C is a third page restored at a **different viewport** (desktop snapshot into 390×844 portrait).
   - All three get the same scripted 600-tick input sequence (10 s: steering, firing, EMP, bolt).
   - Their state hashes must match at every 60th tick.
   - This proves timers fire on the same tick (the boss spawns, the level-up appears), random drops match, and power-ups expire identically.
   - The only accepted difference is the Phase 1 on-screen clamp moving the ship on C (§13, limitation 6). That is checked separately: the ship moves by at most the clamp distance, and nothing else differs.
3. **Field assertions.** Every row of §6 has its own named assertion, so a failure names what was lost.
4. **Choices.** In F4 the restored page shows the same three upgrades. Picking one gives the same result as picking it on the original.
5. **Rendering.** After restore, the number of meshes per kind equals the number of entities per kind. The boss mesh exists in F3, the warning banner shows in F2, and a screenshot of the arena is not blank.
6. **No leakage.** Restoring into a page that already ran a different mission leaves none of its entities or timers behind (Phase 0, T13c).

**Pass bar for 2.0:** all fixtures pass the checks above, and the existing suite (T01–T24, T20 at 15 viewports) still has 0 failures.

### 10.2 Later steps

**Unit tests:**
- epoch and lease rules, the handoff state machine (including every abort path);
- pairing-code expiry and single use, signature checks, revocation;
- result merging (§11).

**End-to-end** (two or three Playwright pages and a local relay):
- Mode A: pairing via the QR URL and the check number; every control; latency.
- Each step of the fallback ladder, forced by blocking UDP and blocking TURN.
- Handoffs desktop → phone → desktop at fixtures F1–F4, with every §6 field asserted.
- Duplicate prevention: old-epoch input has no effect; a second phone can't steer; only one page simulates.
- Disconnects: closing pages, going offline, relay restarts, failure partway through a handoff.
- Scenario A started from the phone alone, with the desktop's rendering hidden.
- Scenario B recovery from a checkpoint.
- Unpairing on either side, offline and online.

## 11. Run results across devices (D4, R4)

**Run identity.**
- A `runId` (random UUID from `crypto.randomUUID()`) is created when a mission starts and travels inside the snapshot. A handed-off or recovered mission keeps it.
- A run result is a record: `{ runId, finishedOn: deviceId, finishedAt, epoch, ship, score, wave, kills, bossKills, medals[], isDaily, dailyDate }`.

**Who writes it.**
- Only the **final authority** of a run writes its result:
  - at game over, as now;
  - or when the run is quit, so the Phase 1 rule "kills count when you quit" is kept.
- A device in STANDBY or CONTROLLER never records anything for that run. This is enforced by the epoch: a result with an older epoch than the coordinator's latest for that run is ignored.

**Delivery.**
- The result is applied locally, put in an **outbox**, and sent to the paired device(s) over `control`. If they are offline, it goes through the coordinator's mailbox (kept 30 days).
- It leaves the outbox only after an acknowledgement.

**Merge rules.** Applying a result is **idempotent** and **monotonic**: applying it twice, in any order, from any device, gives the same save, and no "best" value ever goes down.

| Save field | Rule |
|---|---|
| `appliedRuns` (new) | list of applied `runId`s (the last 2,000, plus the date of the oldest). A result whose `runId` is listed is ignored. A result older than the oldest kept entry is also ignored, so pruning can't re-open a duplicate. |
| `totalKills`, `totalBossKills`, `gamesPlayed` | **added once**, only when the `runId` is new |
| `hiScore` | `max(local, result.score)`; never lowered |
| `bestWave` | `max(local, result.wave)`; never lowered |
| `achs` (medals) | union; never removed |
| `scores` (records list) | the result is inserted if its `runId` isn't already present, then the existing sort keeps the top 20. A worse run can't replace a better one; it only falls off the bottom. Old entries without a `runId` are kept and never touched by merges. |
| `dailyDate`, `dailyLast` | `dailyDate` is set when the result is a daily for that date and is never cleared. `dailyLast` for the same date keeps the higher score. |
| Ship unlocks | derived from `totalKills` and `bestWave`, so they follow automatically |
| `settings`, `lastShip` | per device; never merged |

**Guarantees:**
- No assignment ever copies a remote value over a local one, except through `max`, union or the idempotent add.
- A merge can therefore never overwrite a better personal record. A unit test applies random permutations and duplicates of result sets and checks every "best" field only ever stays the same or goes up.

## 12. Standalone operation (R6)

**Rule:** networking is an optional add-on. The game must boot, play and save exactly as in Phase 1 when any of these are missing: the internet, the relay, TURN, or the paired device.

| Situation | Behaviour |
|---|---|
| Offline at startup | The game loads from the browser's cache (below) and plays normally, Mode B on phones and keyboard/mouse/gamepad on desktop. *Link phone* and *Play on…* are shown as unavailable with "Offline". |
| Relay down or unreachable | Same as offline for network features. **Startup never waits for the relay:** the session-link module loads after the menu is shown, and each connection attempt times out silently after 5 s with backoff. |
| Paired device unavailable | Pairing stays remembered; the menu shows "Phone not connected". Nothing else changes. |
| Network lost mid-mission, desktop alone | Nothing happens to the game. |
| Network lost mid-mission in Mode A | The game pauses (§7.3) and offers reconnecting or continuing with keyboard/mouse/touch. |
| Network lost during a handoff | Before commit, abort and resume locally. After commit, §7.3. |
| Results can't be delivered | They wait in the outbox. The local save is already up to date. |

**Starting offline.** Today a refresh without network would fail to load the page.
- I propose a small **service worker** that precaches the built game (HTML, JS, CSS; three.js is already bundled). Once the game has loaded once, it starts and plays offline.
- Fonts fall back to system fonts, as they do today.
- **Updates:** a new version is downloaded in the background and applied at the next start, never mid-mission. A version number in every network message stops an old cached client from joining a session with an incompatible protocol; it shows "Update available" instead.
- The service worker is part of step 2.0, so the offline guarantee holds before any networking exists.

**Tests:**
- The full existing suite (T01–T24) also runs with all relay, STUN and TURN hosts blocked. It must give the same results, with no extra startup delay and no console errors.
- A reload test is run offline (Playwright offline mode) after one online load.

## 13. Technical limitations

1. **Monitor-failure handoff requires a phone paired beforehand.** A dead screen can't show a QR code.
2. **Cross-device features need the internet and the relay,** even on one Wi-Fi network. Browsers can't discover each other locally without a signalling service. Single-device play needs neither (§12).
3. **Mode A latency:** about 1–10 ms extra on the same Wi-Fi, more with TURN (+10–40 ms) or the WebSocket fallback (+20–80 ms). Mode B has none.
4. **A handoff pauses play** for about 0.5–2 s plus a countdown.
5. **Cosmetic effects and the music position are not carried over.** Audio needs one tap on the new device.
6. **Screen shape.** In portrait, the ship keeps its world position. If that falls under the phone's HUD or controls, the on-screen clamp moves it just enough to stay visible (only along the axis that is out of bounds).
7. **Scenario B loses up to about 1 s** unless cloud simulation (B3) is built.
8. **iOS Safari** suspends background tabs and closes connections when the screen locks. The game pauses and reconnects. Wake Lock keeps the controller screen on.
9. **One player** per mission; no co-op in this phase.
10. **QR links point to the deployed site,** not `localhost`, so the phone can load the game.
11. **Paired devices are trusted for handoff** without a confirmation on the other screen. Revocation is the safeguard (§5.3).
12. **Offline start works only after one online visit,** and needs the service worker.

**Standing requirements for 2.1 and later** (set at the Phase 2.0 review):
- **Portrait restoration** may adapt the ship's position to the new viewport, but must not unintentionally alter the rest of the mission state. T25 checks this one tick after every restore into a phone (every fact the ship's position cannot change within a tick must be equal), and every later handoff test must keep that check.
- **Slow devices** must stay controlled and predictable: no uncontrolled simulation catch-up. The step limits (at most 5 ticks and 0.25 s of real time per frame; time beyond that is dropped) are part of the contract. Handoff, reconnect and catch-up code must not bypass them, for example by replaying a backlog of ticks in one frame.

## 14. Delivery order

| Step | Scope | Network? | Exit criterion |
|---|---|---|---|
| 2.0 | `SessionState`, entity ids, named timers, seeded random numbers, game time instead of wall-clock time, fixed 60 Hz step with interpolated rendering, presentation sync, `snapshot()` / `restore()`, offline service worker | no | §10.1 passes; existing QA 0 failures; offline reload works |
| 2.1 | Cloudflare relay (Worker + Durable Object): pairing with keys, codes and check number; revocation UI; WebRTC with STUN/TURN and the fallback ladder; Mode A controller page; control lease; auto-pause | yes | Mode A and fallback-ladder end-to-end tests; standalone suite with the relay blocked |
| 2.2 | Two-phase handoff with epochs, standby screen, Scenario A flows | yes | Handoff tests at F1–F4 assert every §6 field; no duplicate simulation or input |
| 2.3 | Reconnects, checkpoints (B1, B2), recovery, result outbox, mailbox and merge | yes | Disconnect, recovery and merge-property tests |
| 2.4 | B3 cloud-simulation prototype and report only | yes | Report for your decision |

**Before step 2.1** I'll need you to create, or approve my creating, the Cloudflare account resources: a Worker, a Durable Object namespace and a TURN key. Their secrets are entered by you, never pasted into chat. Step 2.0 needs no infrastructure.

## 15. Decisions

| # | Decision | Status |
|---|---|---|
| D1 | Relay on **Cloudflare Workers + Durable Objects**, TURN/STUN from **Cloudflare Realtime**; the game stays on Vercel. Vercel WebSocket Functions + Redis is the documented alternative behind the same client interface (§8). | Approved in revision 1; confirmed by the comparison |
| D2 | Scenario B by checkpoint recovery (B1 + B2, about 1 s lost); B3 as a prototype only | Approved |
| D3 | Remembered pairings: device keys, single-use QR codes, check number, revocable from either side, 90-day expiry (§5.3) | Approved, refined |
| D4 | Result sharing with `runId`, idempotent and monotonic merge (§11) | Approved, refined |
| D5 | **New:** fixed 60 Hz simulation step with interpolated rendering (needed for identical restores) | For review |
| D6 | **New:** offline service worker in step 2.0 (needed for "works offline" after a refresh) | For review |

### Unresolved trade-offs

1. **Two platforms vs one.** Cloudflare gives better coordination but a second account, deploy and staging setup. Vercel would mean one platform but three moving parts (functions, Redis, storage) and connections cut at the maximum duration. Recommendation: Cloudflare, behind an interface that keeps a later switch cheap.
2. **Preview builds and the relay.** Vercel previews of feature branches would share one staging relay. The protocol version in every message keeps mismatched builds apart, but two previews testing different relay versions would need a per-branch Worker.
3. **Trust vs confirmation for handoff.** Not asking for confirmation on the other screen makes scenario A work, at the cost of trusting paired devices until they are revoked.
4. **Fixed time step (D5).** It changes the loop's internals. Gameplay speed stays the same, but frame pacing on 90/120 Hz screens relies on interpolation, which must be checked on real devices.
5. **Service worker (D6).** It enables offline start, but caching bugs can serve stale versions. Mitigations: updates applied only at startup, and the protocol version check.
6. **TURN rate and cost** are estimates until 2.1 measures real traffic. They are expected to stay inside the free allowance.
7. **Vercel limits** quoted here combine Vercel's own docs (functions end at the maximum duration; reconnects may reach another instance) with third-party reports of the exact limits. Recheck them if D1 is ever revisited.

## Sources

- Vercel changelog: [WebSocket support is now generally available](https://vercel.com/changelog/websocket-support-is-now-generally-available) (20 Oct 2026)
- Vercel docs: [WebSockets in Vercel Functions](https://vercel.com/docs/functions/websockets) (reconnect on maximum duration; `upgradeWebSocket`)
- Vercel KB: [Do Vercel Functions support WebSocket connections?](https://vercel.com/kb/guide/do-vercel-serverless-functions-support-websocket-connections.md) and [function duration limits](https://vercel.com/docs/functions/limitations)
- Third-party summaries of GA limits: [Ably: WebSockets on Vercel](https://ably.com/vercel/websockets-on-vercel), [Vercel WebSockets GA: reconnects, state and limits](https://findmilan.ca/blog/vercel-websockets-ga-reconnect-state-limits-guide)
- Cloudflare: [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing), [Durable Objects FAQ](https://developers.cloudflare.com/durable-objects/reference/faq)
- Cloudflare: [Realtime pricing (TURN/SFU)](https://developers.cloudflare.com/realtime/pricing/), [TURN FAQ](https://developers.cloudflare.com/realtime/turn/faq/)
