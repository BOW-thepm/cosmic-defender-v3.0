# Phase 2.1 execution plan: QR pairing and phone-as-controller

**Status: revision 2, approved with clarifications (P1–P7).** Revision 2 adds the three details requested at review: the full input protocol (§6.4–6.5), the recalculated relay costs with an efficient fallback (§10), and strengthened pairing (§4–5). Steps 2.1a–2.1e are implemented and tested locally (results: `PHASE2_1_REPORT.md`); no Cloudflare or other infrastructure has been created, and none will be until you authorise it. It builds on the approved architecture (`PHASE2_ARCHITECTURE.md` revision 2) and refines it where implementation detail was needed; changes are marked **(refined)** or **(revision 2)**.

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

The epoch exists in the link protocol but stays fixed at 1 (§6.4). Handoff (2.2) is what will increment it.

**Unchanged:**
- gameplay balance, speeds and the fixed 60 Hz simulation;
- the Phase 1 menu layout (pairing lives in the existing Settings panel);
- standalone and offline play.

## 2. Decisions (approved)

| # | Decision | Approved |
|---|---|---|
| P1 | Cloudflare account and plan | Free Cloudflare account. |
| P2 | TURN service | Later, after the payment requirements are confirmed with you. Until then the link uses direct/STUN and the relay fallback. |
| P3 | Relay address | The free `*.workers.dev` address for staging. |
| P4 | QR generator | The MIT-licensed `qrcode-generator` package, after dependency review (done: v2.0.4, MIT, no dependencies, no install scripts, no network or `eval`, 7.6 KB gzipped; only the matrix API is used and drawing is done by the game). |
| P5 | Relays | Separate staging and production relays. |
| P6 | Deployment credentials | Handled securely: you run the deploy after logging in to Wrangler, or save a scoped token through the secure form. Never pasted into chat. |
| P7 | Content-Security-Policy | Implemented (§8.4). |

No paid subscription, paid infrastructure or charge is authorised without your separate approval. No Cloudflare infrastructure is created or deployed until you explicitly authorise that step.

## 3. Components

```
 Desktop browser (AUTHORITY)                    Cloudflare (relay, no game logic)           Phone browser (CONTROLLER)
┌───────────────────────────────┐             ┌────────────────────────────────────┐    ┌───────────────────────────┐
│ game (unchanged sim, 60 Hz)   │             │ Worker /v1/offer /v1/pair (Origin) │    │ controller.html           │
│ InputManager                  │             │  ├ OfferDO  (per pairing code,     │    │  (no three.js, no sim)    │
│  ├ keyboard / mouse / gamepad │             │  │           120 s, single use)    │    │  joystick FIRE EMP BOLT ⏸ │
│  └ RemoteSource ◄── lease ──┐ │             │  ├ PairingDO (per pairing: record, │    │  status bar, Wake Lock    │
│ session-link (lazy-loaded)  │ │◄─ wss ─────►│  │   both sockets, signalling,     │◄──►│ session-link (same module)│
│  ├ device key (IndexedDB)   │ │  signalling │  │   lease, WS fallback forwarding)│wss │  ├ device key (IndexedDB) │
│  ├ relay client             │ │             │  ├ RateDO  (attempt limits per IP  │    │  ├ relay client           │
│  └ WebRTC peer ─────────────┼─┼─────────────┼──┼─ and per device key)            │    │  └ WebRTC peer            │
│      'input'  (8-byte pkts) ◄┘ │  DataChannels (DTLS, peer-to-peer or via TURN)   │    │                           │
│      'control' (JSON)          │◄────────────────────────────────────────────────────►│                           │
└───────────────────────────────┘             │ TURN credentials: later (P2)       │    └───────────────────────────┘
                                              │  minted with a server-side key     │
                                              └────────────────────────────────────┘
```

- **Game (desktop).** Unchanged simulation. A phone is one more input source (`RemoteSource`, now on input protocol 2, §6.4). It enters the simulation through the same per-frame `TickInput` sampling as the keyboard, so input timing obeys the D5 rules.
- **`session-link` module.** All network code, in one lazily loaded chunk. The game boots, plays and saves without it (§9).
- **`controller.html` (refined).** A separate, lightweight page for the phone: the existing touch-control module, the packet encoder and `session-link`, with no three.js and no simulation code. The architecture had the phone load the full game. A separate page loads faster on mobile data and makes "the phone never simulates" true by construction. Pairing keys live on the same origin, so 2.2 can reuse the pairing from the full game.
- **Relay.** One Cloudflare Worker with three Durable Object classes. It only authenticates, routes and stores pairing records; it never sees or runs gameplay. Its code lives in a new `relay/` folder in this repository. **(Revision 2)** The per-device DeviceDO is dropped: each device keeps its own pairing list in IndexedDB, and RateDO enforces the attempt limits (§5.5).

## 4. Pairing flow

**(Revision 2)** Pairing is now an authenticated key exchange (AKE) with proof of possession of both device keys, mutual confirmation, and attempt limits. It replaces the simpler "redeem, then compare hash-based check number" flow of revision 1. Implementation: `src/net/pairingProtocol.js`.

### 4.1 Codes and what the relay sees
- **Pairing code C.** 16 random bytes (128 bits) from WebCrypto, shown as a QR code: `https://<game>/controller.html#p=<C in base64url>`. The code is in the URL fragment, so browsers never send it to any server, and it is not in referrers or logs.
- **Typed code (no camera).** 10 Crockford base32 characters (50 bits), shown as `ABCDE-FGHJK` under the QR. Typing is forgiving: lower case, spaces, hyphens, `O`→`0`, `I`/`L`→`1`.
- **Offer id.** The relay only ever sees `oid = base64url(SHA-256("cd-offer-id-v1" ‖ C))`. It cannot work back to C. It indexes the offer by `oid` and never learns the code.
- **Code key.** `Kc = HKDF(C, salt "cd-pair-v1", info "code-mac")`. Only the two devices that know C can compute it.

All transcripts are encoded with 4-byte length prefixes on every field (`tbytes`), so no two different field lists can produce the same signed bytes.

### 4.2 First pairing
```
Desktop (Settings → PHONE CONTROLLER → LINK PHONE)     Relay: OfferDO[oid]                     Phone
1. Load device key (non-extractable ECDSA P-256).
   C ← 16 random bytes; oid ← SHA-256(C).
   Connect /v1/offer/<oid>; relay sends nonce;
   desktop signs ("cd-relay-auth-v1", "offer:<oid>", nonce)
   with its device key (proof of possession) ──────►  2. Verify signature. Per-IP and per-desktop
                                                        limits (§5.5). Create offer: desktop key,
                                                        state OPEN, expires in 120 s.
3. Show QR + typed code + 120 s countdown.
                                                                                       ◄── 4. Camera opens the URL. Page loads
                                                                                           its own device key; derives oid
                                                                                           and Kc from C.
                                                   ◄── 5. Connect /v1/offer/<oid>, sign the relay's nonce
                                                        (proof of possession). Relay: offer OPEN,
                                                        unexpired, no other claimant, claims < 3?
                                                        → claimant = this phone; tell desktop "phone present".
                                                                                       ◄── 6. m1 = {phone key kP, name, platform,
                                                                                           ephemeral ECDH key eP, nonce nP}
                                                                                           sig_kP(T1), MAC_Kc(T1)
                                                        (forwarded unchanged; relay cannot verify MAC)
7. Desktop checks MAC_Kc(T1) (the phone knows C) and
   sig_kP(T1) (the phone holds kP). Either fails →
   "fail" to relay: failure counted, phone dropped.
8. m2 = {kD, name, platform, eD, nD, created}
   bound to SHA-256(T1); sig_kD(T2), MAC_Kc(T2) ──►  (forwarded)  ──────────────────────────► 9. Phone checks MAC and signature the same
                                                                                           way. Fail → abort, nothing stored.
10. Both: K = HKDF(ECDH(eD, eP), salt C, info SHA-256(T2)).
    Check number = HMAC(K, "cd-sas-v1") mod 10^6, shown as "123 456".
    Desktop: "Link this phone?"                                                         Phone: "Does your computer show
      Android phone · Chrome   key 3F9A-12C0-77B4                                            123 456?"  [IT MATCHES] [CANCEL]
      check number 123 456     [LINK PHONE] [CANCEL]                                     Shows the computer's name, platform
                                                                                         and key fingerprint.
11. Phone taps IT MATCHES → sends confirmPhone = HMAC(K, "cd-confirm-phone-v1" ‖ T2h)
12. Player taps LINK PHONE. Desktop checks confirmPhone (key confirmation: the phone holds
    the same K), builds the pairing record, signs it, sends confirmDesktop + record + sigD.
13. Phone checks confirmDesktop and the record (keys, names as shown), signs it, returns sigP.
14. Desktop → relay: complete {record, sigD, sigP}  ►  15. Relay verifies both signatures, that the record's
                                                        keys are the two authenticated sockets' keys, and
                                                        that the pairing id has never been used.
                                                        Creates PairingDO[pairingId] with the record.
                                                        Offer → USED (tombstone until it would have expired).
                                                        "paired" to both; sockets closed.
16. Both save the pairing locally (IndexedDB `cd-net`). The phone page opens the controller and connects (§6.3).
```
- **Cancel, timeout, wrong number, any failed check.** Nothing is stored on either device or at the relay. The offer is burned on cancel; a new QR has a new code.
- **Why a compromised relay cannot pair itself in.** It never sees C, so it cannot produce `MAC_Kc` for a key of its own (step 7 or 9 fails). If it swaps the ephemeral keys, K differs on the two sides, so the check numbers differ and key confirmation fails. If it swaps identity keys, the signatures no longer verify. The record it would store is signed by both devices, and the devices only trust the keys they verified in the handshake, never anything the relay returns.
- **Typed codes.** 50 bits is guessable offline only against a captured transcript; that capture is useful only within the 120 s life of the offer, and an online guess costs a relay claim (3 per offer, §5.5), and anything that gets through still has to pass both people comparing the check number.

### 4.3 Device identification
Each device is shown to the person on the other side as:
- **name**: a default from the platform ("Android phone", "Windows computer"), cleaned of control characters and markup, at most 40 characters;
- **platform**: OS and browser, from the user agent ("iPhone · Safari");
- **key fingerprint**: 12 hex digits of `SHA-256("cd-fingerprint-v1" ‖ public key)`, as `3F9A-12C0-77B4`;
- **paired** date and **last used** date.

The confirm step shows all of these plus the check number. The paired-devices list shows them plus the connection state. The device id used by the relay is derived from the public key (`SHA-256("cd-device-id-v1" ‖ key)`), so nobody can claim an id without holding the key.

### 4.4 Remembered pairing (no QR)
- The phone page can be bookmarked or added to the home screen. When it opens, it connects to `/v1/pair/<pairingId>`, signs the relay's nonce with scope `pair:<pairingId>`, and sends a fresh random **join nonce**.
- The desktop does the same when the game starts and a pairing exists, but only **after the menu is shown**, never blocking startup.
- The relay accepts only the two keys in the record, and nothing at all once the pairing is revoked. When both are present it tells the desktop, passing the phone's join nonce, and the desktop starts a new link (§6.3).

### 4.5 Unpairing and immediate revocation
- **Settings → PHONE CONTROLLER** lists each paired device (§4.3) with **UNPAIR**. The phone page has the same for its computer.
- Unpair on either device, in this order:
  1. **Locally, at once.** The live link is closed, `RemoteSource.endLink()` puts the controls to neutral, the link keys are discarded, and the pairing is deleted from IndexedDB. From this moment the device refuses any signalling or frame for that pairing, whatever the relay does.
  2. **At the relay.** `revoke` on the PairingDO marks it revoked, sends `revoked` to the other device, closes both sockets (code 4001) and keeps a tombstone, so the pairing id can never be used again. The other device deletes its copy when it receives `revoked` or is refused on its next connection.
- If the relay is unreachable, step 1 still applies; the revoke is queued and sent when next online. Since the desktop has already deleted the phone's key, the phone cannot steer in the meantime.
- Pairings unused for 90 days expire at the relay (Durable Object alarm) and leave the same tombstone.

## 5. Security model

### 5.1 Identities
- **Device key.** Each browser creates an ECDSA P-256 key pair with WebCrypto on first use of a network feature. The private key is **non-extractable** and stored in IndexedDB (`cd-net`, separate from the `cd_v3` progress save, which is never touched). Page script can sign with it but can never read or export it.
- The identity is the public key plus the name and platform shown to people (§4.3). No account, e-mail or personal data is involved.

### 5.2 Proof of possession
A device proves it holds its private key in four places, each with its own domain-separation label, so a signature for one purpose is useless for another:

| Where | Signed bytes | Verified by |
|---|---|---|
| Every relay connection | `"cd-relay-auth-v1" ‖ scope ‖ nonce` (scope `offer:<oid>` or `pair:<pairingId>`; 16-byte nonce from the relay, fresh per socket) | relay |
| Pairing handshake | `T1` / `T2` (§4.2) | the other device |
| Pairing record | `"cd-pair-record-v1" ‖ pairingId ‖ created ‖ both keys, names, platforms` | relay (both signatures) and both devices |
| Every link | link offer and answer (§6.3) | the other device |

There are no bearer tokens or session tickets. Nothing that grants access is stored anywhere but the non-extractable key.

### 5.3 Binding the peer-to-peer link to the paired phone
- WebRTC encrypts the DataChannels with DTLS. Each side's DTLS certificate fingerprint is in its SDP.
- The desktop's link offer (SDP included) is signed with its device key and contains the phone's fresh join nonce. The phone's answer is signed and contains the hash of the offer. Each side verifies against the key it accepted at pairing. The encrypted channel is therefore bound end to end to the paired keys, and an old offer cannot be replayed into a new connection.
- ICE uses **non-trickle** gathering (candidates are inside the signed SDP; gathering is capped at 2 s). No unsigned signalling is accepted.

### 5.4 Only the authorised phone can steer
The desktop applies gameplay input only when all of these hold:
1. It arrives on the `input` DataChannel of the **current** link (whose answer was signed by the paired phone), or as a fallback frame that verifies with the **current** link's phone→desktop key (§6.5).
2. That phone holds the **control lease** (the first connected paired phone; a second one sees "In use by …").
3. It is a well-formed protocol-2 packet with a sequence number above the last applied one (§6.4).
4. Since the link started, the phone has sent one packet with no buttons held (so a reconnect cannot resume a held FIRE).

The phone can send only input packets and a short list of control messages. It has no path to menus, quit, settings, upgrades or saves. The desktop's keyboard, mouse and gamepad stay active alongside.

### 5.5 Pairing-attempt limits

| Limit | Value | Enforced by |
|---|---|---|
| Offer lifetime | 120 s, then the offer is closed and refused | OfferDO alarm |
| Claims per offer | 3 phones may try; the 4th is refused and the offer burned | OfferDO |
| Failed handshakes per offer | 3 (bad MAC, bad signature, timeout, cancel); then burned | OfferDO, reported by the desktop |
| Claimants at a time | 1; a claimant has 30 s to complete the handshake | OfferDO |
| Single use | after success the offer is a tombstone; a second redeem gets "code already used" | OfferDO |
| Offer creation | 5 per desktop key and 10 per IP address per 10 minutes | RateDO |
| Redeem attempts | 10 per IP address per 10 minutes | RateDO |
| Pairing connections | 30 per IP address per 10 minutes | RateDO |
| Message size / rate | relay JSON ≤ 8 KB (64 KB for signalling), frames ≤ 256 B, ≤ 40 messages/s per socket; over the limit the socket is closed | OfferDO / PairingDO |

### 5.6 Threats and mitigations

| Threat | Mitigation |
|---|---|
| Someone photographs or later reuses the QR | 120 s, single use, then a tombstone. After pairing the code is worthless. |
| Someone scans the QR before the player's phone | Both screens show the other device's name, platform and fingerprint, and the check number; the player must confirm on both. The player's own phone gets "code already in use"; the player cancels. |
| Guessing codes online | 128-bit QR codes; 50-bit typed codes with 3 claims per 120 s offer and per-IP limits. |
| Guessing a code offline from a captured handshake | Only useful while the offer lives (120 s), and only for typed codes. |
| Compromised or malicious relay | Can deny service and see metadata (ids, timing, sizes). Cannot learn the code, pair itself in (§4.2), take over the link (§5.3), or inject, replay or reorder input (§6.5). |
| Stolen or lost phone | Unpair on the desktop: local revocation is immediate; relay revocation is immediate when online (§4.5). |
| Replay of input | DTLS replay protection on the DataChannel; strictly increasing sequence numbers per link; per-link MAC keys and strictly increasing counters on the fallback (§6.4–6.5). |
| Stale packets after reconnect or epoch change | Validity comes from the link (its channel or its keys), not from a number in the packet; old links' keys and channels are destroyed (§6.4). |
| Another website talks to the relay | WebSocket upgrades are accepted only from the game's origins (`ALLOWED_ORIGINS`); every operation also needs a device-key signature. |
| Injected script on the game page | No readable secrets (non-extractable keys, no tokens); Content-Security-Policy (P7, §8.4). |
| Phone's local IP address exposure | Browsers use mDNS names for local candidates; SDP is forwarded only between the two paired devices and is never stored or logged. |
| Old cached client with a different protocol | Every relay message and the `hello` control message carry `v`; a mismatch shows "Update available". |

### 5.7 Data held by the relay
- **Stored:** pairing records (public keys, names, platforms, created and last-used dates) and revocation tombstones.
- **Transient:** open offers (120 s, then a tombstone), rate-limit counters (10 minutes, in memory).
- **Never stored:** pairing codes, SDP, input, game state, IP addresses beyond the rate-limit window. Worker logs exclude message bodies.

## 6. Communication protocol

### 6.1 Relay endpoints
- `GET /v1/offer/<oid>` (WebSocket): pairing (§4.2), routed to OfferDO `oid`.
- `GET /v1/pair/<pairingId>` (WebSocket): remembered pairing, signalling, fallback frames, revocation, routed to PairingDO `pairingId`.
- `GET /v1/health`: `ok`, for monitoring.

Both WebSocket endpoints check `Origin`, apply the per-IP limits (RateDO), then hand the socket to the Durable Object, which uses the hibernation API. Keep-alive is a text `ping` every 30 s, answered `pong` by the hibernation auto-response without waking the object.

### 6.2 Relay messages (JSON, all with `v: 1`)

| Endpoint | Direction | `t` | Content |
|---|---|---|---|
| both | relay → client | `challenge` | `nonce` (16 bytes) |
| both | client → relay | `auth` | `pub, sig`; offer: `role`; pairing: `joinNonce` (phone) |
| both | relay → client | `ready` / `error` | `ready` with role and state; `error {code}` then close |
| offer | relay → desktop | `peer` | a phone has claimed the offer (`deviceId`) |
| offer | both | `msg` | opaque handshake body (m1, m2, confirmations, record signatures), forwarded to the other side |
| offer | desktop → relay | `fail` / `cancel` | failed handshake (counted) / burn the offer |
| offer | desktop → relay | `complete` | `record, sigD, sigP` (§4.2 step 14) |
| offer | relay → both | `paired` / `burned` / `expired` | outcome |
| pairing | relay → client | `peer` | the other device is present (to the desktop: with the phone's `joinNonce`) or `gone` |
| pairing | both | `signal` | signed link offer / answer (§6.3), forwarded |
| pairing | client → relay | `ice` | request ICE servers (STUN; TURN when configured) |
| pairing | client → relay | `revoke` | §4.5 |
| pairing | relay → client | `revoked` | the pairing is revoked; close and delete |
| pairing | both | binary | fallback frames (§6.5), forwarded unchanged |

### 6.3 Links
A **link** is one desktop–phone connection: one RTCPeerConnection, its two DataChannels, and its fallback keys. Every reconnection, from either side, creates a new link and destroys the old one.

1. Both devices are on the PairingDO; the relay passes the phone's join nonce `Nj` to the desktop.
2. Desktop: new `linkId` (16 random bytes), new ephemeral ECDH key `eDl`, RTCPeerConnection with channels `input` and `status` (unordered, `maxRetransmits: 0`) and `control` (ordered, reliable); full ICE gathering (≤ 2 s); then
   `offer = {pairingId, epoch, linkId, sdp, eph: eDl, peerNonce: Nj}`, signed `"cd-link-offer-v1" ‖ …` with the desktop key.
3. Phone: accepts the offer only if the signature verifies with the paired desktop key, `peerNonce` is its current `Nj`, and `epoch` is the one it expects. Answer `{linkId, sdp, eph: ePl}` signed with the phone key over `"cd-link-answer-v1" ‖ SHA-256(offer bytes) ‖ …`.
4. Desktop verifies the answer against the paired phone key and the `linkId`.
5. Both derive the link's fallback keys: `HKDF(ECDH(eDl, ePl), salt linkId, info "cd-link-keys-v1" ‖ SHA-256(offer)) → kP2D ‖ kD2P` (32 bytes each).
6. **Path.** If the DataChannels open within 8 s, the link is **direct** (or via TURN once configured). Otherwise, or if ICE later fails, the link switches to the **relay fallback** (§6.5) on the same keys.
7. `hello {v, role, linkId}` on `control` (or as a fallback control frame), then the desktop calls `RemoteSource.beginLink()`.

### 6.4 Input protocol 2 (8 bytes)
Implementation: `src/input/remoteProtocol.js` and `src/input/sources/remote.js`.

| Byte(s) | Field | Rule |
|---|---|---|
| 0 | type | `0x21` (protocol 2). Anything else is dropped. Protocol-1 packets (`0x01`) are refused. |
| 1–4 | seq | uint32 little endian. Starts at 1 on every link and increases by 1 per packet sent. Valid range 1 … 2³¹−1. |
| 5 | stickX | int8, −127 … 127 (−128 is refused). |
| 6 | stickY | int8, −127 … 127, up positive. |
| 7 | buttons | bit0 FIRE, bit1 EMP, bit2 PAUSE, bit3 BOLT. Bits 4–7 must be 0, or the packet is refused. |

**Authentication.** The packet itself carries no MAC, because it never travels alone:
- on the direct path it travels inside DTLS on the link's `input` channel, which is authenticated by the signed SDP (§5.3);
- on the relay fallback it is the payload of a frame MAC'd with the link's `kP2D` (§6.5).
The desktop takes packets only from the current link's channel or frame decoder. A packet from any other source never reaches `RemoteSource`.

**Replay protection and ordering.** A packet is applied only if `seq` is greater than the last applied `seq` of the current link. Duplicates, replays and late (reordered) packets are dropped and counted. On the direct path DTLS also rejects replayed records; on the fallback the frame counter does the same before the packet is decoded.

**Sequence numbers never wrap.** At the maximum rate (60 packets a second) 2³¹ packets would take 414 days. The phone refuses to encode a seq ≥ 2³¹; long before that the link would be renewed, which restarts seq at 1 under new keys. A wrapped or reset seq can therefore never be confused with a new one on the same link.

**Epoch.** The epoch identifies the desktop's authority period (it will change only at a mission handoff, which is Phase 2.2; in 2.1 it is always 1). It is a signed field of the link offer, not a packet field. A link belongs to exactly one epoch. When the epoch changes, every link is closed and a new one is set up with the new epoch.

**Why epoch rollover cannot reactivate stale packets.** The 8-byte packet carries neither epoch nor link id, so there is no number in it that could roll over and match again. A packet is valid only because of *where* it arrives: the current link's DTLS channel, or a frame that verifies with the current link's freshly derived key. When a link ends (reconnect, unpair, epoch change), its RTCPeerConnection is closed and its keys are deleted from memory; a new link has a fresh random `linkId` and ECDH keys. Old packets, whatever their `seq`, arrive on a closed channel or fail the MAC under the new key. The epoch in the signed offer is an unsigned 32-bit counter that only ever increases; reaching 2³²−1 would need four billion handoffs, and the phone refuses offers whose epoch is not the expected one.

**Reconnect behaviour.**
- `beginLink()` restarts the sequence at 0 and ignores all buttons until a packet with `buttons = 0` arrives. The stick is applied at once, so steering resumes immediately while FIRE, EMP, BOLT and PAUSE cannot be "still held" across a reconnect.
- If no packet arrives for 0.5 s, the controls return to neutral (stick centred, nothing held).
- `endLink()` releases everything at once and ignores all packets until the next link.
- During live play, if the phone is silent for 1.5 s the desktop pauses through the normal pause. A reconnect never resumes play by itself (§8.3).

**Send schedule (phone).**

| Path | Packet rate |
|---|---|
| Direct (DataChannel) | 60 a second while a control is touched; 10 a second keep-alive when idle |
| Relay fallback | every button change immediately; stick changes at most 20 a second; keep-alive every 250 ms (4 a second) when nothing changes |

Taps of EMP, BOLT and PAUSE are latched for at least 100 ms on the phone, so a short tap is never lost between two desktop frames. Packets always carry the *current* state, so coalescing loses nothing: the desktop only ever needs the latest stick and buttons.

**Mapping.** The phone's stick uses the same `stickVector` curve, radius, dead zone and sensitivity setting as the Phase 1 on-screen joystick, so movement and balance are unchanged. FIRE hold, EMP, BOLT and PAUSE are edge-detected by `RemoteSource`; PAUSE toggles like Esc and P.

### 6.5 Relay fallback frames
Implementation: `src/net/linkFrames.js`. Used when the DataChannels cannot open.

```
[type u8][counter u32 LE][payload][tag 16 bytes]
tag = HMAC-SHA-256(direction key, linkId ‖ type ‖ counter ‖ payload), first 16 bytes
```
- Types: `0x31` input (payload: one 8-byte packet), `0x32` status (4 bytes: state, health, energy, wave), `0x33` control (JSON).
- Direction keys `kP2D` and `kD2P` are fresh per link (§6.3), so a frame never verifies on another link or in the other direction.
- `counter` starts at 1 and strictly increases per link and direction; a frame whose counter is not above the last accepted one is dropped before decoding. Frames are verified one at a time in arrival order.
- Frames are at most 256 bytes; the relay forwards them unchanged and cannot forge, replay or reorder them undetected.
- On the fallback, the input keep-alive (4 a second) and the status (4 a second) double as heartbeats; there is no separate heartbeat.

### 6.6 Control messages (`control` channel or `0x33` frames, JSON)

| Direction | `t` | Content |
|---|---|---|
| both | `hello` | `v, role, linkId` (first message) |
| both | `hb` | once a second on the direct path only |
| desktop → phone | status | 4 bytes (phase, health, energy, wave) on the unordered `status` channel at 10 a second, or as `0x32` frames at 4 a second on the fallback |
| desktop → phone | `lease` | in control / in use by another phone |
| phone → desktop | `bye` | the page is closing normally |

The status mirror only updates the phone's display; it never feeds back into the simulation.

### 6.7 Timeouts
- Controls neutral after 0.5 s without a packet; auto-pause after 1.5 s during live play.
- Link down after 3 s without a heartbeat or packet, on ICE `failed`, or when the relay reports the peer `gone`.
- Reconnect with backoff 1, 2, 4, 8, 15, 30 s; each attempt is a new link.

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

### 8.4 Content-Security-Policy (P7)
Both pages get a CSP `<meta>` tag injected at build time:
`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' <relay origin>; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`.
`'unsafe-inline'` is needed for styles only (the existing markup uses `style=` attributes); scripts stay `'self'`. `frame-ancestors 'none'` and the same policy are also sent as HTTP headers from `vercel.json`, because `frame-ancestors` is ignored in a meta tag.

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
| Game hosting | Vercel, unchanged (`controller.html` is a static page in the same build) | No change |
| Relay Worker + 3 Durable Object classes (OfferDO, PairingDO, RateDO) | Cloudflare account (P1), `relay/` folder, staging and production Workers (P5) | Free plan: $0 |
| STUN | Cloudflare / public STUN | Free |
| TURN | Cloudflare Realtime, **later** (P2), after the payment requirements are confirmed with you | Free up to 1,000 GB/month |
| Relay address | `*.workers.dev` (P3) | Free |
| Game configuration | build-time `VITE_RELAY_URL` (staging and production values) | Free |
| Development tools | `wrangler` (dev dependency of `relay/`, runs the relay locally); `qrcode-generator` (P4) | Free |

No paid plan, subscription or charge is needed for anything in 2.1a–2.1e, and none will be set up without your separate approval.

### 10.2 How Cloudflare counts relay usage
From Cloudflare's Durable Objects pricing (rechecked for this revision; to be confirmed against the account at deployment):
- **Requests** include HTTP requests, RPC calls, **WebSocket messages** and alarms. A WebSocket connection counts as one request.
- **Incoming** WebSocket messages count; messages the Durable Object **sends** do not.
- On **Workers Paid**, incoming WebSocket messages are billed at a **20:1** ratio (20 messages = 1 billed request). Paid includes 1 M requests and 400,000 GB-s a month, then $0.15 per million requests and $12.50 per million GB-s.
- On the **free plan** the limits are 100,000 requests and 13,000 GB-s **a day, for the whole account** (every player together). It is not clear from the documentation that the 20:1 ratio applies to the free limit, so the estimates below **assume 1:1** (every message counts) on the free plan.
- **Duration** is billed while the object is in memory and not hibernating (128 MB × wall-clock time). An object whose sockets are idle can hibernate and is not billed for duration.

### 10.3 What 60 packets a second through the relay would cost
If the WebSocket fallback forwarded input at the direct-path rate (60 packets a second) plus status at 10 a second, one hour of play would send the relay:

| | Messages per hour | Free plan (1:1) | Paid (20:1) |
|---|---|---|---|
| Phone input, 60/s | 216,000 | | |
| Desktop status, 10/s | 36,000 | | |
| **Total incoming** | **252,000** | 252,000 requests: the **whole account's daily allowance is gone after about 24 minutes** of one player's fallback play | 12,600 billed requests |

That is not acceptable on the free plan, and wasteful on any plan.

### 10.4 The fallback strategy: coalescing, not 60 Hz
The desktop only needs the **latest** stick and buttons, never the history. So the fallback sends state when it changes, at a capped rate, instead of a fixed 60 Hz stream:
- **Buttons:** sent immediately on every change (FIRE, EMP, BOLT and PAUSE stay as responsive as on the direct path). EMP, BOLT and PAUSE taps are latched for 100 ms, so nothing is lost between two packets.
- **Stick:** sent when it changes, at most 20 times a second (at most 50 ms extra delay on steering).
- **Keep-alive:** every 250 ms when nothing changes (well inside the 0.5 s neutral timeout).
- **Status (desktop → phone):** 4 a second instead of 10. It only drives the phone's display.
- **No separate heartbeat:** keep-alive and status double as heartbeats.
- **Relay limit:** the PairingDO closes any socket that sends more than 40 messages a second.

Batching (several samples per message) was considered and rejected: it keeps the message rate high or adds latency to every sample, while coalescing removes the redundant samples entirely.

### 10.5 Realistic hourly usage per player

| Path | Incoming relay messages per hour | Free plan (1:1) | Paid (20:1) | Duration |
|---|---|---|---|---|
| **Direct** (same Wi-Fi or STUN; the normal case) | about 250: 2 connections, authentication, 2 signed signals, ICE request, plus 30-second pings | 250 requests | about 15 billed | objects hibernate: about 0 |
| **TURN** (when configured, P2) | about 250, as direct; media goes through TURN, not the relay | 250 | about 15 | about 0; TURN about 25 MB |
| **Fallback, typical play** (stick moving 60% of the time, 2 button changes a second) | phone 56,200 + desktop 14,400 = **about 70,600** | 70,600 requests | about 3,530 billed | up to 460.8 GB-s (object stays awake) |
| **Fallback, worst case** (stick always moving) | phone 79,200 + desktop 14,400 = **about 93,600** | 93,600 | about 4,680 billed | up to 460.8 GB-s |
| *(rejected: fallback at 60 Hz)* | *252,000* | *252,000* | *12,600* | *460.8 GB-s* |

Pairing a phone costs about 15 requests in addition. In money on Workers Paid, beyond the included amounts, one hour of fallback costs about $0.0007 in requests and up to $0.0058 in duration: **under one cent an hour**, dominated by duration, which batching cannot reduce.

What this means for the **free plan** (all players together, per day):
- **Direct play:** about 400 player-hours a day before the 100,000-request limit.
- **Fallback play:** about 1 to 1.4 hours a day in total (at 1:1), against 24 minutes at 60 Hz. If Cloudflare applies 20:1 on the free plan as well, about 21–28 hours a day, and then the 13,000 GB-s duration limit (about 28 hours of fallback a day) is the cap.
- Fallback should be rare: it is used only when no direct path can be found, and once TURN is configured (P2) TURN takes most of those cases.
- **If the daily limit is reached**, new relay requests fail until the next day. The game is unaffected; the controller says it cannot connect. Usage will be measured on staging (2.1f) before you decide on any plan change.

### 10.6 Estimated monthly cost

| Scenario | Workers / Durable Objects | TURN | Total |
|---|---|---|---|
| Development and local testing (2.1a–2.1e) | none: local `wrangler dev` | none | **$0** |
| Staging and early use on the **free plan** (e.g. 200 direct sessions a day, about 50,000 requests, plus fallback kept under about 40 minutes a day in total) | under 100,000 requests/day, within the free limit | not configured yet (P2) | **$0** |
| Public launch on Workers Paid (**only with your separate approval**) | $5 minimum, 1 M requests and 400,000 GB-s included | free up to 1,000 GB (about 40,000 relayed hours) | **$5/month** |
| Heavy growth example: 2,000 hours of fallback and 50,000 TURN hours a month, on Paid | requests: about 9.4 M billed → about $1.25 over the included 1 M; duration: about 921,600 GB-s → about $6.50 over the included 400,000 | 1,250 GB → about $12.50 | **about $25/month** |

For comparison, the same heavy example at 60 Hz fallback would bill about 25 M requests (about $3.60 over) on Paid and would be impossible on the free plan.

Caveats:
- Prices and limits are from Cloudflare's pricing pages ([Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/), [Workers](https://developers.cloudflare.com/workers/platform/pricing/), [Realtime TURN](https://developers.cloudflare.com/realtime/turn/faq/)). They will be rechecked against the account before deployment.
- The duration figure is an upper bound (the full 128 MB for the whole hour); 2.1f measures the real value.
- Nothing is charged by Vercel beyond the existing plan.

## 11. Delivery steps and tests

### 11.1 Steps
All of steps 2.1a–2.1e run locally, with no account. Step 2.1f is the only one that needs infrastructure.

| Step | Work | Exit criterion |
|---|---|---|
| 2.1a | Device keys, pairing AKE, check number, record signatures, link handshake, input protocol 2, fallback frames | Unit tests for codes, AKE refusals, SAS, signatures, packets, MAC, counters, replay |
| 2.1b | Relay Worker: OfferDO, PairingDO, RateDO, Origin check, auth, rate limits, revocation, 90-day expiry, signalling and fallback forwarding; TURN-credential endpoint (mocked locally) | Protocol tests against the local relay (`wrangler dev`/Miniflare), including every refusal path |
| 2.1c | WebRTC link: DataChannels, signed SDP, ICE restart, fallback ladder, heartbeats, state machine | Two-page tests: connect, drop, restart, fall back to WebSocket |
| 2.1d | `controller.html`: touch controls, status bar, Wake Lock, all states; precache | Controller tests at phone viewports; bundle has no sim or three.js |
| 2.1e | Desktop: Settings row, link panel, paired devices, HUD chip, lease, disconnect pause, CONTINUE WITHOUT PHONE, CSP header | Full suite + new tests below, 0 failures; report to you |
| 2.1f | **Only after you explicitly authorise infrastructure:** create the Worker(s) and the TURN key, deploy staging, set `VITE_RELAY_URL`, run the tests against staging, then production | TURN path verified on real infrastructure; real-device checklist |

### 11.2 New automated tests
Playwright with two or three browser contexts, the desktop and emulated phones, and a local relay:

| Test | Checks |
|---|---|
| T29 Pairing | QR URL opens the controller; check numbers match on both; confirm creates the pairing; cancel and timeout store nothing; typed-code path; remembered pairing reconnects after reloading both pages with no QR |
| T30 Security refusals | Expired code; reused code; 6th attempt; unconfirmed pairing cannot connect or send; wrong-origin socket refused; unsigned or wrongly signed SDP refused; revoked phone refused and disconnected at once; a second paired phone cannot steer without the lease; malformed, protocol-1, old-sequence and old-link packets dropped; old link offers refused; fallback packets with a bad MAC or replayed counter dropped; old protocol version gets "Update available" |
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
1. You reviewed and approved this plan (P1–P7, with the clarifications in revision 2).
2. I implement steps 2.1a–2.1e locally and report the results (`PHASE2_1_REPORT.md`), with no account and no cost.
3. Only when you explicitly authorise it: you create the free Cloudflare account (P1) and I deploy the staging relay through the secure credential route (P6), run the infrastructure tests (2.1f), and report again before production. TURN (P2) follows only after its payment requirements are confirmed with you.
