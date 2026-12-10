# Phase 2: Dual-Mode Play and Device Handoff (architecture proposal)

Status: **proposal, awaiting review. Nothing in this document has been implemented.**
Branch: `feature/cosmic-defender-upgrade`. `main` is unchanged.

## 1. Goals

| Goal | Meaning |
|---|---|
| Mode A: phone as controller | The desktop runs and shows the game. The phone pairs by QR code and shows a controller (joystick, FIRE, EMP, BOLT, PAUSE). |
| Mode B: phone as main screen | The phone runs the whole game itself, with the Phase 1 mobile interface. It is not limited to controller functions. |
| Handoff | A mission moves between desktop and phone, in either direction, without restarting. Everything in §6 is kept. |
| Failure scenario A | The monitor fails but the desktop keeps running. **First priority.** |
| Failure scenario B | The desktop crashes or shuts down. **Investigated here, not implemented yet** (§9). |

## 2. Where the code is today (facts that shape the design)

- **Game state** is one mutable object `G` (`src/core/state.js`). Some state does not live in `G`:
  - Enemy, bullet and power-up positions live only in three.js mesh positions (`e.mesh.position`).
  - Timers are closures inside `GameClock` (`clock.after(1, () => showLvlUp(...))`), so they can't be serialised.
  - Randomness uses `Math.random()` with no seed. Run time uses `Date.now()`, which is wall-clock time.
- **Simulation and rendering are interleaved** in one loop (`src/game/loop.js`). Each frame moves the meshes and draws.
- **Input is already separated.** `InputManager` merges keyboard, mouse, touch, gamepad and a `RemoteSource` into one player-input shape.
  - The remote wire format (`src/input/remoteProtocol.js`) is already defined and unit-tested: an 8-byte packet with a sequence number, stick X/Y and FIRE, SPECIAL, PAUSE and SECONDARY bits.
  - Stale or out-of-order packets are dropped, and controls return to neutral after 500 ms of silence.
- **Saves** are per device (`localStorage`, key `cd_v3`).
- **Hosting:** the game is a static site on Vercel. Vercel's serverless functions cannot keep a WebSocket server running (to be confirmed against Vercel's current docs before we commit). So the pairing and relay service needs a separate host (§8, decision D1).

What this means:
- **A snapshot can't be taken today.** It would miss enemy positions, timers and the random-number state. Step 1 of the work separates session state from rendering (§3).
- **The input layer already fits Mode A**, so little has to change there.

## 3. Layers

```
┌──────────────────────────────── one browser tab ────────────────────────────────┐
│                                                                                 │
│  Devices ──► Input sources ──► InputManager ──► Control arbiter ──► InputFrame  │
│  (keys, touch, pad, remote)                     (who may steer)        │        │
│                                                                        ▼        │
│                                   ┌──────────────── Session core ───────────┐   │
│                                   │ SessionState (plain data, serialisable) │   │
│                                   │ step(state, input, dt): fixed 60 Hz     │   │
│                                   │ named timers, seeded random numbers     │   │
│                                   │ snapshot() / restore(), no three.js     │   │
│                                   └───────────────┬─────────────────────────┘   │
│                                                   │ read only                   │
│                                  Presentation ◄───┘                             │
│                                  (three.js scene synced by entity id, HUD,      │
│                                   particles, audio: cosmetic only)              │
│                                                                                 │
│  Session link (network): pairing, input in, snapshots and handoff messages      │
└─────────────────────────────────────────────────────────────────────────────────┘
```

1. **Session core.** A new `SessionState` holds every gameplay fact as plain data:
   - Player position and velocity, health, shield, energy, ammo, reload, special charge, bolt cooldown, upgrades and bonuses.
   - Enemies (id, type, position, health, speed, phase, shot timer, age, boss flag), bullets and power-ups.
   - Wave, kill quota, spawn timer, score, combo, combo timer, multipliers and their timers, flawless flags, and medals earned this run.
   - Game time and pending timers, stored as named events, e.g. `{ kind: 'bossSpawn', at: 412.9 }`.
   - The run's random seed and generator state.
   - The UI phase: `playing`, `paused`, `levelUp` (with the three offered upgrades), `bossWarning` or `gameOver`.

   The `step()` function is the existing gameplay code, changed to read and write `SessionState` instead of meshes. Gameplay rules and balance stay the same.
2. **Presentation.** Each frame it reads `SessionState`, creates or removes a mesh for each entity id, and copies positions across. Particles, hit flashes, camera shake and music are presentation-only. They are never sent between devices.
3. **Input and control arbiter.** Devices feed `InputManager` as they do today. A new arbiter decides which source is allowed to drive the player in this session (§5). Only that source's input reaches `step()`.
4. **Session link.** Network code for pairing, remote input, snapshots and handoff. The core never knows whether it is networked.

Each device runs exactly one of three roles:

| Role | Simulates | Renders | Sends input | Used by |
|---|---|---|---|---|
| **AUTHORITY** | yes, the only one | yes | its own local input | desktop in Mode A; phone in Mode B; whichever device holds the mission after a handoff |
| **CONTROLLER** | no | controller interface only | yes, to the authority | phone in Mode A |
| **STANDBY** | no | a status screen ("Mission is running on your phone", with a *Take back* button) | no | the device that gave the mission away |

Mode B needs no network at all. The phone is simply the authority, exactly as in Phase 1.

## 4. Session ownership model

- **Session:** one mission run. It has a random 128-bit `sessionId`, created when the mission starts.
- **Authority:** exactly one device. It holds an **epoch number** that starts at 1 and goes up by one on every handoff.
  - Every network message carries `sessionId` and `epoch`.
  - The relay stores the current epoch and drops any message with an older one. This "fencing" means a device that lost authority can never act on the mission again, even if it reconnects late.
- **Control lease:** exactly one input owner for the player. In Mode A this is the paired phone; otherwise it is the authority's own local input.
  - The lease carries a `controllerId` and the authority applies input only from the lease holder.
  - A second phone that pairs mid-mission becomes a **spectator** (it can see the status but cannot steer) until the first gives up control.
  - Local keyboard and mouse on the desktop stay active alongside the phone in Mode A. Two input devices on the **same** authority are merged by the existing `InputManager`. This is not two devices simulating.
  - Two-player co-op is out of scope, so a second ship is not supported.
- **Simulation runs only on the authority.** Controllers and standby devices never step the game. That rules out duplicated simulation.
- **Handoff is a two-phase commit** (§7), so at no moment can two devices both believe they are the authority. During the switch-over window, no device is simulating: the game is frozen.

## 5. Communication

**Transport.**
- **WebRTC DataChannel**, peer to peer, is the main link. It gives the lowest latency on the same Wi-Fi. It uses two channels:
  - `input`: unordered and unreliable, carrying the existing 8-byte packets about 60 times a second. A lost packet is simply replaced by the next one.
  - `control`: ordered and reliable, for the pairing handshake, leases, handoff messages, snapshots (JSON, compressed, roughly 5–30 KB) and heartbeats.
- **Relay service** (WebSocket):
  - Handles pairing and WebRTC signalling.
  - Forwards traffic when a direct peer-to-peer link can't be made, e.g. on restrictive or corporate networks.
  - Records the current authority and epoch for each session.
  - Stores the latest checkpoint for recovery (§9).

**Pairing (Mode A).**
```
Desktop (authority)                Relay                           Phone
 1. "Link phone" on menu/pause ──► create pairing {sessionId, pairSecret, expires 5 min}
 2. shows QR: https://<game>/?pair=<sessionId>.<pairSecret>
                                                 ◄── 3. phone opens URL (full game loads)
                                   verifies secret, issues deviceKey to both sides
 4. ◄──────── WebRTC offer/answer via relay ─────────────────────────►
 5. control lease → phone (controllerId)                          phone shows controller UI
 6. ◄═══════════ input packets (DataChannel, ~60 Hz) ═════════════════
```
- The QR link is single-use and expires after 5 minutes.
- Both devices store the resulting `deviceKey`, so the pairing is **remembered**. This is what makes the monitor-failure case possible (§7.2).
- No personal data is involved. The relay sees only random identifiers and game packets.

**Heartbeats.**
- Peers exchange a heartbeat every second over the `control` channel.
- A link counts as down after 3 missed heartbeats, or when the WebRTC connection drops.

## 6. What a handoff keeps

The snapshot is the complete `SessionState`. Every item on your list is a field in it, and each will have an automated round-trip test (§10).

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
| Timers and mission progress | game time, pending named timers with their remaining time, the UI phase (including an open level-up choice), mission time played, medals already earned this run, `isDaily` |

**Not kept,** because it is cosmetic: particles and explosions in flight, hit flashes, camera shake, and the music's playback position. On the new device, music starts again on the player's first tap, because browsers require a tap before audio can play.

## 7. Handoff protocol

### 7.1 Normal handoff (both devices working): desktop → phone, or phone → desktop
```
Old authority (epoch n)            Relay                         Target device
                                                ◄── 1. "Play here": REQUEST_HANDOFF (deviceKey)
 2. PREPARE: freeze sim at tick T,
    stop accepting input, UI phase → paused
 3. SNAPSHOT {sessionId, epoch n, tick T, state} ─────────────────────►
                                                                 4. load the full game if needed,
                                                                    restore(state), build meshes,
                                                                    check it (hash of the state)
                                                ◄── 5. READY {hash}
 6. COMMIT ─────────► relay records authority = target, epoch n+1
                      and rejects anything tagged epoch n
 7. → STANDBY ("Mission is running on your phone · Take back")
                                                          8. AUTHORITY(n+1): 3-2-1 countdown, resume
```
- **One owner at every step.** Until step 6 the old device is the authority, but it is frozen. After step 6 only the target is.
- **Abort.** If READY doesn't arrive within 10 s, or the state hashes don't match, the old authority aborts and resumes. Nothing is lost.
- **Duplicate input.** Input packets carry the epoch. During the freeze, input is ignored on every device. After the commit, old-epoch packets are dropped at the relay and at the new authority. The new authority starts from neutral controls, so a button held during the switch is not replayed.
- **Who asks:**
  - The phone (already paired) shows a *Play on this phone* button in its controller interface and on its standby screen.
  - The desktop has *Send to phone* in the pause menu and a keyboard shortcut. Phone → desktop is the same flow in reverse.
- **Mode after the handoff.** After desktop → phone, the phone runs the full Phase 1 mobile game (Mode B behaviour). After phone → desktop, the phone goes back to being the controller (Mode A) if the player wants. Otherwise the desktop uses its keyboard and mouse.
- **Expected pause:** about 0.5–2 s on Wi-Fi, plus the 3-2-1 countdown. If the phone has never loaded the game, add the time to download it (about 160 KB compressed plus three.js), unless it is already cached.

### 7.2 Scenario A: monitor fails, desktop still running (priority)
- **The QR code can't be scanned, because the screen is dead.** So this scenario **requires the phone to be paired before the failure.** There are two ways:
  - It is already the controller in Mode A, the expected setup.
  - It was paired in an earlier session (pairing remembered in §5) and the desktop is online.
- **Phone-initiated.** On the paired phone, *Play on this phone* runs the normal handoff (§7.1). The desktop is still running, so the snapshot is exact: **nothing is lost**.
- **Desktop shortcut.** It works with the screen off: the player presses `H` (*send to phone*). The paired phone vibrates and shows *Mission incoming — tap to continue*.
- **Auto-pause.** If the controller in Mode A loses its link to the desktop, the desktop pauses automatically. This is the same rule as hiding the tab, so the mission never runs on unattended.

### 7.3 Disconnection and recovery
| Event | Behaviour |
|---|---|
| Controller (Mode A) drops | Controls return to neutral after 500 ms, as they already do. The authority pauses after 1.5 s and shows "Controller disconnected". The phone reconnects with its `deviceKey`, gets the lease back and the game resumes after a countdown. |
| Authority loses the relay but keeps running | The game continues locally; a local game never needs the network. Peers show "Desktop unreachable". It re-registers with the relay when the network returns. The epoch is unchanged, so no conflict is possible. |
| Link drops during a handoff, before COMMIT | Abort: the old authority resumes. |
| Link drops during a handoff, after COMMIT | The target is the authority. The old device stays in STANDBY. If the target never actually resumes, *Take back* on the old device starts a new handoff from the target's last checkpoint (§9). |
| Phone screen locks or the tab is backgrounded | When it is the controller, the authority pauses (same as a drop). When it is the authority, its own game pauses, as Phase 1 already does. The controller page asks the browser to keep the screen awake (Wake Lock API) while it is in use. |
| Relay restarts | Live peer-to-peer links keep working. Sessions re-register their epoch, and the higher epoch wins. |

## 8. Infrastructure: decision needed (D1)

The static game stays on Vercel. The relay needs persistent WebSockets and a small amount of storage.

| Option | For | Against |
|---|---|---|
| **Cloudflare Workers + Durable Objects** (recommended) | One object per session gives one place for the epoch (the fencing above) and for checkpoint storage. Native WebSockets, runs worldwide, free tier is likely enough at this scale. | A new account and a second deployment. |
| Managed realtime (Ably, Pusher, Supabase Realtime) | No server code to write. | Checkpoint storage and epoch fencing need extra pieces; costs grow with message volume (60 Hz input). |
| Small Node server (Fly.io, Render) | Full control, simple code. | A server to run and keep alive; a single region adds latency far away. |

- A **TURN server**, used when direct peer-to-peer fails, is optional at first because the relay can forward instead. It can be added if testing shows many failed connections (e.g. Cloudflare Calls TURN or Twilio).
- Every option needs your account and may involve cost. I will not create accounts or services without your go-ahead.

## 9. Scenario B: desktop dies (investigation, not for implementation yet)

When the authority dies, every frame since its last snapshot is gone. Losing nothing at all would need a second copy of the simulation running somewhere else.

| Option | Loss on failure | Cost and effort | Notes |
|---|---|---|---|
| **B1. Checkpoints to the paired phone** | up to the checkpoint interval (proposed 1 s, plus at every wave change and level-up) | low; reuses the snapshot code | Only works if the phone is paired and connected at the time. The phone resumes from the checkpoint with a countdown. |
| **B2. Checkpoints to the relay** (Durable Object storage) | the same, about 1 s | low to medium | Recoverable from any paired device, even one that was offline at the time of the crash. About 10–30 KB per second while playing. |
| **B3. Cloud-hosted simulation** (the server is the authority; desktop and phone only render and send input) | none, as long as the server lives | high | The game logic must run headless on the server (possible after the §3 separation). Every input then takes a network round trip (30–100 ms), which changes how the game feels in solo play, and the server costs money for every running mission. |

- **Recommendation:** build B1 + B2 after Scenario A. Recovery then costs about one second of play and restores the exact state at the checkpoint (all of §6), not a fresh game.
- **B3 is only worth it** if losing nothing is a hard requirement. In that case I would prototype it and measure latency before committing to it.
- **Detection:** if the phone's heartbeat to the desktop stops, or the relay sees the desktop's connection close, the phone offers *Desktop lost — continue on this phone from 12:41:07 (wave 6, 1 s ago)?*. The epoch goes up, so a desktop that comes back can't overwrite the recovered run.

## 10. Testing plan (summary)

- **Unit tests:**
  - Snapshot → restore → snapshot gives an identical result.
  - Two copies restored from the same snapshot and stepped with the same inputs and seed stay identical for 600 ticks.
  - The epoch and lease rules, the handoff state machine (including abort paths) and the save-merge rules.
- **End-to-end** (two Playwright browser pages plus a local relay):
  - Mode A: pairing via the QR URL; joystick, FIRE, EMP, BOLT and PAUSE; input latency.
  - Handoff desktop → phone → desktop in the middle of a wave, during a level-up choice and during a boss warning. Each field in the §6 table is asserted.
  - Duplicate prevention: old-authority input after the commit has no effect; a second phone can't take control; only one page simulates at any moment.
  - Disconnects: closing the controller page, simulated offline mode, a relay restart, failure partway through a handoff.
  - Scenario A: the desktop page keeps running with its rendering hidden, and the handoff is started from the phone alone.
- The existing QA suite (T01–T24, T20 at 15 viewports) must stay at 0 failures after the §3 refactor, **before** any networking is added.

## 11. Saves and progress across devices

- Progress (`cd_v3`) is stored on each device. A run that finishes on the phone would otherwise count only on the phone.
- **Proposal:** each run has a `runId`. When a run ends, the finishing device writes the result locally and sends it to the paired device, which merges it.
- **Merge rules:**
  - Lifetime kills and boss kills: added once per `runId`, so a run is never counted twice.
  - Best wave and high score: the higher value is kept.
  - Medals: combined; nothing is ever removed.
  - Records: merged and de-duplicated by `runId`.
- This adds fields to the save but never changes or resets the existing ones. Settings stay per device.

## 12. Technical limitations

1. **Monitor-failure handoff requires a phone paired beforehand.** A dead screen can't show a QR code.
2. **Cross-device play needs the internet and the relay**, even on the same Wi-Fi. Browsers can't discover each other on a local network without a signalling service.
3. **Mode A latency:** expected 20–60 ms on the same Wi-Fi peer to peer, more through the relay or on mobile data. Phone-only play (Mode B) has no network latency.
4. **A handoff pauses play** for about 0.5–2 s plus a countdown. It is never invisible mid-frame.
5. **Cosmetic effects and the music position are not carried over.** Audio needs one tap on the new device.
6. **Screen shape.** A phone in portrait shows a different area than a desktop. The ship keeps its world position, but if that position falls under the phone's HUD or controls, the Phase 1 on-screen clamp moves it just enough to stay visible.
7. **Scenario B loses up to the checkpoint interval** (about 1 s) unless cloud simulation (B3) is built.
8. **iOS Safari** suspends background tabs and closes connections when the screen locks. The controller page keeps the screen awake while in use. If the phone locks anyway, the game pauses and reconnects.
9. **One player.** Two phones can't fly the same ship at the same time, and co-op is not in this phase.
10. **The desktop must be on a reachable URL** (the Vercel preview or production), not `localhost`, for a phone to load the game from the QR code.
11. **A new hosted service** is needed for the relay (decision D1), which brings an account, possible cost and monitoring.

## 13. Proposed delivery order (after approval)

| Step | Scope | Network? | Exit criterion |
|---|---|---|---|
| 2.0 | Separate session state from rendering: `SessionState`, entity ids, named timers, seeded random numbers, game time instead of wall-clock time, presentation sync, `snapshot()` / `restore()` | no | Existing QA 0 failures; unit tests restore identically; a mission can be restored in a reloaded tab |
| 2.1 | Relay service, QR pairing, remembered pairing, controller page (Mode A), control lease, auto-pause on disconnect | yes | Mode A end-to-end tests |
| 2.2 | Handoff in both directions (two-phase commit, epochs), standby screen, scenario A flows | yes | Handoff tests assert every §6 field; no duplicate simulation or input |
| 2.3 | Reconnects, checkpoints (B1, B2), recovery after the desktop is lost, save merge across devices | yes | Disconnect and recovery tests |
| 2.4 | B3 cloud-simulation spike and report (prototype and latency measurements only) | yes | Report for your decision |

## 14. Decisions needed before implementation

- **D1:** Which relay host (§8). Recommended: Cloudflare Workers + Durable Objects.
- **D2:** Scenario B scope. Recommended: checkpoint recovery (B1 + B2, up to about 1 s lost). B3 only as a later spike.
- **D3:** Remember pairings between sessions. Recommended: yes; it is required for scenario A.
- **D4:** Share run results with the paired device using the §11 merge rules. Recommended: yes.
