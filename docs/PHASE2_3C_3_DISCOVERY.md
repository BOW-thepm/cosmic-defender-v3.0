# Phase 2.3c-3 Discovery: Photorealistic World Standard and Environment Architecture

Status: **discovery only. Nothing has been implemented.** Baseline `3bc648b` on
`feature/cosmic-defender-upgrade`, working tree clean at start. No push, no
deployment, `main` untouched.

> **The brief arrived truncated.** Section B ends at "Explain which elements
> should". Everything after that point is missing, so this report covers
> sections A and B as far as they go. Please resend the rest; any later
> sections (C onwards) are not addressed here.

Throughout, **Measured** means a number taken in this repository or reported
from the iPhone XR. **Estimate** means arithmetic or experience that has not
been checked on the device.

---

## 1. What the current architecture can already do

| Capability | State in the repo | Source |
|---|---|---|
| Three.js | r128, unchanged | `node_modules/three` `REVISION '128'` (measured) |
| Compressed textures | `KTX2Loader`, `BasisTextureLoader`, `KTXLoader`, `DDSLoader` ship with r128's examples. Basis transcoder (`basis_transcoder.js` + `.wasm`) is in `examples/js/libs/basis/`; `zstddec` and `ktx-parse` are in `examples/jsm/libs/`. No new npm dependency is needed. | measured |
| HDR maps | `RGBELoader`, `EXRLoader` available. Not needed at runtime (see §4). | measured |
| Cube sky | 2.3c-1 bakes the sky once into a `WebGLCubeRenderTarget` (384/512/768 per tier) | measured |
| One sun | 2.3c-2: `SUN = dirOf(200, 16)` drives key light, sky disc, body shaders and the reflection cube | measured |
| Offline cache | `build/swPlugin.js` precaches **every file in the Vite bundle** (except `.map` and `sw.js`) with `cache.addAll`, all-or-nothing, nothing cached at runtime | measured |
| Static assets | No `public/` folder. Anything imported through Vite (`import url from './x.ktx2?url'`) lands in `assets/`, gets a hashed name, the `immutable` cache header from `vercel.json`, and is precached automatically. | measured |
| Download today | Sortie preview JS ≈ **228 KB gzip** (main 168 KB). Measured on the existing `dist-sortie` build, which predates 2.3c-2 by a few KB. | measured |

**Consequence for image assets.** Because the service worker precaches the whole
bundle in one `addAll`, every texture we add is downloaded before the game works
offline, by every player, including Classic-only players. That is the single
biggest architectural constraint on image textures. Two options:

1. Keep it as is and hold the total texture payload small (budget in §5).
2. Later, a separate "sortie-assets" cache filled after first launch. That
   changes the offline strategy, which you asked to preserve, so it needs your
   decision (D6 below).

---

## 2. Approaches compared

| Approach | Strength | Weakness | Cost on XR (estimate) |
|---|---|---|---|
| **Procedural shader** (what Classic uses now) | No download; infinite resolution; can animate; deterministic | Hard to make look like a real place; noise reads as "CG"; per-pixel cost every frame | Cheap if baked once; expensive if evaluated each frame on large bodies |
| **Image texture (real data)** | Instantly believable (real Moon albedo, real Hubble nebula) | Download and memory; fixed resolution; licensing and attribution | 2048² ASTC 4×4 ≈ 4 MB GPU incl. mips; ≈ 0.6–1.2 MB file |
| **Cube map / sky bake** | One draw, any detail, zero per-frame cost | Only for things at "infinity"; no parallax | Already paid (2.3c-1) |
| **Hybrid (recommended)** | Real data for the large-scale look, procedural detail for close-up and variation, everything distant baked into the sky cube | More pipeline work | Best ratio of realism to budget |

**Recommendation: hybrid.** Not every asset should be procedural. Real
planetary maps beat anything we can generate for the Moon and rocky worlds;
procedural is better for gas-giant bands (which must animate), atmospheres,
asteroids (many unique shapes) and close-range detail.

---

## 3. Section A: celestial bodies

### 3.1 Gas giant (the Classic giant, now carried in the Sortie)
- Current: procedural `bandTexture` with `uSun` lighting.
- Proposed: keep it procedural, but drive bands from a **1D latitude profile
  sampled from a real Jupiter/Saturn map** (a 1×512 strip, a few KB),
  plus low-frequency domain-warped noise for storms and slow differential
  rotation (band speed by latitude).
- Add **limb darkening** and a thin **forward-scattering rim** on the night
  side. Both are a few shader lines.
- Real full Jupiter maps (Cassini/Juno) are an option at 2048×1024, but a
  static image cannot animate bands. Use as a reference only.

### 3.2 Rocky planet / ocean world (the ~68° horizon)
- Best realism: **real or real-derived albedo + normal map** on a sphere, with
  a separate cloud layer and an atmosphere shell.
- Sources: NASA Blue Marble (Earth), USGS planetary mosaics (Mars, Mercury),
  Solar System Scope textures. Using Earth itself would make the player think
  "Earth"; a hue-shifted or recomposed Mars/Earth mosaic, or procedural
  continents seeded from real heightmap statistics, keeps it fictional.
- Horizon view means only ~1/4 of the sphere is ever seen at once; a
  **2048×1024 equirect** is the ceiling for the XR (estimate ≈ 2.8 MB GPU ASTC
  with mips).
- **Decision D2** below: real-world planet or fictional world.

### 3.3 Moons with craters
- Best single asset: **NASA SVS CGI Moon Kit** (LRO colour + LOLA
  displacement). Use the 2K colour and a 1K normal derived from the
  displacement map (we bake the normal offline; no heightmap at runtime).
- At the moon's on-screen size (a few degrees) 1K–2K is enough. Estimate
  ≈ 1–3 MB GPU.

### 3.4 Atmospheres and scattering
- Full Bruneton/Hillaire precomputed scattering is too heavy for the XR at
  60 fps alongside the game.
- Proposed: **analytic single-scattering approximation** in the planet shader
  (Rayleigh + Mie phase with the 2.3c-2 sun), plus a back-face atmosphere shell
  for the limb glow. One extra draw call, no textures. Estimate < 0.5 ms on XR.

### 3.5 Detail at different distances (LOD)
- Bodies are at "infinity" relative to the arena (they move with the camera
  since 2.3c-1), so **distance never changes**. LOD here means **quality tier**,
  not distance: low 1K maps, medium 2K, high 2K plus detail normal.
- Real LOD only matters if a later phase flies toward a body (sector
  transitions); see §4.6.

### 3.6 Rings
- Current ring: procedural. Proposed: radial 1D profile (1×1024, from Cassini
  Saturn ring brightness data) with alpha, lit by the sun with forward
  scattering and a **planet-shadow term on the ring** and **ring shadow on the
  planet** (both analytic, no shadow map).

---

## 4. Section B: deep-space environments

### 4.1 Star field
- Current: 1600·q points + faint baked stars. Points at a fixed size look
  uniform; real skies follow a magnitude distribution with colour by
  temperature.
- Proposed: bake stars from a **real catalogue** into the sky cube
  (Hipparcos/Gaia bright-star subset, a few thousand rows, ~60 KB as binary)
  or from NASA SVS Deep Star Maps (an image, but 8K+ files are large).
  Catalogue + bake is smaller and sharper at any cube size. Keep a small set
  of the brightest stars as real points for twinkle and correct sharpness.

### 4.2 Nebulae and dust
- Option A: procedural, as now. Option B: a real ESA/Hubble or ESA/Webb image
  composited into the cube bake (CC BY 4.0, attribution needed).
- A real Hubble image is recognisable and fixed in shape; for a fictional
  galaxy a **procedural nebula tuned to Hubble colour palettes** is safer.
- **Decision D3**.

### 4.3 Asteroid belt and debris
- Current: 15–30 instanced icosahedrons (detail 0), 0x5a6270, static.
- Proposed: 4–6 **pre-shaped meshes** (displaced icosahedron detail 2–3,
  ~300–1300 triangles each, baked once at load) with a shared 512² triplanar
  rock detail texture, instanced, each with random scale and slow tumble
  (tumble is visual only; does not touch the simulation).
- Draw calls: one per shape = 4–6 (today 1). Triangles: 30 rocks × ~600 ≈ 18k,
  which would exceed the Sortie 30k budget with everything else. **Needs a budget
  decision (D4)**, or a smaller count with more variety.

### 4.4 Distant galaxies
- Baked into the cube as small elliptical sprites at bake time. Zero runtime
  cost. Optionally one real galaxy image (ESA/Hubble, CC BY 4.0).

### 4.5 Depth and parallax
- Everything at infinity is baked (no parallax, correctly).
- Parallax comes from three layers: dust motes (near, existing), asteroids
  (mid, 95–165), bodies (far, camera-locked). Proposed addition: a sparse
  **mid-far debris shell** (~200–300 units) as one Points draw.

### 4.6 Transitions between environments
- Re-baking the sky cube costs one frame of GPU work (measured ≈ 16.7 ms frame
  on software GL; on device unknown) and can be done behind a
  warp/hyperspace fade. Texture sets per sector load lazily, which again
  touches the offline strategy (D6). Deferred, as you decided in 2.3c.

---

## 5. Budgets (iPhone XR baseline: 59.5–59.9 fps at DPR 1.25, measured by you)

| Item | Proposed budget | Basis |
|---|---|---|
| Draw calls (Sortie) | stay ≤ 120 | approved |
| Triangles (Sortie) | ≤ 30k now; asteroid upgrade needs ≤ 45k (D4) | approved / proposal |
| New GPU texture memory | ≤ 24 MB high, ≤ 12 MB low | estimate: XR has 3 GB RAM, Safari kills tabs well before that |
| New download | ≤ 3 MB total (≈ 13× today's JS) | estimate: precached by every player |
| Format | KTX2 with Basis UASTC/ETC1S, transcoded to ASTC (A12 GPU) or ETC2; PNG/JPEG fallback is not acceptable on memory grounds (an uncompressed 2048² RGBA is 22 MB with mips) | estimate; ASTC support in Safari on the XR **must be measured** with a probe first |
| Frame cost of new shaders | ≤ 1.5 ms combined | estimate |

**First thing to measure in the next phase:** which compressed formats the XR's
Safari exposes (`WEBGL_compressed_texture_astc`, `_etc`, `_s3tc`), via the
existing `perf=1` probe. Without ASTC or ETC2, the texture plan halves.

---

## 6. Sources and licensing

**I could not verify any licence page in this session.** The network blocks
nasa.gov, svs.gsfc.nasa.gov, esa.int, esahubble.org, esawebb.org, eso.org,
solarsystemscope.com and usgs.gov (proxy refusal, and a separate web-fetch
attempt failed to resolve all nine pages). The table below is from my general
knowledge and **must be checked against the live pages before any asset is
committed.**

| Source | Usual terms (unverified) | What we would use |
|---|---|---|
| NASA (images, SVS) | Generally not copyrighted (US government work); credit "NASA" or the named centre requested; **no NASA logo/insignia, no implied endorsement**; items credited to third parties are excluded | CGI Moon Kit, Deep Star Maps, Blue Marble |
| USGS | Public domain unless marked; credit "USGS" requested | Mars/Mercury mosaics |
| ESA (esa.int) | Many images CC BY-SA 3.0 IGO (share-alike), others "ESA, all rights reserved"; check each image | Avoid share-alike assets in the game bundle |
| ESA/Hubble, ESA/Webb | CC BY 4.0, credit e.g. "ESA/Hubble & NASA" as given per image | Optional nebula / galaxy |
| ESO | CC BY 4.0, credit "ESO" | Optional Milky Way panorama |
| Gaia (DR3 catalogue) | ESA/Gaia/DPAC, CC BY-SA 3.0 IGO for products | Star catalogue: check before use; Hipparcos may be simpler |
| Solar System Scope textures | CC BY 4.0 (many derived from NASA) | Convenient pre-made 2K maps |

Implementation rule if approved: one `docs/ASSET_CREDITS.md` and an in-game
Credits line, recording source URL, licence, credit text and date checked for
every file.

**Decision D1:** allow these hosts for this session (only you can change the
network settings) or download the pages/assets yourself and attach them.

---

## 7. Phased plan (each phase gated on your approval)

| Phase | Content | Risk |
|---|---|---|
| 2.3c-3a | Format probe on XR; KTX2 loader path through Vite + SW precache with one 1K test texture; asset-credit file | Low |
| 2.3c-3b | Moon: real albedo + baked normal; ring shadow terms | Low |
| 2.3c-3c | Ocean world: albedo/cloud/atmosphere shell with analytic scattering | Medium (frame time) |
| 2.3c-3d | Gas giant: real band profile, limb darkening, differential rotation | Low |
| 2.3c-3e | Sky bake: catalogue star field, procedural nebula, galaxies | Low |
| 2.3c-3f | Asteroids: shaped instanced meshes + debris shell | Medium (triangles) |

Classic stays visually unchanged unless you decide otherwise (D5): the Sortie
currently borrows Classic's bodies, so upgrades either fork them for the Sortie
or change Classic too.

## 8. Decisions needed

- **D0** Resend the rest of the brief (cut off at "Explain which elements should").
- **D1** Allow the NASA/ESA/USGS/ESO hosts, or supply the licence pages and files.
- **D2** Ocean world: fictional (recomposed/procedural) or recognisably real.
- **D3** Nebula: real Hubble/Webb image or procedural in that style.
- **D4** Sortie triangle budget: raise to ~45k for shaped asteroids, or keep 30k.
- **D5** Apply body upgrades to Classic too, or Sortie only.
- **D6** Keep all assets in the one precache (≤ 3 MB), or a separate
  post-launch asset cache.
- **D7** Approve the 3 MB download / 24 MB GPU texture budgets.
